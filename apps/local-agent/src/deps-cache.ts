import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { mkdir, rename, rm as rmPromise } from 'node:fs/promises';
import { basename, dirname, join, parse, relative, resolve } from 'node:path';
import { isPlainInstall } from '@ab/shared/runner';
import { exec, ExecTimeout, HASH_FILE, INSTALL_TIMEOUT_MS, installDeps, withInstallLock, type Exec } from './deps';
import type { Git } from './git';

/** HIVE-82: warm install cache per lockfile state, linked into worktrees as junctions. */

export const DEPS_DIR = '_deps';
export const READY = '.hm-ready';
/** HIVE-82: building a cache is a one-time full install; slow disks need longer than a per-run install */
export const CACHE_TIMEOUT_MS = 20 * 60_000;
export const LINKED_MARKER = join('node_modules', '.hm-linked');

/** SHA-256 over lockfile + pnpm version + Node major */
export const cacheKey = (lock: string, pnpmVersion: string, nodeMajor: string): string =>
  createHash('sha256').update(`${lock}\0${pnpmVersion}\0${nodeMajor}`).digest('hex');

export const cacheDir = (worktreeRoot: string, key: string): string => join(worktreeRoot, DEPS_DIR, key);
export const BROKEN = '.hm-broken';

/**
 * The cache folder in use for `key`: `<key>`, or `<key>.1`, `<key>.2` … once earlier ones were marked broken.
 * A broken cache is never deleted in place (other worktrees or running tests may still use its files); the next
 * generation is built next to it and cleanupCaches removes the old one once nothing links to it.
 */
export function currentCache(worktreeRoot: string, key: string, fs: Fs = realFs): string {
  for (let n = 0; ; n++) {
    const dir = cacheDir(worktreeRoot, n ? `${key}.${n}` : key);
    if (!fs.exists(join(dir, BROKEN))) return dir;
  }
}

/** file system access, injectable for tests */
export interface Fs {
  exists: (p: string) => boolean;
  read: (p: string) => string | null;
  write: (p: string, data: string) => void;
  mkdir: (p: string) => void;
  /** may be async: big folders are deleted without blocking the app's main thread */
  rm: (p: string) => void | Promise<void>;
  copy: (from: string, to: string) => void;
  list: (p: string) => string[];
  isDir: (p: string) => boolean;
  /** target of a symlink/junction, null when not a link */
  linkTarget: (p: string) => string | null;
  link: (target: string, path: string) => void;
  mtime: (p: string) => number;
}

/* v8 ignore start -- thin OS adapter */
const RM_RETRY = { recursive: true, force: true, maxRetries: 10, retryDelay: 300 } as const;

/**
 * Windows: a virus scanner or indexer often still holds files in a big node_modules, so a plain rmSync fails with
 * ENOTEMPTY/EBUSY/EPERM. Move the folder out of the way first (same drive, instant) and delete it in the
 * background; if the move fails, delete in place with retries.
 */
async function removeDir(p: string): Promise<void> {
  if (!existsSync(p)) return;
  const trash = join(parse(resolve(p)).root, '.hm-trash', randomUUID());
  try {
    await mkdir(dirname(trash), { recursive: true });
    await rename(p, trash);
  } catch {
    await rmPromise(p, RM_RETRY);
    return;
  }
  void rmPromise(trash, RM_RETRY).catch(() => undefined);
}

export const realFs: Fs = {
  exists: existsSync,
  read: (p) => {
    try {
      return readFileSync(p, 'utf8');
    } catch {
      return null;
    }
  },
  write: (p, d) => {
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, d);
  },
  mkdir: (p) => void mkdirSync(p, { recursive: true }),
  rm: (p) => removeDir(p),
  copy: (a, b) => {
    mkdirSync(dirname(b), { recursive: true });
    cpSync(a, b);
  },
  list: (p) => {
    try {
      return readdirSync(p);
    } catch {
      return [];
    }
  },
  isDir: (p) => {
    try {
      return statSync(p).isDirectory();
    } catch {
      return false;
    }
  },
  linkTarget: (p) => {
    try {
      return lstatSync(p).isSymbolicLink() ? resolve(dirname(p), readlinkSync(p)) : null;
    } catch {
      return null;
    }
  },
  link: (target, p) => symlinkSync(target, p, 'junction'),
  mtime: (p) => {
    try {
      return statSync(p).mtimeMs;
    } catch {
      return 0;
    }
  },
};
/* v8 ignore stop */

