import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readDesign, syncDesign } from './design-sync';
import type { HashStore } from './repo-docs';

describe('design sync', () => {
  let repo: string;
  /** only the design.sync calls (each sync first asks for the server manifest) */
  const syncs = (r: { mock: { calls: unknown[][] } }) => r.mock.calls.filter((c) => c[0] === 'design.sync');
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
    expect(syncs(request)).toHaveLength(1);
    expect(syncs(request)[0]![1]).toMatchObject({ present: ['P-01.html', 'P-01.png', 'sub/a.css'] });

    expect(await syncDesign({ repoPath: repo, store: st, request })).toEqual({ sent: 0, skipped: 3 });
    expect(syncs(request)).toHaveLength(1);

    await writeFile(join(repo, 'design', 'P-01.html'), '<p>2</p>');
    expect(await syncDesign({ repoPath: repo, store: st, request })).toEqual({ sent: 1, skipped: 2 });

    await rm(join(repo, 'design', 'sub', 'a.css'))
    expect(await syncDesign({ repoPath: repo, store: st, request })).toEqual({ sent: 0, skipped: 2 });
    expect(syncs(request)).toHaveLength(3);
    expect(syncs(request)[2]![1]).toMatchObject({ files: [], present: ['P-01.html', 'P-01.png'] });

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
    expect(syncs(request)[0]![1]).toMatchObject({ repoPath: repo, present: ['N-01.html'] });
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
    expect(syncs(request).at(-1)![1]).toMatchObject({ present: ['M-01.html'] });
    await rm(baseDir, { recursive: true, force: true });
  });

  it('splits large changes into packages and keeps the old state when the server fails', async () => {
    for (let i = 0; i < 5; i++) await writeFile(join(repo, 'design', `b${i}.html`), 'y'.repeat(1_900_000));
    const st = store();
    const request = vi.fn(async (_m: string, _p: unknown) => ({}));
    await syncDesign({ repoPath: repo, store: st, request });
    expect(syncs(request).length).toBeGreaterThan(1);

    const failing = store();
    const bad = vi.fn(async () => Promise.reject(new Error('Server weg')));
    await expect(syncDesign({ repoPath: repo, store: failing, request: bad })).rejects.toThrow('Server weg');
    expect(failing.saved).toEqual({});
  });

  it('HIVE-105: diffs against the server manifest, so files the server lost go up again', async () => {
    const st = store();
    const request = vi.fn(async (_m: string, _p: unknown) => ({}));
    await syncDesign({ repoPath: repo, store: st, request }); // local store now says "all sent"
    // the server has only P-01.png (same bytes) and an old a.css
    const png = (await readDesign(repo)).find((f) => f.path === 'P-01.png')!.hash;
    const withManifest = vi.fn(async (m: string, _p: unknown) => (m === 'design.manifest' ? { files: { 'P-01.png': png, 'sub/a.css': 'alt' } } : {}));
    expect(await syncDesign({ repoPath: repo, store: st, request: withManifest })).toEqual({ sent: 2, skipped: 1 });
    expect(withManifest.mock.calls[0]).toEqual(['design.manifest', { repoPath: repo }]);
    expect((syncs(withManifest)[0]![1] as { files: { path: string }[] }).files.map((f) => f.path)).toEqual(['P-01.html', 'sub/a.css']);
    // the server has everything: nothing is sent, even with an empty local store
    const full = Object.fromEntries((await readDesign(repo)).map((f) => [f.path, f.hash]));
    const complete = vi.fn(async (m: string, _p: unknown) => (m === 'design.manifest' ? { files: full } : {}));
    expect(await syncDesign({ repoPath: repo, store: store(), request: complete })).toEqual({ sent: 0, skipped: 3 });
    expect(syncs(complete)).toHaveLength(0);
  });

  it('HIVE-105: falls back to the local store when the server has no manifest', async () => {
    const st = store();
    const old = vi.fn(async (m: string, _p: unknown) => (m === 'design.manifest' ? Promise.reject(new Error('unbekannt')) : {}));
    expect((await syncDesign({ repoPath: repo, store: st, request: old })).sent).toBe(3);
    expect((await syncDesign({ repoPath: repo, store: st, request: old })).sent).toBe(0);
    const nul = vi.fn(async (m: string, _p: unknown) => (m === 'design.manifest' ? null : {}));
    expect((await syncDesign({ repoPath: repo, store: st, request: nul, force: true })).sent).toBe(3);
  });
});
