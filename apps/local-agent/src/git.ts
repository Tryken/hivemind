import { execFile } from 'node:child_process';
import { existsSync, readdirSync, statSync, unlinkSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { mkdir, rename } from 'node:fs/promises';
import { basename, dirname, join, parse, resolve } from 'node:path';
import type { Checkpoint } from '@ab/shared';
import { removeAllModules } from './deps-cache';
import { osKill } from './reaper';

/** Runs git without a shell; resolves stdout, rejects with git's message. */
export type Git = (cwd: string, args: string[], signal?: AbortSignal) => Promise<string>;

/** HIVE-270: upper bound for one git call (clone/fetch of a large repo included). */
export const GIT_TIMEOUT_MS = 10 * 60_000;

/** HIVE-270: environment of every git call: never wait for a credential prompt */
export const gitEnv = (base: NodeJS.ProcessEnv): NodeJS.ProcessEnv => ({
  ...base,
  GIT_TERMINAL_PROMPT: '0',
  GCM_INTERACTIVE: 'never',
});

/** HIVE-270: fetch, merge and push of the reviewer's merge step each get two minutes */
export const MERGE_STEP_TIMEOUT_MS = 2 * 60_000;

/** Wraps a Git runner: a call longer than `ms` is aborted (the adapter kills the process) and rejects with a clear text. */
export const timedGit =
  (run: Git, ms: number): Git =>
  async (cwd, args, signal) => {
    const ctl = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        ctl.abort(); // the adapter kills the process tree
        reject(new Error(`git ${args[0]} nach ${Math.round(ms / 1000)}s abgebrochen (Zeitlimit)`));
      }, ms);
    });
    const onAbort = () => ctl.abort();
    if (signal?.aborted) ctl.abort();
    signal?.addEventListener('abort', onAbort, { once: true });
    const work = run(cwd, args, ctl.signal);
    work.catch(() => undefined); // a late rejection after the timeout is already handled
    try {
      return await Promise.race([work, limit]);
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  };

/* v8 ignore start -- thin OS adapter */
export const git: Git = (cwd, args, signal) =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('Lauf abgebrochen'));
    // HIVE-270: never wait for a credential prompt, and never hang forever (a hung git held a run for hours)
    const options = {
      cwd,
      windowsHide: true,
      maxBuffer: 10 * 1024 * 1024,
      timeout: GIT_TIMEOUT_MS,
      env: gitEnv(process.env),
    };
    const child = execFile('git', args, options, (err, stdout, stderr) => {
      signal?.removeEventListener('abort', onAbort);
      if (signal?.aborted) reject(new Error('Lauf abgebrochen'));
      else if (err) {
        const lines = (stderr || err.message).trim().split('\n');
        // keep the line naming a lock file (it is not among the last three), so the caller can clear it
        const lock = lines.find((l) => /Unable to create '.*\.lock'/.test(l));
        reject(new Error([...(lock ? [lock] : []), ...lines.slice(-3)].join(' ')));
      }
      else resolve(stdout);
    });
    // HIVE-54: whole tree on Windows (git may have started ssh or credential helpers)
    const onAbort = () => void (child.pid && osKill()(child.pid));
    signal?.addEventListener('abort', onAbort, { once: true });
  });
/* v8 ignore stop */

/** File access for {@link clearStaleLocks} (injectable for tests). */
export interface LockFs {
  list: (dir: string) => string[];
  mtime: (file: string) => number | null;
  remove: (file: string) => void;
}
/* v8 ignore start -- thin OS adapter */
const realLockFs: LockFs = {
  list: (dir) => {
    try {
      return readdirSync(dir);
    } catch {
      return [];
    }
  },
  mtime: (file) => {
    try {
      return statSync(file).mtimeMs;
    } catch {
      return null;
    }
  },
  remove: (file) => unlinkSync(file),
};
/* v8 ignore stop */

/**
 * Runs `step`; when git refuses because of a lock file (`Unable to create '<path>.lock': File exists`) that is older
 * than {@link STALE_LOCK_MS}, removes it, notes that and tries once more.
 */
export async function withStaleLockRetry<T>(
  step: () => Promise<T>,
  note: (msg: string) => void | Promise<void>,
  now: () => number = Date.now,
  fs: LockFs = realLockFs,
): Promise<T> {
  try {
    return await step();
  } catch (e) {
    const lock = /Unable to create '([^']+\.lock)'/.exec((e as Error).message)?.[1];
    const m = lock ? fs.mtime(lock) : null;
    if (!lock || m === null || now() - m < STALE_LOCK_MS) throw e;
    fs.remove(lock);
    await note(`Verwaiste Git-Sperre entfernt: ${lock}`);
    return step();
  }
}

