import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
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
 * HIVE-28: after the reviewer merged, drop worktree and branch. Only when the branch is really contained in
 * origin/<base>; otherwise (rejected, aborted) everything stays. Returns whether it cleaned up.
 */
export async function cleanupMergedWorktree(
  repoPath: string,
  branch: string,
  base: string,
  run: Git = git,
): Promise<boolean> {
  try {
    await run(repoPath, ['fetch', 'origin', base]);
    await run(repoPath, ['merge-base', '--is-ancestor', branch, `origin/${base}`]);
    await run(repoPath, ['worktree', 'remove', '--force', worktreePath(repoPath, branch)]);
    await run(repoPath, ['branch', '-D', branch]);
    return true;
  } catch {
    return false;
  }
}

/**
 * F-06: one worktree per ticket branch. Parallel agents never share a working copy, and the user's
 * checkout in the repo stays untouched. Reuses an existing worktree or branch.
 */
export async function ensureWorktree(
  repoPath: string,
  branch: string,
  base: string,
  run: Git = git,
  exists: (p: string) => boolean = existsSync,
): Promise<string> {
  const dir = worktreePath(repoPath, branch);
  // Reuse by asking the folder itself: git lists Windows paths in other spellings (C:/…, RUNNER~1)
  if (exists(dir)) {
    const head = await run(dir, ['rev-parse', '--abbrev-ref', 'HEAD']).catch(() => '');
    if (head.trim() === branch) return dir;
    throw new Error(`Ordner ${dir} existiert, ist aber kein Arbeitsordner für ${branch}`);
  }
  const known = await run(repoPath, ['branch', '--list', branch]);
  if (known.trim()) await run(repoPath, ['worktree', 'add', dir, branch]);
  else await run(repoPath, ['worktree', 'add', '-b', branch, dir, base]);
  return dir;
}
