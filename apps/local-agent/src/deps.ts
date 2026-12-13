import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { osKill } from './reaper';

export type Exec = (
  cmd: string,
  args: string[],
  opts: {
    cwd: string;
    env: NodeJS.ProcessEnv;
    shell: boolean;
    signal?: AbortSignal;
    timeoutMs?: number;
    /** HIVE-68: called when no new output came for STALL_MS (with the last line) */
    onStall?: (lastLine: string) => void;
  },
) => Promise<void>;

/** HIVE-55/68: `pnpm install` in the setup gets this long, then the run continues without it */
export const INSTALL_TIMEOUT_MS = 5 * 60_000;
/** HIVE-68: no new pnpm output for this long counts as stalled */
export const STALL_MS = 60_000;

/** Thrown by the default exec when the time limit hit; `tail` = last output lines. */
export class ExecTimeout extends Error {
  constructor(
    message: string,
    readonly tail: string[] = [],
  ) {
    super(message);
  }
}

/** HIVE-68: one install at a time per machine; later ones queue behind it */
let installQueue: Promise<unknown> = Promise.resolve();
let installsWaiting = 0;

/**
 * HIVE-68/82: runs `fn` once every earlier install is done. Waiting time is not part of fn's own time limit
 * (callers start their timeout inside fn).
 */
export async function withInstallLock<T>(fn: () => Promise<T>, note: (text: string) => void = () => undefined): Promise<T> {
  const previous = installQueue;
  if (installsWaiting > 0) note('wartet auf anderen Install');
  installsWaiting++;
  let release: () => void = () => undefined;
  installQueue = new Promise<void>((r) => (release = r));
  try {
    await previous;
    return await fn();
  } finally {
    installsWaiting--;
    release();
  }
}

/** file access for the lockfile and the stored hash; injectable for tests */
export interface HashIo {
  read: (path: string) => string | null;
  write: (path: string, data: string) => void;
}

const fileIo: HashIo = {
  read: (p) => {
    try {
      return readFileSync(p, 'utf8');
    } catch {
      return null;
    }
  },
  write: (p, data) => {
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, data);
  },
};

/* v8 ignore start -- thin OS adapter; installDeps is tested with a fake Exec */
// on abort or timeout the whole process tree dies (pnpm.cmd runs through a shell on Windows)
export const exec: Exec = (cmd, args, { signal, timeoutMs, onStall, ...opts }) =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('Lauf abgebrochen'));
    let timedOut = false;
    const kill = osKill();
    const lines: string[] = [];
    // stdin closed: pnpm must never wait for an answer
    const child = spawn(cmd, args, { ...opts, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const stallTimer = { t: undefined as NodeJS.Timeout | undefined };
    const armStall = () => {
      clearTimeout(stallTimer.t);
      stallTimer.t = setTimeout(() => {
        onStall?.(lines[lines.length - 1] ?? '(keine Ausgabe)');
        armStall();
      }, STALL_MS);
    };
    armStall();
    const onData = (buf: Buffer) => {
      armStall();
      for (const l of buf.toString().split(/[\r\n]+/)) if (l.trim()) lines.push(l.trim());
      if (lines.length > 50) lines.splice(0, lines.length - 50);
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    const finish = (err: Error | null) => {
      clearTimeout(timer);
      clearTimeout(stallTimer.t);
      signal?.removeEventListener('abort', onAbort);
      if (timedOut) reject(new ExecTimeout('Zeitlimit erreicht', lines.slice(-5)));
      else if (signal?.aborted) reject(new Error('Lauf abgebrochen'));
      else if (err) reject(new Error(err.message));
      else resolve();
    };
    child.on('error', (e) => finish(e));
    child.on('close', (code) =>
      finish(code === 0 ? null : new Error(lines.slice(-3).join(' ') || `pnpm endete mit Code ${code}`)),
    );
    const onAbort = () => void (child.pid && kill(child.pid));
    const timer = setTimeout(() => {
      timedOut = true;
      onAbort();
    }, timeoutMs ?? INSTALL_TIMEOUT_MS);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
/* v8 ignore stop */

export const INSTALL_ARGS = ['install', '--frozen-lockfile', '--prefer-offline'];
export const HASH_FILE = join('node_modules', '.hm-lock-hash');

/**
 * Makes sure the worktree's dependencies match its pnpm-lock.yaml, before the agent starts (so it does not
 * spend turns on it). Install runs when node_modules is missing or the SHA-256 of the lockfile differs from the
 * hash stored after the last successful install (node_modules/.hm-lock-hash), e.g. after merging origin/dev.
 * pnpm hard-links from its store, so this is fast after the first time.
 * Electron's binary is skipped: agents cannot launch the app, and the Windows build runs in CI.
 * Never throws: on failure the hash is not written (the next run retries) and the reason is returned.
 */
export async function installDeps(
  dir: string,
  run: Exec = exec,
  exists: (p: string) => boolean = existsSync,
  platform: NodeJS.Platform = process.platform,
  note: (text: string) => void = () => undefined,
  io: HashIo = fileIo,
  signal?: AbortSignal,
  timeoutMs: number = INSTALL_TIMEOUT_MS,
): Promise<string | null> {
  const lockPath = join(dir, 'pnpm-lock.yaml');
  if (!exists(lockPath)) return null;
  const lock = io.read(lockPath);
  const hash = createHash('sha256')
    .update(lock ?? '')
    .digest('hex');
  const hashPath = join(dir, HASH_FILE);
  const hasModules = exists(join(dir, 'node_modules'));
  const stored = hasModules ? io.read(hashPath)?.trim() : undefined;
  if (hasModules && stored === hash) return null;
  note(
    hasModules
      ? 'Abhängigkeiten werden installiert, Lockfile hat sich geändert'
      : 'installiert Abhängigkeiten (pnpm install), das kann beim ersten Mal ein paar Minuten dauern',
  );
  const win = platform === 'win32';
  const attempt = (method: 'hardlink' | 'copy') =>
    run(win ? 'pnpm.cmd' : 'pnpm', INSTALL_ARGS, {
      cwd: dir,
      // static arguments only; Node needs a shell to start .cmd files on Windows
      shell: win,
      env: {
        ...process.env,
        CI: 'true',
        ELECTRON_SKIP_BINARY_DOWNLOAD: '1',
        npm_config_package_import_method: method,
      },
      signal,
      timeoutMs,
      onStall: (line) => note(`pnpm hängt bei: ${line}`),
    });
  try {
    // one install at a time per machine (parallel installs crawl on the shared store)
    await withInstallLock(async () => {
      note('Import-Methode: hardlink');
      try {
        await attempt('hardlink');
      } catch (e) {
        if (signal?.aborted || e instanceof ExecTimeout) throw e;
        note('Import-Methode hardlink fehlgeschlagen, zweiter Versuch mit copy (Dateisystem ohne Hardlinks?)');
        await attempt('copy');
      }
    }, note);
  } catch (e) {
    if (signal?.aborted) return 'pnpm install abgebrochen, der Lauf wurde gestoppt';
    if (e instanceof ExecTimeout) {
      for (const l of e.tail) note(`pnpm: ${l}`);
      return `pnpm install nach ${Math.round(timeoutMs / 60_000)} Minuten abgebrochen (Zeitlimit), der Lauf geht ohne Install weiter`;
    }
    return `pnpm install im Arbeitsordner fehlgeschlagen, der Lauf geht ohne Install weiter: ${e instanceof Error ? e.message : String(e)}`;
  }
  try {
    io.write(hashPath, hash);
  } catch {
    // not fatal: the next run just installs again
  }
  note('Abhängigkeiten installiert');
  return null;
}
