import { execFile } from 'node:child_process';
import { basename, dirname, join } from 'node:path';

/** Runs git without a shell; resolves stdout, rejects with git's message. */
export type Git = (cwd: string, args: string[]) => Promise<string>;

export const git: Git = (cwd, args) =>
  new Promise((resolve, reject) => {
    execFile('git', args, { cwd, windowsHide: true, maxBuffer: 10 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) reject(new Error((stderr || err.message).trim().split('\n').slice(-3).join(' ')));
      else resolve(stdout);
    });
  });

/** Worktrees live next to the repo, so the repo's own tooling never sees them. */
export const worktreePath = (repoPath: string, branch: string): string =>
  join(dirname(repoPath), '.hivemind-worktrees', basename(repoPath), branch);

/**
 * F-06: one worktree per ticket branch. Parallel agents never share a working copy, and the user's
 * checkout in the repo stays untouched. Reuses an existing worktree or branch.
 */
export async function ensureWorktree(repoPath: string, branch: string, base: string, run: Git = git): Promise<string> {
  const dir = worktreePath(repoPath, branch);
  const list = await run(repoPath, ['worktree', 'list', '--porcelain']);
  const known = list
    .split('\n')
    .filter((l) => l.startsWith('worktree '))
    .map((l) => l.slice('worktree '.length).trim());
  if (known.some((p) => p.replace(/\\/g, '/') === dir.replace(/\\/g, '/'))) return dir;
  const exists = await run(repoPath, ['branch', '--list', branch]);
  if (exists.trim()) await run(repoPath, ['worktree', 'add', dir, branch]);
  else await run(repoPath, ['worktree', 'add', '-b', branch, dir, base]);
  return dir;
}
