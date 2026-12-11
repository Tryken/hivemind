import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cleanupMergedWorktree, ensureWorktree, git, worktreePath } from './git';

describe('cleanupMergedWorktree', () => {
  it('removes worktree and branch only when merged into origin/base', async () => {
    const calls: string[][] = [];
    const ok = async (_cwd: string, args: string[]) => (calls.push(args), '');
    expect(await cleanupMergedWorktree('/r/hm', 'HM-1-x', 'dev', ok)).toBe(true);
    expect(calls.map((c) => c[0])).toEqual(['fetch', 'merge-base', 'worktree', 'branch']);
    const notMerged = async (_cwd: string, args: string[]) => {
      if (args[0] === 'merge-base') throw new Error('nope');
      calls.push(['x', ...args]);
      return '';
    };
    calls.length = 0;
    expect(await cleanupMergedWorktree('/r/hm', 'HM-1-x', 'dev', notMerged)).toBe(false);
    expect(calls.some((c) => c[1] === 'worktree' || c[1] === 'branch')).toBe(false);
  });
});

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

  it('reports git errors readably', async () => {
    await expect(git(tmpdir(), ['rev-parse', '--verify', 'does-not-exist-xyz'])).rejects.toThrow();
  });
});