/** directories (relative, '' = root) that have a package.json, from the tracked files */
export async function workspaceDirs(dir: string, run: Git): Promise<string[]> {
  const out = await run(dir, ['ls-files', '-z', '--', 'package.json', '**/package.json']);
  return out
    .split('\0')
    .filter(Boolean)
    .filter((f) => !f.includes('node_modules'))
    .map((f) => dirname(f).replace(/\\/g, '/'))
    .map((d) => (d === '.' ? '' : d));
}

/**
 * Links every node_modules of the cache into the worktree. Each workspace node_modules becomes a real folder
 * whose entries are junctions into the cache; links to workspace packages (@ab/*) are pointed at the
 * WORKTREE's copy so the ticket's own sources are what tests and builds see.
 */
export async function linkModules(cache: string, wt: string, dirs: string[], fs: Fs = realFs): Promise<void> {
  const cacheRoot = resolve(cache);
  for (const d of dirs) {
    const src = join(cache, d, 'node_modules');
    if (!fs.exists(src)) continue;
    const dst = join(wt, d, 'node_modules');
    await fs.rm(dst);
    fs.mkdir(dst);
    const place = (from: string, to: string) => {
      for (const name of fs.list(from)) {
        const f = join(from, name);
        const t = join(to, name);
        const target = fs.linkTarget(f);
        if (target && !target.includes(`${join(cacheRoot, 'node_modules')}`) && !isInsideNm(target)) {
          // workspace package: point into the worktree
          fs.link(join(wt, relative(cacheRoot, target)), t);
        } else if (name.startsWith('@') && fs.isDir(f) && !target) {
          fs.mkdir(t);
          place(f, t);
        } else if (fs.isDir(f)) fs.link(f, t);
        else fs.copy(f, t);
      }
    };
    place(src, dst);
  }
}

const isInsideNm = (p: string) => p.split(/[\\/]/).includes('node_modules');

/**
 * Direct dependencies (dependencies + devDependencies) of each workspace folder that do not resolve in its
 * node_modules. A matching lockfile hash says nothing about a half-linked or emptied folder; this does.
 */
