import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import type { Checkpoint } from '@ab/shared';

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
): Promise<string> {
  const dir = worktreePath(repoPath, branch);
  // Reuse by asking the folder itself: git lists Windows paths in other spellings (C:/…, RUNNER~1)
  if (exists(dir)) {
    const head = await run(dir, ['rev-parse', '--abbrev-ref', 'HEAD']).catch(() => '');
    if (head.trim() === branch) return dir;
    throw new Error(`Ordner ${dir} existiert, ist aber kein Arbeitsordner für ${branch}`);
  }
  const known = await run(repoPath, ['branch', '--list', branch]);
  if (known.trim()) {
    await run(repoPath, ['worktree', 'add', dir, branch]);
    return dir;
  }
  // HIVE-23: a run on another machine may have pushed this branch; take it over from the remote
  await run(repoPath, ['fetch', 'origin', branch]).catch(() => undefined);
  const remote = await run(repoPath, ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${branch}`]).catch(
    () => '',
  );
  if (remote.trim()) await run(repoPath, ['worktree', 'add', '-b', branch, dir, `origin/${branch}`]);
  else await run(repoPath, ['worktree', 'add', '-b', branch, dir, base]);
  return dir;
}

const BRANCH_SCHEMA = /^[A-Za-z][A-Za-z0-9]*-\d+(-[a-z0-9-]+)?$/;
const SECRET_FILE = /(^|\/)(\.env(\..*)?|[^/]*\.(pem|key|p12|pfx)|id_(rsa|ed25519))$/i;

/**
 * HIVE-23: the app (not the agent) saves unfinished work: WIP commit + push of the ticket branch.
 * Never throws; problems come back in `error`. The base branch is never pushed.
 */
export async function checkpoint(
  worktree: string,
  key: string,
  branch: string,
  baseBranch: string,
  lastStep?: string,
  run: Git = git,
): Promise<Checkpoint> {
  const result: Checkpoint = { files: [], pushed: false, ...(lastStep ? { lastStep } : {}) };
  if (branch === baseBranch || !BRANCH_SCHEMA.test(branch) || !branch.startsWith(`${key}`)) {
    result.error = `Branch ${branch} ist kein Ticket-Branch, es wurde nichts gesichert`;
    return result;
  }
  try {
    const status = await run(worktree, ['status', '--porcelain', '-uall']);
    const changed = status
      .split('\n')
      .filter((l) => l.length > 3)
      .map((l) => l.slice(3).replace(/^"|"$/g, ''));
    const skipped = changed.filter((f) => SECRET_FILE.test(f));
    const files = changed.filter((f) => !SECRET_FILE.test(f));
    if (skipped.length) result.skipped = skipped.slice(0, 20);
    result.files = files.slice(0, 50);
    if (files.length) {
      await run(worktree, ['add', '-A', '--', '.', ...skipped.map((f) => `:(exclude)${f}`)]);
      await run(worktree, ['commit', '--no-verify', '-m', `${key}: WIP`]);
      result.commit = (await run(worktree, ['rev-parse', '--short', 'HEAD'])).trim();
    }
  } catch (e) {
    result.error = `Commit fehlgeschlagen: ${e instanceof Error ? e.message : String(e)}`.slice(0, 500);
  }
  try {
    await run(worktree, ['push', '--no-verify', 'origin', branch]);
    result.pushed = true;
  } catch (e) {
    const msg = `Push fehlgeschlagen: ${e instanceof Error ? e.message : String(e)}`.slice(0, 500);
    result.error = result.error ? `${result.error}; ${msg}`.slice(0, 500) : msg;
  }
  return result;
}
