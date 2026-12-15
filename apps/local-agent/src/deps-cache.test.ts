import { describe, expect, it, vi } from 'vitest';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { ExecTimeout } from './deps';
import { storeProblem, missingDeps, runAgentInstall, buildCache, CACHE_TIMEOUT_MS, cacheDir, cacheKey, cleanupCaches, linkModules, prewarm, removeAllModules, setupDeps, type Fs } from './deps-cache';

/** in-memory file system: files map path → content, dirs set, links map path → target */
function memFs() {
  const files = new Map<string, string>();
  const dirs = new Set<string>();
  const links = new Map<string, string>();
  const mt = new Map<string, number>();
  const under = (p: string) => (q: string) => q === p || q.startsWith(p + '\\') || q.startsWith(p + '/');
  const fs: Fs = {
    exists: (p) => files.has(p) || dirs.has(p) || links.has(p),
    read: (p) => files.get(p) ?? null,
    write: (p, d) => void files.set(p, d),
    mkdir: (p) => void dirs.add(p),
    rm: (p) => {
      for (const m of [files, links, mt as Map<string, unknown>]) for (const k of [...m.keys()]) if (under(p)(k)) m.delete(k);
      for (const k of [...dirs]) if (under(p)(k)) dirs.delete(k);
    },
    copy: (a, b) => void files.set(b, files.get(a) ?? ''),
    list: (p) => {
      const out = new Set<string>();
      for (const k of [...files.keys(), ...dirs, ...links.keys()]) {
        if (k.startsWith(p + '\\') || k.startsWith(p + '/')) out.add(k.slice(p.length + 1).split(/[\\/]/)[0]!);
      }
      return [...out];
    },
    isDir: (p) => dirs.has(p),
    linkTarget: (p) => links.get(p) ?? null,
    link: (t, p) => void links.set(p, t),
    mtime: (p) => mt.get(p) ?? 0,
  };
  return { fs, files, dirs, links, mt };
}

const KEY_ARGS = ['pnpm@9', '22'] as const;
const git = (dirs: string[] = ['', 'apps/web']) =>
  vi.fn(async (_c: string, args: string[]) => (args[0] === 'ls-files' ? (args.includes('package.json') ? dirs.map((d) => (d ? `${d}/package.json` : 'package.json')).join('\0') : 'pnpm-lock.yaml\0package.json') : ''));

function setup(lock = 'LOCK', baseLock: string | null = 'LOCK') {
  const m = memFs();
  const root = resolve('/wt');
  const dir = join(root, 'HIVE-1');
  m.files.set(join(dir, 'pnpm-lock.yaml'), lock);
  const g = git();
  const run = vi.fn(async (_c: string, _a: string[], o: { cwd: string }) => {
    m.dirs.add(join(o.cwd, 'node_modules'));
    m.dirs.add(join(o.cwd, 'apps/web', 'node_modules'));
    m.files.set(join(o.cwd, 'node_modules', '.hm-lock-hash'), 'H');
  });
  const note = vi.fn();
  const opts = { dir, git: g, baseLock, pnpmVersion: KEY_ARGS[0], nodeMajor: KEY_ARGS[1], run, fs: m.fs, platform: 'linux' as const, note };
  return { m, root, dir, g, run, note, opts };
}

