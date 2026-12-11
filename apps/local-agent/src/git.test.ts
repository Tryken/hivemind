import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { checkpoint, ensureWorktree, git, worktreePath } from './git';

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

  it('checkpoint commits WIP and pushes only the ticket branch', async () => {
    const calls: string[][] = [];
    const run = async (_cwd: string, args: string[]) => {
      calls.push(args);
      if (args[0] === 'status') return ' M a.ts\n?? .env\n?? new.ts\n';
      if (args[0] === 'rev-parse') return 'abc123\n';
      return '';
    };
    const cp = await checkpoint('/wt', 'HM-1', 'HM-1-x', 'dev', 'Edit a.ts', run);
    expect(cp).toMatchObject({ commit: 'abc123', files: ['a.ts', 'new.ts'], skipped: ['.env'], pushed: true });
    expect(calls).toContainEqual(['commit', '--no-verify', '-m', 'HM-1: WIP']);
    expect(calls).toContainEqual(['push', '--no-verify', 'origin', 'HM-1-x']);
    expect(calls.find((c) => c[0] === 'add')).toContain(':(exclude).env');
  });

  it('checkpoint makes no commit without changes but still pushes', async () => {
    const calls: string[][] = [];
    const cp = await checkpoint('/wt', 'HM-1', 'HM-1-x', 'dev', undefined, async (_c, a) => (calls.push(a), ''));
    expect(cp.commit).toBeUndefined();
    expect(calls.some((c) => c[0] === 'commit')).toBe(false);
    expect(cp.pushed).toBe(true);
  });

  it('checkpoint never pushes the base branch or foreign names', async () => {
    const run = vi.fn(async () => '');
    for (const b of ['dev', 'main', 'HM-1-x; rm']) {
      const cp = await checkpoint('/wt', 'HM-1', b, b === 'dev' ? 'dev' : 'x', undefined, run);
      expect(cp.error).toContain('kein Ticket-Branch');
    }
    expect(run).not.toHaveBeenCalled();
  });

  it('checkpoint survives failing commit and push', async () => {
    const run = async (_c: string, a: string[]) => {
      if (a[0] === 'status') return ' M a.ts\n';
      if (a[0] === 'commit') throw new Error('Author identity unknown');
      if (a[0] === 'push') throw new Error('no remote');
      return '';
    };
    const cp = await checkpoint('/wt', 'HM-1', 'HM-1-x', 'dev', undefined, run);
    expect(cp.pushed).toBe(false);
    expect(cp.error).toMatch(/Commit fehlgeschlagen.*Push fehlgeschlagen/);
  });

  it('ensureWorktree takes over a branch from the remote when it is missing locally', async () => {
    const calls: string[][] = [];
    const run = async (_c: string, a: string[]) => {
      calls.push(a);
      return a[0] === 'rev-parse' ? 'sha\n' : '';
    };
    await ensureWorktree('/r/hm', 'HM-1-x', 'dev', run, () => false);
    expect(calls).toContainEqual(['fetch', 'origin', 'HM-1-x']);
    expect(calls.some((c) => c[0] === 'worktree' && c.includes('origin/HM-1-x'))).toBe(true);
  });

  it('reports git errors readably', async () => {
    await expect(git(tmpdir(), ['rev-parse', '--verify', 'does-not-exist-xyz'])).rejects.toThrow();
  });
});