/** A lock older than this was left by a crashed git process (index operations take seconds). */
export const STALE_LOCK_MS = 2 * 60_000;

/**
 * Removes `index.lock` files that a crashed or killed git process left in the repo and its worktrees
 * (`.git/index.lock`, `.git/worktrees/<name>/index.lock`). Fresh locks of a running git stay. Returns the removed files.
 */
export function clearStaleLocks(repoPath: string, now = Date.now(), fs: LockFs = realLockFs): string[] {
  const gitDir = join(repoPath, '.git');
  const names = ['index.lock', 'HEAD.lock', 'config.lock', 'packed-refs.lock', 'shallow.lock'];
  const dirs = [gitDir, ...fs.list(join(gitDir, 'worktrees')).map((w) => join(gitDir, 'worktrees', w))];
  const candidates = dirs.flatMap((d) => names.map((n) => join(d, n)));
  const removed: string[] = [];
  for (const f of candidates) {
    const m = fs.mtime(f);
    if (m === null || now - m < STALE_LOCK_MS) continue;
    try {
      fs.remove(f);
      removed.push(f);
    } catch {
      // still held by a running process: leave it
    }
  }
  return removed;
}

/** HIVE-114: waits before retrying a git call that hit a fresh lock of a parallel git process (tests may shorten). */
export const lockRetry = {
  delaysMs: [300, 1000, 2000],
  sleep: (ms: number, signal?: AbortSignal): Promise<void> =>
    new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(new Error('Lauf abgebrochen'));
      const t = setTimeout(done, ms);
      function done() {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      }
      function onAbort() {
        clearTimeout(t);
        reject(new Error('Lauf abgebrochen'));
      }
      signal?.addEventListener('abort', onAbort, { once: true });
    }),
};

const LOCK_EXISTS = /Unable to create '[^']+\.lock': File exists/;

/** Retries `step` a few times while git reports an existing lock file (held by a parallel git process). */
export async function withFreshLockRetry<T>(step: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await step();
    } catch (e) {
      const delay = lockRetry.delaysMs[i];
      if (delay === undefined || !LOCK_EXISTS.test((e as Error).message)) throw e;
      await lockRetry.sleep(delay, signal);
    }
  }
}

const repoQueues = new Map<string, Promise<unknown>>();

/** HIVE-114: runs `fn` after all earlier jobs of the same repo path; other repos are independent. */
export function withRepoGitLock<T>(repoPath: string, fn: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  const prev = repoQueues.get(repoPath) ?? Promise.resolve();
  const job = prev.then(() => {
    if (signal?.aborted) throw new Error('Lauf abgebrochen');
    return fn();
  });
  const tail = job.catch(() => undefined);
  repoQueues.set(repoPath, tail);
  void tail.then(() => {
    if (repoQueues.get(repoPath) === tail) repoQueues.delete(repoPath);
  });
  return job;
}

/** Every single git call runs in its repo's queue and retries on fresh locks (calls never nest, so no deadlock). */
export const queuedGit =
  (run: Git, key?: string): Git =>
  (cwd, args, signal) =>
    withRepoGitLock(key ?? cwd, () => withFreshLockRetry(() => run(cwd, args, signal), signal), signal);

/** Binds the signal to every git call of one setup step and queues them per repo. */
const bound = (run: Git, repoPath: string, signal?: AbortSignal): Git => {
  const q = queuedGit(run, repoPath);
  return signal ? (cwd, args) => q(cwd, args, signal) : q;
};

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
  detach: (dir: string) => Promise<void> = removeAllModules,
): Promise<boolean> {
  try {
    await run(repoPath, ['fetch', 'origin', base]);
    await run(repoPath, ['merge-base', '--is-ancestor', branch, `origin/${base}`]);
    const dir = worktreePath(repoPath, branch);
    // node_modules are junctions into the dependency cache; git would follow them and empty the cache
    await detach(dir);
    await run(repoPath, ['worktree', 'remove', '--force', dir]);
    await run(repoPath, ['branch', '-D', branch]);
    return true;
  } catch {
    return false;
  }
}

/* v8 ignore start -- thin OS adapter */
/**
 * HIVE-157: moves a broken worktree folder to `<drive>\.hm-trash\<uuid>` (same drive, instant). Junctions into the
 * deps cache are removed first (links only), so the cache never travels along. The folder is kept so unpushed
 * files can be rescued; no recursive delete runs here.
 */
async function moveToTrash(dir: string): Promise<string> {
  await removeAllModules(dir);
  const trash = join(parse(resolve(dir)).root, '.hm-trash', `${basename(dir)}-${randomUUID()}`);
  await mkdir(dirname(trash), { recursive: true });
  await rename(dir, trash);
  return trash;
}
/* v8 ignore stop */

