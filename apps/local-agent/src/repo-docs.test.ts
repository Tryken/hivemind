import { describe, expect, it, vi } from 'vitest';
import type { Git } from './git';
import { changedDocs, collectRepoDocs, readRepoDocs, sha256, syncRepoDocs, type HashStore } from './repo-docs';

const repoFiles: Record<string, string> = {
  'docs/spec.md': '# Spec',
  'docs/img.png': 'x',
  'documentation/a/b.MD': '# B',
};

/** fake git: fetch ok, origin/dev exists, ls-tree lists the files, show returns the content */
const fakeGit = (opts: { remote?: boolean; files?: Record<string, string> } = {}): Git & { calls: string[][] } => {
  const files = opts.files ?? repoFiles;
  const calls: string[][] = [];
  const g = vi.fn(async (_cwd: string, args: string[]) => {
    calls.push(args);
    if (args[0] === 'rev-parse') return opts.remote === false ? Promise.reject(new Error('no ref')) : 'sha';
    if (args[0] === 'ls-tree') return `${Object.keys(files).join('\n')}\n`;
    if (args[0] === 'show') return files[args[1]!.split(':')[1]!] ?? '';
    return '';
  });
  return Object.assign(g, { calls });
};

const memoryStore = (initial: Record<string, string> = {}): HashStore & { saved: Record<string, string> } => {
  const s = { saved: initial } as HashStore & { saved: Record<string, string> };
  s.load = async () => s.saved;
  s.save = async (_r, h) => {
    s.saved = h;
  };
  return s;
};

describe('readRepoDocs', () => {
  it('reads only markdown files of docs/ and documentation/ from origin/<base>', async () => {
    const run = fakeGit();
    const files = await readRepoDocs('/r', 'dev', run);
    expect(files.map((f) => f.path)).toEqual(['docs/spec.md', 'documentation/a/b.MD']);
    expect(run.calls).toContainEqual(['ls-tree', '-r', '--name-only', 'origin/dev', '--', 'docs', 'documentation']);
    expect(run.calls).toContainEqual(['show', 'origin/dev:docs/spec.md']);
  });

  it('falls back to the local branch without a remote ref', async () => {
    const run = fakeGit({ remote: false });
    await readRepoDocs('/r', 'dev', run);
    expect(run.calls.find((c) => c[0] === 'ls-tree')).toContain('dev');
  });

  it('skips files over the size limit', async () => {
    const run = fakeGit({ files: { 'docs/big.md': 'x'.repeat(400_001), 'docs/ok.md': 'ok' } });
    expect((await readRepoDocs('/r', 'dev', run)).map((f) => f.path)).toEqual(['docs/ok.md']);
  });
});

describe('changedDocs (SHA-256 skip)', () => {
  const files = [
    { path: 'docs/a.md', content: 'A' },
    { path: 'docs/b.md', content: 'B' },
  ];

  it('returns every file when nothing is known yet', async () => {
    const r = await changedDocs('/r', files, memoryStore());
    expect(r.changed).toHaveLength(2);
    expect(r.skipped).toBe(0);
  });

  it('skips files with an unchanged hash and keeps changed ones', async () => {
    const store = memoryStore({ 'docs/a.md': sha256('A'), 'docs/b.md': sha256('alt') });
    const r = await changedDocs('/r', files, store);
    expect(r.changed.map((f) => f.path)).toEqual(['docs/b.md']);
    expect(r.skipped).toBe(1);
  });

  it('stores the hashes only on commit and drops vanished files', async () => {
    const store = memoryStore({ 'docs/gone.md': 'h' });
    const r = await changedDocs('/r', files, store);
    expect(store.saved).toEqual({ 'docs/gone.md': 'h' });
    await r.commit();
    expect(store.saved).toEqual({ 'docs/a.md': sha256('A'), 'docs/b.md': sha256('B') });
  });

  it('force ignores the stored hashes', async () => {
    const store = memoryStore({ 'docs/a.md': sha256('A'), 'docs/b.md': sha256('B') });
    expect((await changedDocs('/r', files, store, true)).changed).toHaveLength(2);
  });
});

describe('syncRepoDocs (after reviewer merge)', () => {
  it('sends changed files via docs.index, then a second run sends nothing', async () => {
    const store = memoryStore();
    const request = vi.fn(async () => ({ sections: 1 }));
    const opts = { repoPath: '/r', base: 'dev', runId: 'run1', run: fakeGit(), store, request };
    expect(await syncRepoDocs(opts)).toEqual({ sent: 2, skipped: 0 });
    expect(request).toHaveBeenCalledWith('docs.index', {
      runId: 'run1',
      files: [
        { path: 'docs/spec.md', content: '# Spec' },
        { path: 'documentation/a/b.MD', content: '# B' },
      ],
    });
    request.mockClear();
    expect(await syncRepoDocs(opts)).toEqual({ sent: 0, skipped: 2 });
    expect(request).not.toHaveBeenCalled();
  });

  it('keeps the old hashes when the server rejects the files, so they are sent again', async () => {
    const store = memoryStore();
    const request = vi.fn(async () => Promise.reject(new Error('Server weg')));
    await expect(syncRepoDocs({ repoPath: '/r', base: 'dev', runId: 'r', run: fakeGit(), store, request })).rejects.toThrow(
      'Server weg',
    );
    expect(store.saved).toEqual({});
  });

  it('sends large sets in batches of 50', async () => {
    const files = Object.fromEntries(Array.from({ length: 120 }, (_, i) => [`docs/f${i}.md`, `c${i}`]));
    const request = vi.fn(async () => ({}));
    await syncRepoDocs({ repoPath: '/r', base: 'dev', runId: 'r', run: fakeGit({ files }), store: memoryStore(), request });
    expect(request).toHaveBeenCalledTimes(3);
  });
});

describe('collectRepoDocs (rebuild command)', () => {
  it('returns all files when forced and stores the state', async () => {
    const store = memoryStore({ 'docs/spec.md': sha256('# Spec') });
    const r = await collectRepoDocs({ repoPath: '/r', base: 'dev', run: fakeGit(), store, force: true });
    expect(r.files).toHaveLength(2);
    expect(Object.keys(store.saved)).toHaveLength(2);
  });

  it('skips known files when not forced', async () => {
    const store = memoryStore({ 'docs/spec.md': sha256('# Spec') });
    const r = await collectRepoDocs({ repoPath: '/r', base: 'dev', run: fakeGit(), store, force: false });
    expect(r.files.map((f) => f.path)).toEqual(['documentation/a/b.MD']);
    expect(r.skipped).toBe(1);
  });
});