export function missingDeps(wt: string, dirs: string[], fs: Fs = realFs): string[] {
  const missing: string[] = [];
  for (const d of dirs) {
    let pkg: { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
    try {
      pkg = JSON.parse(fs.read(join(wt, d, 'package.json')) ?? '{}');
    } catch {
      continue;
    }
    for (const name of Object.keys({ ...pkg.dependencies, ...pkg.devDependencies })) {
      if (!fs.exists(join(wt, d, 'node_modules', name, 'package.json'))) missing.push(`${d || '.'}:${name}`);
    }
  }
  return missing;
}

/** Removes the linked node_modules again (links only, never the cache content). */
export async function unlinkModules(wt: string, dirs: string[], fs: Fs = realFs): Promise<void> {
  for (const d of dirs) await fs.rm(join(wt, d, 'node_modules'));
}

/**
 * Removes every node_modules of a worktree (root, apps/*, packages/*). They hold junctions into the shared
 * cache, and `git worktree remove` follows junctions on Windows: it would delete the cache's package files
 * (direct dependencies end up as empty folders, every later run finds the cache "beschädigt" and rebuilds it).
 * Node removes a junction itself and never its target, so the folders go before git touches the worktree.
 */
export async function removeAllModules(wt: string, fs: Fs = realFs): Promise<void> {
  const dirs = ['', ...['apps', 'packages'].flatMap((g) => fs.list(join(wt, g)).map((n) => join(g, n)))];
  await unlinkModules(wt, dirs, fs);
}

export interface SetupOptions {
  dir: string;
  git: Git;
  /** lockfile content of the current origin/<base>; null when unknown */
  baseLock: string | null;
  pnpmVersion: string;
  nodeMajor: string;
  run?: Exec;
  fs?: Fs;
  platform?: NodeJS.Platform;
  note?: (text: string) => void;
  signal?: AbortSignal;
  timeoutMs?: number;
  /** HIVE-270: limit for linking the cache into the worktree (default 2 min) */
  linkTimeoutMs?: number;
}

/** HIVE-270: linking is file work only; two minutes without an end means it hangs */
export const LINK_TIMEOUT_MS = 2 * 60_000;

/** Rejects when `work` takes longer than `ms` (the work itself cannot be cancelled, the caller moves on). */
export function withTimeout<T>(work: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} nach ${Math.round(ms / 1000)}s abgebrochen (Zeitlimit)`)), ms);
  });
  return Promise.race([work, limit]).finally(() => clearTimeout(timer));
}

/** one install per cache folder, parallel runs with the same lockfile wait for it */
const building = new Map<string, Promise<string | null>>();

/** Builds the cache folder for `key` from the tracked files of `dir`. Returns an error text or null. */
export function buildCache(o: SetupOptions, key: string): Promise<string | null> {
  const root = dirname(o.dir);
  const fs = o.fs ?? realFs;
  const cache = currentCache(root, key, fs);
  const existing = building.get(cache);
  if (existing) {
    o.note?.('wartet auf Cache-Aufbau eines anderen Laufs');
    return existing;
  }
  const job = (async () => {
    if (fs.exists(join(cache, READY))) return null;
    const started = Date.now();
    await fs.rm(cache);
    const files = (await o.git(o.dir, ['ls-files', '-z'])).split('\0').filter(Boolean);
    for (const [i, f] of files.entries()) {
      if (fs.exists(join(o.dir, f))) fs.copy(join(o.dir, f), join(cache, f));
      // keep the app's main thread responsive (timers, heartbeats) on slow disks
      if (i % 50 === 49) await new Promise((r) => setImmediate(r));
    }
    const problem = await installDeps(
      cache,
      o.run,
      fs.exists,
      o.platform,
      o.note,
      { read: fs.read, write: fs.write },
      o.signal,
      o.timeoutMs ?? CACHE_TIMEOUT_MS,
    );
    if (problem) {
      await fs.rm(cache);
      return problem;
    }
    fs.write(join(cache, READY), key);
    o.note?.(`Cache aufgebaut in ${Math.round((Date.now() - started) / 1000)}s`);
    return null;
  })().finally(() => building.delete(cache));
  building.set(cache, job);
  return job;
}

/**
 * HIVE-82: dependencies for a worktree. Cache hit → junctions. No cache for this lockfile → build it once (keyed by
 * the lockfile, so a ticket's own lockfile gets its own cache), then link. Cache build fails → plain local install.
 * Never throws; returns a problem text like installDeps.
 */
export async function setupDeps(o: SetupOptions): Promise<string | null> {
  const fs = o.fs ?? realFs;
  const note = o.note ?? (() => undefined);
  const lockPath = join(o.dir, 'pnpm-lock.yaml');
  const lock = fs.read(lockPath);
  if (lock === null) return null;
  const key = cacheKey(lock, o.pnpmVersion, o.nodeMajor);
  const short = key.slice(0, 8);
  const marker = join(o.dir, LINKED_MARKER);
  const local = () =>
    installDeps(o.dir, o.run, fs.exists, o.platform, note, { read: fs.read, write: fs.write }, o.signal, o.timeoutMs);
  try {
    const dirs = await workspaceDirs(o.dir, o.git);
    const root = dirname(o.dir);
    let cache = currentCache(root, key, fs);
    if (fs.read(marker)?.trim() === basename(cache) && !missingDeps(o.dir, dirs, fs).length) return null; // linked, complete
    if (fs.exists(marker)) await unlinkModules(o.dir, dirs, fs); // stale links: never install through them
    const linkSteps = async () => {
      note('Link: verknüpft node_modules mit dem Cache');
      await linkModules(cache, o.dir, dirs, fs);
      note('Link: prüft, ob alle Pakete aufgelöst werden');
      const missing = missingDeps(o.dir, dirs, fs);
      if (missing.length) throw new Error(`fehlende Pakete: ${missing.slice(0, 5).join(', ')}`);
      fs.write(marker, basename(cache));
      const stored = fs.read(join(cache, 'node_modules', '.hm-lock-hash'));
      if (stored) fs.write(join(o.dir, 'node_modules', '.hm-lock-hash'), stored);
      note('Link: fertig');
    };
    // HIVE-270: a hanging file operation must not hold the run forever
    const link = () => withTimeout(linkSteps(), o.linkTimeoutMs ?? LINK_TIMEOUT_MS, 'Link');
    const build = async (): Promise<string | null> => {
      const problem = await buildCache(o, key);
      if (problem) note(`Cache-Aufbau fehlgeschlagen: ${problem}`);
      return problem;
    };
    // any lockfile gets its own cache (a branch behind origin/<base> has an older lockfile, not a broken one)
    if (!fs.exists(join(cache, READY))) {
      if (await build()) return await local();
      await link();
      return null;
    }
    note(`Abhängigkeiten: Cache-Treffer (${short})`);
    try {
      await link();
    } catch (e) {
      // a cache that cannot be linked (dangling package link, half-written folder) is broken: rebuild it once
      note(`Cache ${short} beschädigt (${e instanceof Error ? e.message : String(e)}), wird neu aufgebaut`);
      await unlinkModules(o.dir, dirs, fs);
      fs.write(join(cache, BROKEN), String(e));
      cache = currentCache(root, key, fs);
      if (await build()) return await local();
      await link();
    }
    return null;
  } catch (e) {
    note(`Cache nicht nutzbar (${e instanceof Error ? e.message : String(e)}), lokale Installation`);
    try {
      await unlinkModules(o.dir, await workspaceDirs(o.dir, o.git), fs);
    } catch {
      // fall through to the local install
    }
    return local();
  }
}

export interface AgentInstallOptions {
  dir: string;
  git: Git;
  command: string;
  run?: Exec;
  fs?: Fs;
  platform?: NodeJS.Platform;
  note?: (text: string) => void;
  signal?: AbortSignal;
  timeoutMs?: number;
  /** HIVE-149: resolves `pnpm store path`; null = unknown. Default: ask pnpm (skipped when `run` is injected). */
  storePath?: () => Promise<string | null>;
}

/** HIVE-149: a store on another volume than the worktree makes pnpm copy instead of hardlink. Returns a finding or null. */
export function storeProblem(store: string | null, dir: string): string | null {
  if (!store) return null;
  const vol = (p: string) => parse(resolve(p)).root.toLowerCase();
  if (vol(store) === vol(dir)) return null;
  return `pnpm-Store (${store}) liegt auf einem anderen Laufwerk als der Arbeitsordner (${dir}): pnpm kopiert statt zu verlinken`;
}

/* v8 ignore start -- thin OS adapter */
const pnpmStorePath = (cwd: string): Promise<string | null> =>
  new Promise((res) => {
    execFile('pnpm store path', { cwd, shell: true, timeout: 15_000, windowsHide: true }, (err, out) =>
      res(err ? null : out.trim().split(/\r?\n/).pop() || null),
    );
  });
/* v8 ignore stop */

/**
 * HIVE-82: an agent's own `pnpm install/add` runs under the install lock. Plain install with an unchanged
 * lockfile is a no-op. Otherwise linked node_modules are removed first (never install through a junction into the
 * shared cache) and the command runs locally. The lock wait does not count towards the time limit.
 */
export async function runAgentInstall(o: AgentInstallOptions): Promise<{ code: number; text: string }> {
  const fs = o.fs ?? realFs;
  const note = o.note ?? (() => undefined);
  const lock = fs.read(join(o.dir, 'pnpm-lock.yaml'));
  const sha = createHash('sha256')
    .update(lock ?? '')
    .digest('hex');
  if (
    lock !== null &&
    isPlainInstall(o.command) &&
    fs.exists(join(o.dir, 'node_modules', '.modules.yaml')) &&
    fs.exists(join(o.dir, 'node_modules', '.bin')) &&
    fs.read(join(o.dir, HASH_FILE))?.trim() === sha &&
    !missingDeps(o.dir, await workspaceDirs(o.dir, o.git), fs).length
  ) {
    const text = 'Abhängigkeiten sind bereits installiert, Lockfile unverändert (kein Install nötig)';
    note(text);
    return { code: 0, text };
  }
  const run = o.run ?? exec;
  let finding: string | null = null;
  try {
    return await withInstallLock(async () => {
      if (fs.exists(join(o.dir, LINKED_MARKER))) await unlinkModules(o.dir, await workspaceDirs(o.dir, o.git), fs);
      finding = storeProblem(await (o.storePath ?? (o.run ? async () => null : () => pnpmStorePath(o.dir)))(), o.dir);
      if (finding) note(`Warnung: ${finding}`);
      note(`Install des Agenten läuft: ${o.command}`);
      await run(o.command, [], {
        cwd: o.dir,
        shell: true,
        // same import method as the setup install: explicit hardlinks instead of pnpm's probing
        env: { ...process.env, CI: 'true', ELECTRON_SKIP_BINARY_DOWNLOAD: '1', npm_config_package_import_method: 'hardlink' },
        signal: o.signal,
        timeoutMs: o.timeoutMs ?? INSTALL_TIMEOUT_MS,
        onStall: (line) => note(`pnpm hängt bei: ${line}`),
      });
      return { code: 0, text: `✓ ${o.command} ok` };
    }, note);
  } catch (e) {
    if (e instanceof ExecTimeout) {
      const last = e.tail.length ? ` Letzte Ausgabe: ${e.tail.slice(-3).join(' | ')}.` : '';
      return {
        code: 1,
        text:
          `✗ ${o.command}: Zeitlimit erreicht.${last} ` +
          (finding ? `Gemessene Ursache: ${finding}. ` : '') +
          `Mögliche Ursachen: Netz oder Registry nicht erreichbar, ` +
          'pnpm-Store auf einem anderen Laufwerk als der Arbeitsordner (Kopieren statt Hardlinks, langsam), ' +
          'Virenscanner oder voller Speicher. Der gemeinsame Cache wurde nicht verändert; ein erneuter Versuch ' +
          'mit demselben Befehl hilft ohne Behebung nicht.',
      };
    }
    return { code: 1, text: `✗ ${o.command} fehlgeschlagen: ${e instanceof Error ? e.message : String(e)}` };
  }
}

/**
 * Keeps caches that a worktree links to, the newest generation and the newest finished one; deletes the rest,
 * every `.hm-broken` generation included (unless a worktree still links to it). Returns deleted keys.
 */
export async function cleanupCaches(root: string, fs: Fs = realFs): Promise<string[]> {
  const base = join(root, DEPS_DIR);
  const keys = fs.list(base);
  const used = new Set<string>();
  for (const w of fs.list(root)) {
    if (w === DEPS_DIR) continue;
    const k = fs.read(join(root, w, LINKED_MARKER))?.trim();
    if (k) used.add(k);
  }
  const healthy = keys
    .filter((k) => !fs.exists(join(base, k, BROKEN)))
    .sort((a, b) => fs.mtime(join(base, b)) - fs.mtime(join(base, a)));
  const keep = new Set([healthy[0], healthy.find((k) => fs.exists(join(base, k, READY)))]);
  const removed: string[] = [];
  for (const k of keys) {
    if (used.has(k) || building.has(join(base, k)) || keep.has(k)) continue;
    await fs.rm(join(base, k));
    removed.push(k);
  }
  return removed;
}

/** HIVE-82: warms the cache for the base worktree's lockfile (after a fetch). Never throws. */
export async function prewarm(o: SetupOptions): Promise<void> {
  const fs = o.fs ?? realFs;
  const lock = fs.read(join(o.dir, 'pnpm-lock.yaml'));
  if (lock === null) return;
  const key = cacheKey(lock, o.pnpmVersion, o.nodeMajor);
  if (fs.exists(join(currentCache(dirname(o.dir), key, fs), READY))) return;
  await buildCache(o, key).catch(() => undefined);
  await cleanupCaches(dirname(o.dir), fs);
}
