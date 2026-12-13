import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readDesign, syncDesign } from './design-sync';
import type { HashStore } from './repo-docs';

describe('design sync', () => {
  let repo: string;
  const store = (): HashStore & { saved: Record<string, string> } => {
    const s = { saved: {} } as HashStore & { saved: Record<string, string> };
    s.load = async () => s.saved;
    s.save = async (_r, h) => {
      s.saved = h;
    };
    return s;
  };

  beforeEach(async () => {
    repo = await mkdtemp(join(tmpdir(), 'hm-design-'));
    await mkdir(join(repo, 'design', 'sub'), { recursive: true });
    await writeFile(join(repo, 'design', 'P-01.html'), '<p>1</p>');
    await writeFile(join(repo, 'design', 'P-01.png'), Buffer.from([1, 2, 3]));
    await writeFile(join(repo, 'design', 'sub', 'a.css'), 'a{}');
    await writeFile(join(repo, 'design', 'notes.exe'), 'nope');
    await writeFile(join(repo, 'design', 'big.html'), 'x'.repeat(2_000_001));
  });
  afterEach(() => rm(repo, { recursive: true, force: true }));

  it('reads only whitelisted, small files; binaries as base64', async () => {
    const files = await readDesign(repo);
    expect(files.map((f) => [f.path, f.encoding])).toEqual([
      ['P-01.html', 'utf8'],
      ['P-01.png', 'base64'],
      ['sub/a.css', 'utf8'],
    ]);
    expect(files[1]!.data).toBe('AQID');
    expect(await readDesign(join(repo, 'leer'))).toEqual([]);
  });

  it('sends a delta: first all, then nothing, then only the change and removals', async () => {
    const st = store();
    const request = vi.fn(async (_m: string, _p: unknown) => ({}));
    expect(await syncDesign({ repoPath: repo, store: st, request })).toEqual({ sent: 3, skipped: 0 });
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0]![1]).toMatchObject({ present: ['P-01.html', 'P-01.png', 'sub/a.css'] });

    expect(await syncDesign({ repoPath: repo, store: st, request })).toEqual({ sent: 0, skipped: 3 });
    expect(request).toHaveBeenCalledTimes(1);

    await writeFile(join(repo, 'design', 'P-01.html'), '<p>2</p>');
    expect(await syncDesign({ repoPath: repo, store: st, request })).toEqual({ sent: 1, skipped: 2 });

    await rm(join(repo, 'design', 'sub', 'a.css'))
    expect(await syncDesign({ repoPath: repo, store: st, request })).toEqual({ sent: 0, skipped: 2 });
    expect(request).toHaveBeenCalledTimes(3);
    expect(request.mock.calls[2]![1]).toMatchObject({ files: [], present: ['P-01.html', 'P-01.png'] });

    expect((await syncDesign({ repoPath: repo, store: st, request, force: true })).sent).toBe(2);
  });

  it('reads from the base worktree but reports the user repo path', async () => {
    const baseDir = await mkdtemp(join(tmpdir(), 'hm-base-'));
    await mkdir(join(baseDir, 'design'));
    await writeFile(join(baseDir, 'design', 'N-01.html'), '<p>neu</p>');
    const request = vi.fn(async (_m: string, _p: unknown) => ({}));
    const baseWorktree = vi.fn(async () => baseDir);
    await syncDesign({ repoPath: repo, store: store(), request, base: 'dev', baseWorktree });
    expect(baseWorktree).toHaveBeenCalledWith(repo, 'dev');
    expect(request.mock.calls[0]![1]).toMatchObject({ repoPath: repo, present: ['N-01.html'] });
    await rm(baseDir, { recursive: true, force: true });
  });

  it('picks up a draft merged into base later, without touching the checkout', async () => {
    const baseDir = await mkdtemp(join(tmpdir(), 'hm-base-'));
    await mkdir(join(baseDir, 'design'));
    const request = vi.fn(async (_m: string, _p: unknown) => ({}));
    const s = store();
    const opts = { repoPath: repo, store: s, request, base: 'dev', baseWorktree: async () => baseDir };
    await syncDesign(opts);
    await writeFile(join(baseDir, 'design', 'M-01.html'), '<p>gemergt</p>');
    const r = await syncDesign(opts);
    expect(r.sent).toBe(1);
    expect(request.mock.calls.at(-1)![1]).toMatchObject({ present: ['M-01.html'] });
    await rm(baseDir, { recursive: true, force: true });
  });

  it('splits large changes into packages and keeps the old state when the server fails', async () => {
    for (let i = 0; i < 5; i++) await writeFile(join(repo, 'design', `b${i}.html`), 'y'.repeat(1_900_000));
    const st = store();
    const request = vi.fn(async (_m: string, _p: unknown) => ({}));
    await syncDesign({ repoPath: repo, store: st, request });
    expect(request.mock.calls.length).toBeGreaterThan(1);

    const failing = store();
    const bad = vi.fn(async () => Promise.reject(new Error('Server weg')));
    await expect(syncDesign({ repoPath: repo, store: failing, request: bad })).rejects.toThrow('Server weg');
    expect(failing.saved).toEqual({});
  });
});