describe('cacheKey', () => {
  it('depends on lock, pnpm version and node major', () => {
    const a = cacheKey('x', 'p9', '22');
    expect(a).toBe(cacheKey('x', 'p9', '22'));
    expect(a).not.toBe(cacheKey('y', 'p9', '22'));
    expect(a).not.toBe(cacheKey('x', 'p10', '22'));
    expect(a).not.toBe(cacheKey('x', 'p9', '24'));
    expect(a).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('setupDeps', () => {
  it('builds the cache once when lock equals base, then links', async () => {
    const s = setup();
    // installDeps hashes via the real fs; it needs the lock there, so stub through a missing lock = skip install
    expect(await setupDeps({ ...s.opts, fs: s.m.fs })).toBeNull();
    expect(s.note).toHaveBeenCalledWith(expect.stringMatching(/Cache aufgebaut in \d+s/));
  });

  it('hits an existing cache', async () => {
    const s = setup();
    const key = cacheKey('LOCK', ...KEY_ARGS);
    const cache = cacheDir(s.root, key);
    s.m.files.set(join(cache, '.hm-ready'), key);
    s.m.dirs.add(join(cache, 'node_modules'));
    s.m.files.set(join(cache, 'node_modules', '.hm-lock-hash'), 'H');
    s.m.dirs.add(join(cache, 'node_modules', '.pnpm'));
    expect(await setupDeps(s.opts)).toBeNull();
    expect(s.note).toHaveBeenCalledWith(`Abhängigkeiten: Cache-Treffer (${key.slice(0, 8)})`);
    expect(s.m.links.get(join(s.dir, 'node_modules', '.pnpm'))).toBe(join(cache, 'node_modules', '.pnpm'));
    expect(s.m.files.get(join(s.dir, 'node_modules', '.hm-linked'))).toBe(key);
    expect(s.run).not.toHaveBeenCalled();
    // second call: already linked, nothing happens
    s.note.mockClear();
    expect(await setupDeps(s.opts)).toBeNull();
    expect(s.note).not.toHaveBeenCalled();
  });

  it('builds a separate cache when the lockfile differs from base', async () => {
    const s = setup('CHANGED', 'LOCK');
    expect(await setupDeps(s.opts)).toBeNull();
    const key = cacheKey('CHANGED', ...KEY_ARGS);
    expect(s.run.mock.calls[0]![2].cwd).toBe(cacheDir(s.root, key));
    expect((s.run.mock.calls[0]![2] as { timeoutMs?: number }).timeoutMs).toBe(CACHE_TIMEOUT_MS);
    expect(s.m.files.get(join(s.dir, 'node_modules', '.hm-linked'))).toBe(key);
  });

  it('builds the cache when the base lock is unknown', async () => {
    const s = setup('LOCK', null);
    await setupDeps(s.opts);
    expect(s.run.mock.calls[0]![2].cwd).toBe(cacheDir(s.root, cacheKey('LOCK', ...KEY_ARGS)));
  });

  it('skips without lockfile', async () => {
    const s = setup();
    s.m.files.clear();
    expect(await setupDeps(s.opts)).toBeNull();
    expect(s.run).not.toHaveBeenCalled();
  });

  it('removes stale links before a local install', async () => {
    const s = setup('NEW', 'OLD');
    s.m.files.set(join(s.dir, 'node_modules', '.hm-linked'), 'oldkey');
    s.m.links.set(join(s.dir, 'node_modules', '.pnpm'), join(s.root, '_deps', 'oldkey'));
    await setupDeps(s.opts);
    expect([...s.m.links.values()].some((t) => t.includes('oldkey'))).toBe(false);
    expect(s.m.files.get(join(s.dir, 'node_modules', '.hm-linked'))).toBe(cacheKey('NEW', ...KEY_ARGS));
  });

  it('falls back to a local install when linking throws', async () => {
    const s = setup();
    const key = cacheKey('LOCK', ...KEY_ARGS);
    s.m.files.set(join(cacheDir(s.root, key), '.hm-ready'), key);
    s.m.dirs.add(join(cacheDir(s.root, key), 'node_modules'));
    s.m.fs.link = () => {
      throw new Error('EPERM');
    };
    s.m.files.set(join(cacheDir(s.root, key), 'node_modules', 'x'), '');
    s.m.dirs.add(join(cacheDir(s.root, key), 'node_modules', 'd'));
    await setupDeps(s.opts);
    expect(s.note).toHaveBeenCalledWith(expect.stringContaining('beschädigt (EPERM), wird neu aufgebaut'));
    expect(s.run).toHaveBeenCalled();
  });

  it('rebuilds a cache that cannot be linked and links the new one', async () => {
    const s = setup();
    const key = cacheKey('LOCK', ...KEY_ARGS);
    s.m.files.set(join(cacheDir(s.root, key), '.hm-ready'), key);
    s.m.dirs.add(join(cacheDir(s.root, key), 'node_modules'));
    s.m.dirs.add(join(cacheDir(s.root, key), 'node_modules', 'd'));
    const link = s.m.fs.link;
    let calls = 0;
    s.m.fs.link = (t, p) => {
      if (calls++ === 0) throw new Error('EPERM');
      link(t, p);
    };
    expect(await setupDeps(s.opts)).toBeNull();
    expect(s.run).toHaveBeenCalledTimes(1);
    // the broken cache stays in place (marked), the next generation is built and linked
    expect(s.m.files.has(join(cacheDir(s.root, key), '.hm-broken'))).toBe(true);
    expect(s.run.mock.calls[0]![2].cwd).toBe(cacheDir(s.root, `${key}.1`));
    expect(s.m.files.get(join(s.dir, 'node_modules', '.hm-linked'))).toBe(`${key}.1`);
  });

  it('falls back to a local install when the rebuild of a broken cache fails', async () => {
    const s = setup();
    const key = cacheKey('LOCK', ...KEY_ARGS);
    s.m.files.set(join(cacheDir(s.root, key), '.hm-ready'), key);
    s.m.dirs.add(join(cacheDir(s.root, key), 'node_modules'));
    s.m.dirs.add(join(cacheDir(s.root, key), 'node_modules', 'd'));
    s.m.fs.link = () => {
      throw new Error('EPERM');
    };
    s.run.mockRejectedValue(new Error('kaputt'));
    expect(await setupDeps(s.opts)).not.toBeNull();
    expect(s.note).toHaveBeenCalledWith(expect.stringContaining('Cache-Aufbau fehlgeschlagen'));
  });
});

describe('buildCache', () => {
  it('runs a single install for parallel callers with the same key', async () => {
    const s = setup();
    const key = cacheKey('LOCK', ...KEY_ARGS);
    const [a, b] = await Promise.all([buildCache(s.opts, key), buildCache(s.opts, key)]);
    expect([a, b]).toEqual([null, null]);
    expect(s.run).toHaveBeenCalledTimes(1);
    expect(s.note).toHaveBeenCalledWith('wartet auf Cache-Aufbau eines anderen Laufs');
  });

  it('removes the cache folder when the install fails', async () => {
    const s = setup();
    s.run.mockRejectedValue(new Error('boom'));
    const key = cacheKey('LOCK', ...KEY_ARGS);
    const problem = await buildCache(s.opts, key);
    expect(problem).toContain('boom');
    expect(s.m.fs.exists(join(cacheDir(s.root, key), '.hm-ready'))).toBe(false);
  });
});

describe('linkModules', () => {
  it('points workspace links into the worktree and keeps scoped folders real', async () => {
    const m = memFs();
    const cache = resolve('/c');
    const wt = resolve('/w');
    m.dirs.add(join(cache, 'apps/web/node_modules'));
    m.dirs.add(join(cache, 'apps/web/node_modules/@ab'));
    m.links.set(join(cache, 'apps/web/node_modules/@ab/shared'), join(cache, 'packages/shared'));
    m.dirs.add(join(cache, 'apps/web/node_modules/@types'));
    m.dirs.add(join(cache, 'apps/web/node_modules/@types/node'));
    m.files.set(join(cache, 'apps/web/node_modules/.modules.yaml'), 'y');
    await linkModules(cache, wt, ['apps/web'], m.fs);
    expect(m.links.get(join(wt, 'apps/web/node_modules/@ab/shared'))).toBe(join(wt, 'packages/shared'));
    expect(m.links.get(join(wt, 'apps/web/node_modules/@types/node'))).toBe(join(cache, 'apps/web/node_modules/@types/node'));
    expect(m.files.get(join(wt, 'apps/web/node_modules/.modules.yaml'))).toBe('y');
  });
});

describe('removeAllModules', () => {
  it('removes node_modules of root, apps/* and packages/* and leaves sources alone', async () => {
    const m = memFs();
    const wt = resolve('/w');
    for (const d of ['', 'apps/web', 'apps/server', 'packages/shared']) {
      m.dirs.add(join(wt, d, 'node_modules'));
      m.links.set(join(wt, d, 'node_modules', 'zod'), resolve('/c/zod'));
    }
    m.files.set(join(wt, 'apps/web/src/main.ts'), 'x');
    m.files.set(join(wt, 'packages/shared/package.json'), '{}');
    await removeAllModules(wt, m.fs);
    expect([...m.dirs].filter((d) => d.endsWith('node_modules'))).toEqual([]);
    expect(m.links.size).toBe(0);
    expect(m.files.has(join(wt, 'apps/web/src/main.ts'))).toBe(true);
    expect(m.files.has(join(wt, 'packages/shared/package.json'))).toBe(true);
  });

  it('does nothing for a worktree without apps, packages or node_modules', async () => {
    const m = memFs();
    await expect(removeAllModules(resolve('/empty'), m.fs)).resolves.toBeUndefined();
  });
});

describe('cleanupCaches', () => {
  it('keeps referenced, the newest and the newest finished cache', async () => {
    const m = memFs();
    const root = resolve('/wt');
    for (const [k, t] of [['a', 1], ['b', 2], ['c', 3], ['d', 4], ['e', 5]] as const) {
      m.dirs.add(join(root, '_deps', k));
      m.mt.set(join(root, '_deps', k), t);
    }
    m.files.set(join(root, 'HIVE-1', 'node_modules', '.hm-linked'), 'a');
    m.dirs.add(join(root, 'HIVE-1'));
    expect((await cleanupCaches(root, m.fs)).sort()).toEqual(['b', 'c', 'd']);
  });

  it('keeps only the newest finished generation and drops broken ones', async () => {
    const m = memFs();
    const root = resolve('/wt');
    for (const [k, t] of [['k', 1], ['k.1', 2], ['k.2', 3], ['k.3', 4]] as const) {
      m.dirs.add(join(root, '_deps', k));
      m.mt.set(join(root, '_deps', k), t);
    }
    m.files.set(join(root, '_deps', 'k', '.hm-ready'), 'k');
    m.files.set(join(root, '_deps', 'k.1', '.hm-ready'), 'k');
    m.files.set(join(root, '_deps', 'k.2', '.hm-ready'), 'k');
    m.files.set(join(root, '_deps', 'k.2', '.hm-broken'), 'x');
    m.files.set(join(root, '_deps', 'k.3', '.hm-ready'), 'k');
    m.files.set(join(root, '_deps', 'k.3', '.hm-broken'), 'x');
    expect((await cleanupCaches(root, m.fs)).sort()).toEqual(['k', 'k.2', 'k.3']);
  });
});

describe('prewarm', () => {
  it('builds for the base lock and cleans up; skips when ready', async () => {
    const s = setup();
    await prewarm(s.opts);
    expect(s.run).toHaveBeenCalledTimes(1);
    await prewarm(s.opts);
    expect(s.run).toHaveBeenCalledTimes(1);
    await prewarm({ ...s.opts, dir: join(s.root, 'none') });
  });
});

describe('runAgentInstall (HIVE-82)', () => {
  const sha = (s: string) => createHash('sha256').update(s).digest('hex');
  const ao = (s: ReturnType<typeof setup>, command: string) => ({
    dir: s.dir,
    git: s.g,
    command,
    run: s.run,
    fs: s.m.fs,
    platform: 'linux' as const,
    note: s.note,
  });

  it('is a no-op for a plain install with an unchanged lockfile', async () => {
    const s = setup();
    s.m.dirs.add(join(s.dir, 'node_modules'));
    s.m.dirs.add(join(s.dir, 'node_modules', '.bin'));
    s.m.files.set(join(s.dir, 'node_modules', '.modules.yaml'), 'y');
    s.m.files.set(join(s.dir, 'node_modules', '.hm-lock-hash'), sha('LOCK'));
    const r = await runAgentInstall(ao(s, 'pnpm install --filter @ab/shared...'));
    expect(r.code).toBe(0);
    expect(r.text).toMatch(/kein Install nötig/);
    expect(s.run).not.toHaveBeenCalled();
  });

  it('installs when node_modules lacks .bin or .modules.yaml despite a matching hash', async () => {
    const s = setup();
    s.m.dirs.add(join(s.dir, 'node_modules'));
    s.m.files.set(join(s.dir, 'node_modules', '.hm-lock-hash'), sha('LOCK'));
    const r = await runAgentInstall(ao(s, 'pnpm install'));
    expect(r.code).toBe(0);
    expect(s.run).toHaveBeenCalledTimes(1);
  });

  it('runs pnpm add under the lock and unlinks cache junctions first', async () => {
    const s = setup();
    s.m.files.set(join(s.dir, 'node_modules', '.hm-linked'), 'k');
    s.m.dirs.add(join(s.dir, 'node_modules'));
    const r = await runAgentInstall(ao(s, 'pnpm add zod'));
    expect(r.code).toBe(0);
    expect(s.m.files.has(join(s.dir, 'node_modules', '.hm-linked'))).toBe(false);
    expect(s.run).toHaveBeenCalledWith('pnpm add zod', [], expect.objectContaining({ cwd: s.dir, shell: true }));
  });

  it('leaves the shared cache untouched on pnpm add', async () => {
    const s = setup();
    const cacheFile = join(s.root, '_deps', 'k', 'node_modules', 'x', 'package.json');
    s.m.files.set(cacheFile, '{}');
    s.m.files.set(join(s.dir, 'node_modules', '.hm-linked'), 'k');
    s.m.dirs.add(join(s.dir, 'node_modules'));
    const before = [...s.m.files.keys()].filter((f) => f.includes('_deps')).sort();
    await runAgentInstall(ao(s, 'pnpm add zod'));
    expect([...s.m.files.keys()].filter((f) => f.includes('_deps')).sort()).toEqual(before);
    expect(s.m.files.get(cacheFile)).toBe('{}');
  });

  it('serializes two installs', async () => {
    const s = setup();
    let active = 0;
    let max = 0;
    s.run.mockImplementation(async () => {
      active++;
      max = Math.max(max, active);
      await new Promise((r) => setTimeout(r, 10));
      active--;
    });
    await Promise.all([runAgentInstall(ao(s, 'pnpm add a')), runAgentInstall(ao(s, 'pnpm add b'))]);
    expect(max).toBe(1);
  });

  it('reports failures and timeouts', async () => {
    const s = setup();
    s.run.mockRejectedValueOnce(new Error('boom'));
    expect(await runAgentInstall(ao(s, 'pnpm add x'))).toEqual({ code: 1, text: expect.stringContaining('boom') });
    s.run.mockRejectedValueOnce(new ExecTimeout('t'));
    expect((await runAgentInstall(ao(s, 'pnpm add x'))).text).toMatch(/Zeitlimit/);
    s.run.mockRejectedValueOnce(new ExecTimeout('t', ['a', 'resolved 68']));
    const t = (await runAgentInstall(ao(s, 'pnpm add x'))).text;
    expect(t).toMatch(/resolved 68/);
    expect(t).toMatch(/Netz.*Laufwerk.*Cache wurde nicht verändert/s);
    s.run.mockRejectedValueOnce('kaputt');
    expect((await runAgentInstall(ao(s, 'pnpm add x'))).text).toMatch(/kaputt/);
  });
});

describe('HIVE-149', () => {
  const hashTree = (dir: string): string => {
    const h = createHash('sha256');
    const walk = (d: string) => {
      for (const e of readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
        const p = join(d, e.name);
        h.update(p.slice(dir.length));
        if (e.isDirectory()) walk(p);
        else h.update(readFileSync(p));
      }
    };
    walk(dir);
    return h.digest('hex');
  };

  it('pnpm add finishes fast and leaves the shared _deps byte-identical (real fs)', async () => {
    const root = mkdtempSync(join(tmpdir(), 'hm149-'));
    try {
      const cache = join(root, '_deps', 'k');
      mkdirSync(join(cache, 'node_modules', 'x'), { recursive: true });
      writeFileSync(join(cache, 'node_modules', 'x', 'package.json'), '{"name":"x"}');
      const dir = join(root, 'HIVE-1');
      mkdirSync(join(dir, 'node_modules'), { recursive: true });
      writeFileSync(join(dir, 'node_modules', '.hm-linked'), 'k');
      const before = hashTree(join(root, '_deps'));
      const run = vi.fn(async (_c: string, _a: string[], o: { cwd: string }) => {
        mkdirSync(join(o.cwd, 'node_modules', 'yaml'), { recursive: true });
        writeFileSync(join(o.cwd, 'node_modules', 'yaml', 'package.json'), '{"name":"yaml"}');
      });
      const t0 = Date.now();
      const r = await runAgentInstall({ dir, git: git([]), command: 'pnpm add yaml@^2.9.1', run, platform: 'linux' });
      expect(r.code).toBe(0);
      expect(Date.now() - t0).toBeLessThan(60_000);
      expect(existsSync(join(dir, 'node_modules', 'yaml', 'package.json'))).toBe(true);
      expect(hashTree(join(root, '_deps'))).toBe(before);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('a changed lockfile builds a new cache generation and keeps the old one intact', async () => {
    const s = setup('LOCK', 'LOCK');
    expect(await setupDeps(s.opts)).toBeNull();
    const oldCache = cacheDir(s.root, cacheKey('LOCK', ...KEY_ARGS));
    expect(s.m.files.has(join(oldCache, '.hm-ready'))).toBe(true);
    const oldFiles = [...s.m.files.keys()].filter((f) => f.startsWith(oldCache)).sort();
    s.m.files.set(join(s.dir, 'pnpm-lock.yaml'), 'LOCK2');
    expect(await setupDeps({ ...s.opts, baseLock: 'LOCK2' })).toBeNull();
    const newCache = cacheDir(s.root, cacheKey('LOCK2', ...KEY_ARGS));
    expect(newCache).not.toBe(oldCache);
    expect(s.m.files.has(join(newCache, '.hm-ready'))).toBe(true);
    expect([...s.m.files.keys()].filter((f) => f.startsWith(oldCache)).sort()).toEqual(oldFiles);
  });

  it('storeProblem flags a store on another volume', () => {
    expect(storeProblem(null, '/wt')).toBeNull();
    expect(storeProblem(resolve('/a/store'), resolve('/wt/x'))).toBeNull();
    if (process.platform === 'win32') {
      expect(storeProblem('C:\\store', 'E:\\wt\\HIVE-1')).toMatch(/anderen Laufwerk/);
      expect(storeProblem('e:\\store', 'E:\\wt')).toBeNull();
    }
  });

  it('names the measured cause on timeout and warns up front', async () => {
    const s = setup();
    s.run.mockRejectedValueOnce(new ExecTimeout('t', ['resolved 68']));
    const store = process.platform === 'win32' ? 'C:\\s' : null;
    const r = await runAgentInstall({ dir: s.dir, git: s.g, command: 'pnpm add x', run: s.run, fs: s.m.fs, platform: 'linux', note: s.note, storePath: async () => store });
    if (store) {
      expect(r.text).toMatch(/Gemessene Ursache: pnpm-Store/);
      expect(s.note).toHaveBeenCalledWith(expect.stringMatching(/^Warnung: pnpm-Store/));
    } else expect(r.text).not.toMatch(/Gemessene Ursache/);
  });
});

describe('missingDeps', () => {
  it('lists direct dependencies that do not resolve, per workspace folder', () => {
    const m = memFs();
    const wt = resolve('/wt/HIVE-1');
    m.files.set(join(wt, 'package.json'), JSON.stringify({ devDependencies: { turbo: '1' } }));
    m.files.set(join(wt, 'packages/shared/package.json'), JSON.stringify({ dependencies: { zod: '3' }, devDependencies: { vitest: '2' } }));
    m.files.set(join(wt, 'apps/broken/package.json'), '{not json');
    m.files.set(join(wt, 'node_modules/turbo/package.json'), '{}');
    m.files.set(join(wt, 'packages/shared/node_modules/vitest/package.json'), '{}');
    expect(missingDeps(wt, ['', 'packages/shared', 'apps/broken', 'apps/none'], m.fs)).toEqual(['packages/shared:zod']);
  });

  it('relinks a worktree whose marker matches but whose packages are missing', async () => {
    const s = setup();
    const key = cacheKey('LOCK', ...KEY_ARGS);
    s.m.files.set(join(cacheDir(s.root, key), '.hm-ready'), key);
    s.m.dirs.add(join(cacheDir(s.root, key), 'node_modules'));
    s.m.files.set(join(s.dir, 'node_modules', '.hm-linked'), key);
    s.m.files.set(join(s.dir, 'package.json'), JSON.stringify({ dependencies: { zod: '3' } }));
    // after linking zod still does not resolve: the cache is rebuilt once, then a local install follows
    expect(await setupDeps(s.opts)).toBeNull();
    expect(s.note).toHaveBeenCalledWith(expect.stringContaining('fehlende Pakete: .:zod'));
  });

  it('does not report "kein Install nötig" when a dependency is missing', async () => {
    const s = setup();
    s.m.dirs.add(join(s.dir, 'node_modules'));
    s.m.dirs.add(join(s.dir, 'node_modules', '.bin'));
    s.m.files.set(join(s.dir, 'node_modules', '.modules.yaml'), 'y');
    s.m.files.set(join(s.dir, 'node_modules', '.hm-lock-hash'), createHash('sha256').update('LOCK').digest('hex'));
    s.m.files.set(join(s.dir, 'package.json'), JSON.stringify({ dependencies: { zod: '3' } }));
    const r = await runAgentInstall({ dir: s.dir, git: s.g, command: 'pnpm install', run: s.run, fs: s.m.fs, platform: 'linux', note: s.note });
    expect(r.code).toBe(0);
    expect(s.run).toHaveBeenCalledTimes(1);
  });
});

describe('cache generations', () => {
  it('cleanup removes broken caches that nothing links to, even when they are new', async () => {
    const m = memFs();
    const root = resolve('/wt');
    for (const [k, t] of [['a', 1], ['b', 2], ['c', 3]] as const) {
      m.dirs.add(join(root, '_deps', k));
      m.mt.set(join(root, '_deps', k), t);
    }
    m.files.set(join(root, '_deps', 'c', '.hm-broken'), 'x');
    expect((await cleanupCaches(root, m.fs)).sort()).toEqual(['a', 'c']);
  });
});
