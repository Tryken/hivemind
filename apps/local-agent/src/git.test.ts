import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkRepoFresh, ensureWorktree, git, worktreePath } from './git';

describe('git worktrees', () => {
  it('creates a branch worktree from base, then reuses it; reuses existing branches', async () => {
    const root = mkdtempSync(join(tmpdir(), 'hm-git-'));
    const repo = join(root, 'hm');
    await git(root, ['init', '-q', '-b', 'dev', repo]);
    await git(repo, ['-c', 'user.email=a@b', '-c', 'user.name=a', 'commit', '-q', '--allow-empty', '-m', 'init']);

    const dir = await ensureWorktree(repo, 'HM-1-test', 'dev');
    expect(dir).toBe(worktreePath(repo, 'HM-1-test'));
    expect((await git(dir, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim()).toBe('HM-1-test');
    expect(await ensureWorktree(repo, 'HM-1-test', 'dev')).toBe(dir);

    await git(repo, ['branch', 'HM-2-old']);
    const dir2 = await ensureWorktree(repo, 'HM-2-old', 'dev');
    expect((await git(dir2, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim()).toBe('HM-2-old');

    mkdirSync(worktreePath(repo, 'HM-3-blocked'), { recursive: true });
    await expect(ensureWorktree(repo, 'HM-3-blocked', 'dev')).rejects.toThrow(/kein Arbeitsordner/);
  });

  async function setup() {
    const root = mkdtempSync(join(tmpdir(), 'hm-git-'));
    const origin = join(root, 'origin');
    const repo = join(root, 'hm');
    const c = ['-c', 'user.email=a@b', '-c', 'user.name=a', 'commit', '-q', '--allow-empty', '-m'];
    await git(root, ['init', '-q', '-b', 'dev', origin]);
    await git(origin, [...c, 'one']);
    await git(root, ['clone', '-q', origin, repo]);
    await git(origin, [...c, 'two']);
    return { origin, repo, c };
  }

  it('fetches and branches new worktrees from origin/base, not the stale local base', async () => {
    const { origin, repo } = await setup();
    const dir = await ensureWorktree(repo, 'HM-5-new', 'dev');
    expect((await git(dir, ['rev-parse', 'HEAD'])).trim()).toBe((await git(origin, ['rev-parse', 'dev'])).trim());
    expect((await git(repo, ['rev-parse', 'dev'])).trim()).not.toBe((await git(dir, ['rev-parse', 'HEAD'])).trim());
  });

  it('leaves existing ticket branches untouched', async () => {
    const { repo } = await setup();
    await git(repo, ['branch', 'HM-6-old']);
    const before = (await git(repo, ['rev-parse', 'HM-6-old'])).trim();
    const calls: string[][] = [];
    const run = (cwd: string, args: string[]) => {
      calls.push(args);
      return git(cwd, args);
    };
    await ensureWorktree(repo, 'HM-6-old', 'dev', run);
    expect((await git(repo, ['rev-parse', 'HM-6-old'])).trim()).toBe(before);
    expect(calls.some((a) => a[0] === 'fetch')).toBe(false);
  });

  it('warns on fetch failure and continues with the local base', async () => {
    const { origin, repo } = await setup();
    await git(repo, ['remote', 'set-url', 'origin', join(origin, 'missing')]);
    const warnings: string[] = [];
    const dir = await ensureWorktree(repo, 'HM-7-off', 'dev', git, undefined, (m) => void warnings.push(m));
    expect(warnings[0]).toMatch(/fetch origin dev fehlgeschlagen/);
    expect((await git(dir, ['rev-parse', 'HEAD'])).trim()).toBe((await git(repo, ['rev-parse', 'dev'])).trim());
  });

  it('checkRepoFresh reports a checkout behind origin and fetch errors', async () => {
    const { origin, repo } = await setup();
    const notes = await checkRepoFresh(repo, 'dev');
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatch(/1 Commit\(s\) hinter origin\/dev/);
    await git(repo, ['remote', 'set-url', 'origin', join(origin, 'missing')]);
    expect((await checkRepoFresh(repo, 'dev'))[0]).toMatch(/fehlgeschlagen/);
  });

  it('reports git errors readably', async () => {
    await expect(git(tmpdir(), ['rev-parse', '--verify', 'does-not-exist-xyz'])).rejects.toThrow();
  });
});
