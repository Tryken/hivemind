import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ensureBaseWorktree, ensureWorktree, lockRetry, queuedGit, withFreshLockRetry, type Git } from './git';

const LOCK = "fatal: Unable to create '/r/.git/worktrees/_base/index.lock': File exists.";
const orig = { delays: lockRetry.delaysMs, sleep: lockRetry.sleep };

beforeEach(() => {
  lockRetry.delaysMs = [1, 1, 1];
});
afterEach(() => {
  lockRetry.delaysMs = orig.delays;
  lockRetry.sleep = orig.sleep;
});

const tick = () => new Promise((r) => setTimeout(r, 5));

describe('per-repo git queue', () => {
  it('runs two parallel setups of the same repo one after another', async () => {
    const log: string[] = [];
    let active = 0;
    let overlap = false;
    const fake: Git = async (_cwd, args) => {
      active++;
      if (active > 1) overlap = true;
      log.push(args.join(' '));
      await tick();
      active--;
      return args[0] === 'branch' ? '' : 'ok';
    };
    const exists = () => false;
    const [a, b] = await Promise.all([
      ensureBaseWorktree('/r', 'main', fake, exists),
      ensureWorktree('/r', 'T-1', 'main', fake, exists),
    ]);
    expect(a).toContain('_base');
    expect(b).toContain('T-1');
    expect(overlap).toBe(false);
    expect(log.length).toBeGreaterThan(4);
  });

  it('retries a fresh foreign lock instead of failing', async () => {
    let n = 0;
    const fake: Git = async () => {
      if (n++ < 2) throw new Error(LOCK);
      return 'ok';
    };
    await expect(queuedGit(fake)('/r', ['status'])).resolves.toBe('ok');
    expect(n).toBe(3);
  });

  it('gives up after the last retry', async () => {
    let n = 0;
    const fake: Git = async () => {
      n++;
      throw new Error(LOCK);
    };
    await expect(queuedGit(fake)('/r', ['status'])).rejects.toThrow('index.lock');
    expect(n).toBe(4);
  });

  it('does not retry other errors', async () => {
    let n = 0;
    await expect(
      withFreshLockRetry(async () => {
        n++;
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(n).toBe(1);
  });

  it('does not block different repos', async () => {
    let release!: () => void;
    const hang = new Promise<void>((r) => (release = r));
    const fake: Git = async (cwd) => {
      if (cwd === '/a') await hang;
      return cwd;
    };
    const q = queuedGit(fake);
    const first = q('/a', ['x']);
    await expect(q('/b', ['x'])).resolves.toBe('/b');
    release();
    await expect(first).resolves.toBe('/a');
  });

  it('keeps the queue alive after a failed job', async () => {
    const q = queuedGit(async (_c, args) => {
      if (args[0] === 'bad') throw new Error('nope');
      return 'ok';
    });
    const bad = q('/r', ['bad']);
    const good = q('/r', ['good']);
    await expect(bad).rejects.toThrow('nope');
    await expect(good).resolves.toBe('ok');
  });

  it('skips queued jobs of an aborted run', async () => {
    const ac = new AbortController();
    const calls: string[] = [];
    const q = queuedGit(async (_c, args) => {
      calls.push(args[0]!);
      await tick();
      return 'ok';
    });
    const first = q('/r', ['one']);
    const second = q('/r', ['two'], ac.signal);
    ac.abort();
    await first;
    await expect(second).rejects.toThrow('abgebrochen');
    expect(calls).toEqual(['one']);
  });

  it('aborts while waiting for a lock retry', async () => {
    lockRetry.sleep = orig.sleep;
    lockRetry.delaysMs = [10_000];
    const ac = new AbortController();
    const q = queuedGit(async () => {
      throw new Error(LOCK);
    });
    const p = q('/r', ['x'], ac.signal);
    await tick();
    ac.abort();
    await expect(p).rejects.toThrow('abgebrochen');
    await expect(lockRetry.sleep(1, ac.signal)).rejects.toThrow('abgebrochen');
  });

  it('sleeps for real when not aborted', async () => {
    await expect(lockRetry.sleep(1, new AbortController().signal)).resolves.toBeUndefined();
  });
});