/**
 * F-06: one worktree per ticket branch. Parallel agents never share a working copy, and the user's
 * checkout in the repo stays untouched. Reuses an existing worktree or branch.
 */
/**
 * Generated files (screenshot references, e2e reports) are marked `merge=ours` in .gitattributes. Git only
 * knows that driver when the repository config defines it, so the app sets it before every run. Merging dev into
 * a ticket branch then keeps the branch's files instead of stopping with conflicts the agent must ask about;
 * the screenshot workflow renders them again anyway.
 */
export async function ensureMergeDrivers(repoPath: string, run: Git = git): Promise<void> {
  await run(repoPath, ['config', 'merge.ours.name', 'keep the current branch (generated files)']).catch(() => undefined);
  await run(repoPath, ['config', 'merge.ours.driver', 'true']).catch(() => undefined);
}

export type MergeBaseResult =
  | { status: 'up-to-date' }
  | { status: 'merged'; pushed: true }
  | { status: 'conflict'; files: string[] };

/**
 * HIVE-254: before a reviewer run the app (not the agent) brings the ticket branch to origin/<base>.
 * First it takes origin/<branch> (the remote ticket branch is often ahead: CI screenshot commits), else the
 * push is rejected as non-fast-forward and every reviewer run fails in seconds.
 * Generated files resolve through `merge=ours`; real conflicts abort the merge (clean worktree) and are
 * reported with their file list. Fetch, merge and push errors throw: the run must not start silently.
 */
export async function mergeBaseIntoBranch(
  dir: string,
  branch: string,
  base: string,
  rawRun: Git = git,
  signal?: AbortSignal,
  note: (text: string) => void = () => undefined,
  timeoutMs: number = MERGE_STEP_TIMEOUT_MS,
): Promise<MergeBaseResult> {
  const timed = timedGit(rawRun, timeoutMs);
  /** every call is logged before it starts and after it ended */
  const run: Git = async (cwd, args, sig) => {
    const step = `git ${args.slice(0, 3).join(' ')}`;
    if (['fetch', 'merge', 'push'].includes(args[0]!)) note(`${step} startet`);
    const out = await timed(cwd, args, sig);
    if (['fetch', 'merge', 'push'].includes(args[0]!)) note(`${step} fertig`);
    return out;
  };
  /** Merges one ref; real conflicts abort the merge and return their files, other errors throw. */
  const mergeRef = async (ref: string): Promise<string[] | null> => {
    try {
      await run(dir, ['merge', '--no-edit', ref], signal);
      return null;
    } catch (e) {
      const files = (await run(dir, ['diff', '--name-only', '--diff-filter=U'], signal).catch(() => ''))
        .split('\n')
        .map((f) => f.trim())
        .filter(Boolean);
      await run(dir, ['merge', '--abort'], signal).catch(() => undefined);
      if (!files.length) throw new Error(`Merge von ${ref} fehlgeschlagen: ${(e as Error).message}`);
      return files;
    }
  };
  /** The remote ticket branch can be ahead (CI screenshot commits, a push from another run): take it first. */
  const syncRemoteBranch = async (): Promise<string[] | null> => {
    const fetched = await run(dir, ['fetch', 'origin', branch], signal).then(
      () => true,
      () => false, // branch not pushed yet
    );
    return fetched ? mergeRef(`origin/${branch}`) : null;
  };
  await run(dir, ['fetch', 'origin', base], signal);
  const behind = await syncRemoteBranch();
  if (behind) return { status: 'conflict', files: behind };
  const before = (await run(dir, ['rev-parse', 'HEAD'], signal)).trim();
  const conflict = await mergeRef(`origin/${base}`);
  if (conflict) return { status: 'conflict', files: conflict };
  if ((await run(dir, ['rev-parse', 'HEAD'], signal)).trim() === before) return { status: 'up-to-date' };
  try {
    await run(dir, ['push', 'origin', `HEAD:${branch}`], signal);
  } catch {
    // someone pushed in between (non-fast-forward): take their commits and push once more
    const again = await syncRemoteBranch();
    if (again) return { status: 'conflict', files: again };
    await run(dir, ['push', 'origin', `HEAD:${branch}`], signal);
  }
  return { status: 'merged', pushed: true };
}

