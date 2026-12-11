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
 * F-06: one worktree per ticket branch. Parallel agents never share a working copy, and the user's
 * checkout in the repo stays untouched. Reuses an existing worktree or branch.
 */
export async function ensureWorktree(
  repoPath: string,
  branch: string,
  base: string,
  run: Git = git,
  exists: (p: string) => boolean = existsSync,
  warn: (msg: string) => void | Promise<void> = () => undefined,
): Promise<string> {
  const dir = worktreePath(repoPath, branch);
  // Reuse by asking the folder itself: git lists Windows paths in other spellings (C:/…, RUNNER~1)
  if (exists(dir)) {
    const head = await run(dir, ['rev-parse', '--abbrev-ref', 'HEAD']).catch(() => '');
    if (head.trim() === branch) return dir;
    throw new Error(`Ordner ${dir} existiert, ist aber kein Arbeitsordner für ${branch}`);
  }
  const known = await run(repoPath, ['branch', '--list', branch]);
  // Existing ticket branches stay untouched (no reset, no rebase)
  if (known.trim()) {
    await run(repoPath, ['worktree', 'add', dir, branch]);
    return dir;
  }
  // New branches start from the freshly fetched origin/<base>, not the possibly stale local branch
  const fetched = await fetchBase(repoPath, base, run);
  if (fetched) await warn(fetched);
  const remote = `origin/${base}`;
  const hasRemote = await run(repoPath, ['rev-parse', '--verify', '--quiet', `refs/remotes/${remote}`]).then(
    () => true,
    () => false,
  );
  await run(repoPath, ['worktree', 'add', '--no-track', '-b', branch, dir, hasRemote ? remote : base]);
  return dir;
}

/** `git fetch origin <base>`; returns a warning text on failure (callers continue with the local state). */
export async function fetchBase(repoPath: string, base: string, run: Git = git): Promise<string | null> {
  try {
    await run(repoPath, ['fetch', 'origin', base]);
    return null;
  } catch (e) {
    return `git fetch origin ${base} fehlgeschlagen, es wird mit dem lokalen Stand gearbeitet: ${(e as Error).message}`;
  }
}

/**
 * Consultant works in the user's own checkout: fetch, but never pull. Returns notes for the run log
 * (fetch failure, checkout behind origin).
 */
export async function checkRepoFresh(repoPath: string, base: string, run: Git = git): Promise<string[]> {
  const notes: string[] = [];
  const warning = await fetchBase(repoPath, base, run);
  if (warning) notes.push(warning);
  const behind = await run(repoPath, ['rev-list', '--count', `HEAD..origin/${base}`]).catch(() => '0');
  const n = Number.parseInt(behind.trim(), 10);
  if (n > 0) {
    notes.push(
      `Der Checkout liegt ${n} Commit(s) hinter origin/${base}. Es wird nicht automatisch gepullt, Dateien können veraltet sein.`,
    );
  }
  return notes;
}
