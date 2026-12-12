import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { codegraphConfig, prepareAndResolve, prepareCodegraph, resolveCodegraph } from './codegraph';

describe('prepareCodegraph', () => {
  const repo = '/repo';
  const wt = '/wt';
  const idx = (d: string) => join(d, '.codegraph');
  const setup = (present: string[], help = 'usage: init sync serve') => {
    const calls: string[] = [];
    const copied: string[] = [];
    const removed: string[] = [];
    return {
      calls,
      copied,
      removed,
      deps: {
        exists: async (p: string) => present.includes(p),
        exec: async (cwd: string, args: string[]) => {
          calls.push(`${cwd}:${args.join(' ')}`);
          return args[0] === '--help' ? help : '';
        },
        copy: async (f: string, t: string) => void copied.push(`${f}>${t}`),
        remove: async (p: string) => void removed.push(p),
      },
    };
  };

  it('copies the main index into a fresh worktree', async () => {
    const s = setup([idx(repo)]);
    await prepareCodegraph(wt, repo, s.deps);
    expect(s.copied).toEqual([`${idx(repo)}>${idx(wt)}`]);
    expect(s.calls).not.toContain(`${repo}:init`);
  });

  it('runs init in the main repo first when it has no index', async () => {
    const s = setup([]);
    await prepareCodegraph(wt, repo, s.deps);
    expect(s.calls).toContain(`${repo}:init`);
  });

  it('syncs an existing worktree index when the CLI supports it', async () => {
    const s = setup([idx(repo), idx(wt)]);
    await prepareCodegraph(wt, repo, s.deps);
    expect(s.calls).toContain(`${wt}:sync`);
    expect(s.copied).toEqual([]);
  });

  it('replaces the old copy when sync is unavailable', async () => {
    const s = setup([idx(repo), idx(wt)], 'usage: init serve');
    await prepareCodegraph(wt, repo, s.deps);
    expect(s.removed).toEqual([idx(wt)]);
    expect(s.copied).toHaveLength(1);
  });

  it('syncs the main repo for the consultant (cwd = repo)', async () => {
    const s = setup([idx(repo)]);
    await prepareCodegraph(repo, repo, s.deps);
    expect(s.calls).toContain(`${repo}:sync`);
    expect(s.copied).toEqual([]);
  });

  it('never throws when the binary or init fails; warning stays via resolve', async () => {
    const deps = {
      exists: async () => false,
      exec: async () => {
        throw new Error('ENOENT');
      },
      env: { PATH: '' },
    };
    await expect(prepareCodegraph(wt, repo, deps)).resolves.toBe('init fehlgeschlagen');
    await expect(prepareAndResolve(wt, repo, deps)).resolves.toMatchObject({
      ok: false,
      warning: expect.stringContaining('init fehlgeschlagen'),
    });
  });

  it('reports a failed sync as note and the index date (HIVE-53)', async () => {
    const deps = {
      exists: async () => true,
      exec: async (_cwd: string, args: string[]) => {
        if (args[0] === 'sync') throw new Error('x');
        return 'sync';
      },
      env: { PATH: '' , CODEGRAPH_COMMAND: '/bin/cg' },
      mtime: async () => '2026-12-11T10:00:00.000Z',
    };
    await expect(prepareAndResolve(repo, repo, deps)).resolves.toMatchObject({
      ok: true,
      indexedAt: '2026-12-11T10:00:00.000Z',
      note: 'sync fehlgeschlagen',
    });
  });
});

describe('codegraphConfig', () => {
  it('defaults to the codegraph binary (.cmd on Windows)', () => {
    expect(codegraphConfig({}, 'linux')).toEqual({ command: 'codegraph', args: ['serve', '--mcp'] });
    expect(codegraphConfig({}, 'win32').command).toBe('codegraph.cmd');
  });
  it('can be overridden centrally via env', () => {
    expect(codegraphConfig({ CODEGRAPH_COMMAND: '/x/cg', CODEGRAPH_ARGS: 'mcp  --foo' })).toEqual({
      command: '/x/cg',
      args: ['mcp', '--foo'],
    });
  });
});

describe('resolveCodegraph', () => {
  const env = { PATH: ['/a', '/b'].join(process.platform === 'win32' ? ';' : ':') };
  const base = { env, platform: 'linux' as const };

  it('returns a stdio server rooted at cwd when binary and index exist', async () => {
    const r = await resolveCodegraph('/p', {
      ...base,
      exists: async (f) => f === join('/b', 'codegraph') || f === join('/p', '.codegraph'),
    });
    expect(r).toEqual({
      ok: true,
      server: { type: 'stdio', command: 'codegraph', args: ['serve', '--mcp'], cwd: '/p' },
    });
  });

  it('warns when the binary is missing', async () => {
    const r = await resolveCodegraph('/p', { ...base, exists: async () => false });
    expect(r).toMatchObject({ ok: false, warning: expect.stringContaining('codegraph init') });
  });

  it('warns when the project is not initialised', async () => {
    const r = await resolveCodegraph('/p', { ...base, exists: async (f) => f === join('/b', 'codegraph') });
    expect(r).toMatchObject({ ok: false, warning: expect.stringContaining('nicht initialisiert') });
  });

  it('checks an explicit command path directly', async () => {
    const r = await resolveCodegraph('/p', {
      env: { CODEGRAPH_COMMAND: '/opt/cg' },
      exists: async () => true,
    });
    expect(r).toMatchObject({ ok: true });
  });

  it('works with the real filesystem lookup', async () => {
    const r = await resolveCodegraph('/definitely/not/here', { env: { PATH: '' } });
    expect(r.ok).toBe(false);
  });
});