export async function ensureWorktree(
  repoPath: string,
  branch: string,
  base: string,
  runGit: Git = git,
  exists: (p: string) => boolean = existsSync,
  warn: (msg: string) => void | Promise<void> = () => undefined,
  signal?: AbortSignal,
  sideline: (dir: string) => Promise<string> = moveToTrash,
): Promise<string> {
  const run = bound(runGit, repoPath, signal);
  const dir = worktreePath(repoPath, branch);
  for (const f of clearStaleLocks(repoPath)) await warn(`Verwaiste Git-Sperre entfernt: ${f}`);
  await ensureMergeDrivers(repoPath, run);
  // Reuse by asking the folder itself: git lists Windows paths in other spellings (C:/…, RUNNER~1)
  if (exists(dir)) {
    const head = await run(dir, ['rev-parse', '--abbrev-ref', 'HEAD']).catch(() => '');
    if (head.trim() === branch) return dir;
    if (head.trim()) throw new Error(`Ordner ${dir} existiert, ist aber kein Arbeitsordner für ${branch}`);
    // HIVE-157: not a working folder (anymore): set it aside instead of failing every run
    const trash = await sideline(dir);
    await warn(
      `Arbeitsordner war defekt und wurde neu angelegt. Der alte Ordner liegt (falls nicht gepushte Änderungen darin waren) unter ${trash}`,
    );
  }
  // the folder is gone (cleanup, sidelined above, deleted by hand) but git may still have it registered:
  // "is a missing but already registered worktree" would fail every run
  await run(repoPath, ['worktree', 'prune']).catch(() => undefined);
  // HIVE-220: if git still refuses (e.g. locked entry survives the prune), prune once more and add with -f
  const add = async (args: string[]): Promise<void> => {
    try {
      await run(repoPath, ['worktree', 'add', ...args]);
    } catch (e) {
      if (!/missing but already registered worktree/.test((e as Error).message)) throw e;
      await run(repoPath, ['worktree', 'prune']).catch(() => undefined);
      await run(repoPath, ['worktree', 'add', '-f', ...args]);
    }
  };
  const known = await run(repoPath, ['branch', '--list', branch]);
  // Existing ticket branches stay untouched (no reset, no rebase)
  if (known.trim()) {
    await add([dir, branch]);
    return dir;
  }
  // HIVE-23: a run on another machine may have pushed this branch; take it over from the remote
  await run(repoPath, ['fetch', 'origin', branch]).catch(() => undefined);
  const pushed = await run(repoPath, ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${branch}`]).catch(
    () => '',
  );
  if (pushed.trim()) {
    await add(['-b', branch, dir, `origin/${branch}`]);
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
  await add(['--no-track', '-b', branch, dir, hasRemote ? remote : base]);
  return dir;
}

/**
 * `git fetch origin <base>`; returns a warning text on failure (callers continue with the local state).
 * Does not queue itself (callers pass an already queued `run`), so it never nests locks.
 */
export async function fetchBase(repoPath: string, base: string, run: Git = queuedGit(git, repoPath)): Promise<string | null> {
  try {
    await run(repoPath, ['fetch', 'origin', base]);
    return null;
  } catch (e) {
    return `git fetch origin ${base} fehlgeschlagen, es wird mit dem lokalen Stand gearbeitet: ${(e as Error).message}`;
  }
}

/** HIVE-43: the consultant's read-only checkout of origin/<base>, next to the ticket worktrees. */
export const baseWorktreePath = (repoPath: string): string => worktreePath(repoPath, '_base');

/**
 * HIVE-43: the consultant never reads the user's own (maybe stale) checkout. It gets a detached worktree
 * that is set to the freshly fetched origin/<base> before every run. The user's checkout is never touched.
 * Fetch failures are noted and the last state is used.
 */
export async function ensureBaseWorktree(
  repoPath: string,
  base: string,
  runGit: Git = git,
  exists: (p: string) => boolean = existsSync,
  note: (msg: string) => void | Promise<void> = () => undefined,
  signal?: AbortSignal,
): Promise<string> {
  const run = bound(runGit, repoPath, signal);
  const dir = baseWorktreePath(repoPath);
  for (const f of clearStaleLocks(repoPath)) await note(`Verwaiste Git-Sperre entfernt: ${f}`);
  await ensureMergeDrivers(repoPath, run);
  const fetched = await fetchBase(repoPath, base, run);
  if (fetched) await note(fetched);
  const hasRemote = await run(repoPath, ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${base}`]).then(
    () => true,
    () => false,
  );
  const target = hasRemote ? `origin/${base}` : base;
  await withStaleLockRetry(
    () => (exists(dir) ? run(dir, ['checkout', '--detach', '--force', target]) : run(repoPath, ['worktree', 'add', '--detach', dir, target])),
    note,
  );
  return dir;
}

/** HIVE-159: HEAD SHA of a worktree (loop brake); undefined when git cannot say. */
export async function headSha(worktree: string, run: Git = git): Promise<string | undefined> {
  try {
    const sha = (await run(worktree, ['rev-parse', 'HEAD'])).trim();
    return /^[0-9a-f]{7,64}$/i.test(sha) ? sha : undefined;
  } catch {
    return undefined;
  }
}

const BRANCH_SCHEMA =/^[A-Za-z][A-Za-z0-9]*-\d+(-[a-z0-9-]+)?$/;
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
