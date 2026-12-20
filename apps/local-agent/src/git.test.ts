import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  checkpoint,
  cleanupMergedWorktree,
  ensureBaseWorktree,
  ensureWorktree,
  fetchBase,
  git,
  gitEnv,
  mergeBaseIntoBranch,
  worktreePath,
  type Git,
} from './git';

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

  it('takes node_modules out before git removes the worktree (junctions into the dependency cache)', async () => {
    const order: string[] = [];
    const run = async (_cwd: string, args: string[]) => (order.push(args[0]!), '');
    const detach = async (dir: string) => void order.push(`detach ${dir}`);
    expect(await cleanupMergedWorktree('/r/hm', 'HM-1-x', 'dev', run, detach)).toBe(true);
    expect(order).toEqual(['fetch', 'merge-base', `detach ${worktreePath('/r/hm', 'HM-1-x')}`, 'worktree', 'branch']);
  });

  it('keeps the worktree when node_modules cannot be detached', async () => {
    const order: string[] = [];
    const run = async (_cwd: string, args: string[]) => (order.push(args[0]!), '');
    const detach = async () => {
      throw new Error('EBUSY');
    };
    expect(await cleanupMergedWorktree('/r/hm', 'HM-1-x', 'dev', run, detach)).toBe(false);
    expect(order).toEqual(['fetch', 'merge-base']);
  });
});

// Real git processes: give them headroom when the whole suite runs in parallel.
describe('git worktrees', { timeout: 30_000 }, () => {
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

    // broken folder: set aside (sideline is injected, nothing is moved for real), then created fresh
    const broken = worktreePath(repo, 'HM-3-blocked');
    mkdirSync(broken, { recursive: true });
    const moved: string[] = [];
    const warns: string[] = [];
    const dir3 = await ensureWorktree(
      repo,
      'HM-3-blocked',
      'dev',
      git,
      (p) => (p === broken ? !moved.length : false),
      (m) => void warns.push(m),
      undefined,
      async (d) => {
        moved.push(d);
        rmSync(d, { recursive: true });
        return 'trash/x';
      },
    );
    expect(moved).toEqual([broken]);
    expect(warns.join()).toMatch(/Arbeitsordner war defekt und wurde neu angelegt.*trash\/x/);
    expect((await git(dir3, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim()).toBe('HM-3-blocked');
  });

  it('leaves a healthy worktree alone and refuses a folder on another branch', async () => {
    const calls: string[][] = [];
    const sideline = vi.fn(async (_d: string) => 't');
    const fake = (head: string): Git => async (_cwd, args) => {
      calls.push(args);
      if (args[0] === 'rev-parse') return head;
      return '';
    };
    await ensureWorktree('/r', 'HM-1-a', 'dev', fake('HM-1-a\n'), () => true, undefined, undefined, sideline);
    await expect(
      ensureWorktree('/r', 'HM-1-a', 'dev', fake('other\n'), () => true, undefined, undefined, sideline),
    ).rejects.toThrow(/kein Arbeitsordner/);
    expect(sideline).not.toHaveBeenCalled();
    expect(calls.some((a) => a[0] === 'worktree')).toBe(false);
  });

  it('sidelines a folder where git fails and prunes before re-adding', async () => {
    const calls: string[][] = [];
    const sideline = vi.fn(async (_d: string) => 't');
    let present = true;
    const fake: Git = async (_cwd, args) => {
      calls.push(args);
      if (args[0] === 'rev-parse' && args[1] === '--abbrev-ref') throw new Error('not a git repository');
      if (args[0] === 'branch') return '  HM-1-a\n';
      return '';
    };
    await ensureWorktree(
      '/r',
      'HM-1-a',
      'dev',
      fake,
      () => present,
      undefined,
      undefined,
      async (d) => {
        present = false;
        return sideline(d);
      },
    );
    expect(sideline).toHaveBeenCalledOnce();
    const i = calls.findIndex((a) => a[1] === 'prune');
    const j = calls.findIndex((a) => a[0] === 'worktree' && a[1] === 'add');
    expect(i).toBeGreaterThan(-1);
    expect(j).toBeGreaterThan(i);
  });

  it('HIVE-220: folder gone but still registered: prunes and retries add with -f', async () => {
    const calls: string[][] = [];
    let failed = false;
    const fake: Git = async (_cwd, args) => {
      calls.push(args);
      if (args[0] === 'branch') return '  HM-1-a\n';
      if (args[0] === 'worktree' && args[1] === 'add' && !args.includes('-f') && !failed) {
        failed = true;
        throw new Error("fatal: 'x' is a missing but already registered worktree; use 'add -f' to override");
      }
      return '';
    };
    await ensureWorktree('/r', 'HM-1-a', 'dev', fake, () => false);
    const adds = calls.filter((a) => a[0] === 'worktree' && a[1] === 'add');
    expect(adds).toHaveLength(2);
    expect(adds[1]).toContain('-f');
    expect(calls.filter((a) => a[1] === 'prune')).toHaveLength(2);
  });

  it('HIVE-220: other add errors are not retried', async () => {
    const fake: Git = async (_cwd, args) => {
      if (args[0] === 'branch') return '  HM-1-a\n';
      if (args[1] === 'add') throw new Error('fatal: something else');
      return '';
    };
    await expect(ensureWorktree('/r', 'HM-1-a', 'dev', fake, () => false)).rejects.toThrow(/something else/);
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

  it('re-creates a worktree whose folder was deleted but is still registered in git', async () => {
    const { repo } = await setup();
    const dir = await ensureWorktree(repo, 'HM-7-gone', 'dev');
    rmSync(dir, { recursive: true, force: true });
    expect(await ensureWorktree(repo, 'HM-7-gone', 'dev')).toBe(dir);
    expect((await git(dir, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim()).toBe('HM-7-gone');
  });

  it('merges dev into a ticket branch without conflicts in generated screenshots (merge=ours driver)', async () => {
    const { origin, repo } = await setup();
    const id = ['-c', 'user.email=a@b', '-c', 'user.name=a'];
    const put = async (cwd: string, content: string, msg: string) => {
      mkdirSync(join(cwd, 'shots'), { recursive: true });
      writeFileSync(join(cwd, 'shots', 'a.png'), content);
      writeFileSync(join(cwd, '.gitattributes'), 'shots/** merge=ours\n');
      await git(cwd, ['add', '-A']);
      await git(cwd, [...id, 'commit', '-q', '-m', msg]);
    };
    await put(origin, 'base', 'shots');
    const dir = await ensureWorktree(repo, 'HM-8-shots', 'dev');
    await put(dir, 'ticket', 'ticket shots');
    await put(origin, 'dev', 'dev shots');
    await git(dir, ['fetch', '-q', 'origin', 'dev']);
    await git(dir, [...id, 'merge', '--no-edit', 'origin/dev']);
    expect(readFileSync(join(dir, 'shots', 'a.png'), 'utf8')).toBe('ticket');
  });

  describe('mergeBaseIntoBranch (HIVE-254)', () => {
    const id = ['-c', 'user.email=a@b', '-c', 'user.name=a'];
    const run: Git = (cwd, args, signal) => git(cwd, [...id, ...args], signal);
    const put = async (cwd: string, file: string, content: string, msg: string) => {
      mkdirSync(join(cwd, 'shots'), { recursive: true });
      writeFileSync(join(cwd, file), content);
      writeFileSync(join(cwd, '.gitattributes'), 'shots/** merge=ours\n');
      await git(cwd, ['add', '-A']);
      await git(cwd, [...id, 'commit', '-q', '-m', msg]);
    };

    it('merges origin/dev cleanly and pushes; up-to-date does nothing', async () => {
      const { origin, repo } = await setup();
      const dir = await ensureWorktree(repo, 'HM-9-clean', 'dev');
      expect(await mergeBaseIntoBranch(dir, 'HM-9-clean', 'dev', run)).toEqual({ status: 'up-to-date' });
      await put(dir, 'ticket.txt', 't', 'ticket');
      await put(origin, 'dev.txt', 'd', 'dev');
      expect(await mergeBaseIntoBranch(dir, 'HM-9-clean', 'dev', run)).toEqual({ status: 'merged', pushed: true });
      expect(readFileSync(join(dir, 'dev.txt'), 'utf8')).toBe('d');
      expect((await git(origin, ['rev-parse', 'HM-9-clean'])).trim()).toBe((await git(dir, ['rev-parse', 'HEAD'])).trim());
    });

    it('resolves a conflict in a generated screenshot by itself (merge=ours)', async () => {
      const { origin, repo } = await setup();
      await put(origin, 'shots/a.png', 'base', 'shots');
      const dir = await ensureWorktree(repo, 'HM-9-shot', 'dev');
      await put(dir, 'shots/a.png', 'ticket', 'ticket shots');
      await put(origin, 'shots/a.png', 'dev', 'dev shots');
      expect((await mergeBaseIntoBranch(dir, 'HM-9-shot', 'dev', run)).status).toBe('merged');
      expect(readFileSync(join(dir, 'shots', 'a.png'), 'utf8')).toBe('ticket');
    });

    it('aborts on a code conflict, lists the files and leaves a clean worktree', async () => {
      const { origin, repo } = await setup();
      await put(origin, 'src.ts', 'base', 'base');
      const dir = await ensureWorktree(repo, 'HM-9-code', 'dev');
      await put(dir, 'src.ts', 'ticket', 'ticket');
      await put(origin, 'src.ts', 'dev', 'dev');
      const before = (await git(dir, ['rev-parse', 'HEAD'])).trim();
      expect(await mergeBaseIntoBranch(dir, 'HM-9-code', 'dev', run)).toEqual({ status: 'conflict', files: ['src.ts'] });
      expect((await git(dir, ['rev-parse', 'HEAD'])).trim()).toBe(before);
      expect((await git(dir, ['status', '--porcelain'])).trim()).toBe('');
      await expect(git(dir, ['rev-parse', '-q', '--verify', 'MERGE_HEAD'])).rejects.toThrow();
    });

    it('takes the remote ticket branch first when it is ahead (CI screenshot commit), then pushes', async () => {
      const { origin, repo } = await setup();
      const dir = await ensureWorktree(repo, 'HM-9-ahead', 'dev');
      await put(dir, 'ticket.txt', 't', 'ticket');
      await git(dir, ['push', '-q', 'origin', 'HEAD:HM-9-ahead']);
      // CI commits screenshots on the remote ticket branch; the local worktree does not know them
      await git(origin, ['checkout', '-q', 'HM-9-ahead']);
      await put(origin, 'shots/ci.png', 'ci', 'ci shots');
      await git(origin, ['checkout', '-q', 'dev']);
      await put(origin, 'dev.txt', 'd', 'dev');
      expect(await mergeBaseIntoBranch(dir, 'HM-9-ahead', 'dev', run)).toEqual({ status: 'merged', pushed: true });
      expect(readFileSync(join(dir, 'shots', 'ci.png'), 'utf8')).toBe('ci');
      expect(readFileSync(join(dir, 'dev.txt'), 'utf8')).toBe('d');
      expect((await git(origin, ['rev-parse', 'HM-9-ahead'])).trim()).toBe((await git(dir, ['rev-parse', 'HEAD'])).trim());
    });

    it('retries the push once after a non-fast-forward rejection', async () => {
      const calls: string[] = [];
      let pushes = 0;
      let head = 0;
      const fake: Git = async (_c, args) => {
        calls.push(args.join(' '));
        if (args[0] === 'push' && ++pushes === 1) throw new Error('rejected (non-fast-forward)');
        if (args[0] === 'merge' && args[2] === 'origin/dev') head = 1;
        return args[0] === 'rev-parse' ? `sha${head}\n` : '';
      };
      expect(await mergeBaseIntoBranch('/d', 'b', 'dev', fake)).toEqual({ status: 'merged', pushed: true });
      expect(pushes).toBe(2);
      expect(calls.filter((c) => c === 'merge --no-edit origin/b')).toHaveLength(2);
    });

    it('reports a conflict with the remote ticket branch after a rejected push', async () => {
      let pushes = 0;
      let head = 0;
      let bMerges = 0;
      const fake: Git = async (_c, args) => {
        if (args[0] === 'push' && ++pushes === 1) throw new Error('rejected');
        if (args[0] === 'merge' && args[2] === 'origin/dev') head = 1;
        if (args[0] === 'merge' && args[2] === 'origin/b' && ++bMerges === 2) throw new Error('conflict');
        if (args[0] === 'diff') return 'x.ts\n';
        return args[0] === 'rev-parse' ? `sha${head}\n` : '';
      };
      expect(await mergeBaseIntoBranch('/d', 'b', 'dev', fake)).toEqual({ status: 'conflict', files: ['x.ts'] });
    });

    it('lists conflicts with the remote ticket branch before merging the base', async () => {
      const fake: Git = async (_c, args) => {
        if (args[0] === 'merge' && args[2] === 'origin/b') throw new Error('conflict');
        if (args[0] === 'diff') return 'y.ts\n';
        return args[0] === 'rev-parse' ? 'abc\n' : '';
      };
      expect(await mergeBaseIntoBranch('/d', 'b', 'dev', fake)).toEqual({ status: 'conflict', files: ['y.ts'] });
    });

    it('skips the remote ticket branch when it was never pushed', async () => {
      const fake: Git = async (_c, args) => {
        if (args[0] === 'fetch' && args[2] === 'b') throw new Error("couldn't find remote ref");
        if (args[0] === 'merge' && args[2] === 'origin/b') throw new Error('must not merge');
        return args[0] === 'rev-parse' ? 'abc\n' : '';
      };
      expect(await mergeBaseIntoBranch('/d', 'b', 'dev', fake)).toEqual({ status: 'up-to-date' });
    });

    it('throws when the fetch fails', async () => {
      const { origin, repo } = await setup();
      const dir = await ensureWorktree(repo, 'HM-9-off', 'dev');
      await git(dir, ['remote', 'set-url', 'origin', join(origin, 'missing')]);
      await expect(mergeBaseIntoBranch(dir, 'HM-9-off', 'dev', run)).rejects.toThrow();
    });

    it('aborts a hanging git call after the time limit (HIVE-270)', async () => {
      vi.useFakeTimers();
      try {
        let signal: AbortSignal | undefined;
        const hanging: Git = (_c, args, s) => {
          signal = s;
          return args[0] === 'fetch' ? new Promise<string>(() => undefined) : Promise.resolve('');
        };
        const result = expect(mergeBaseIntoBranch('/d', 'b', 'dev', hanging, undefined, undefined, 2 * 60_000)).rejects.toThrow(
          /git fetch nach 120s abgebrochen/,
        );
        await vi.advanceTimersByTimeAsync(2 * 60_000);
        await result;
        expect(signal?.aborted).toBe(true);
      } finally {
        vi.useRealTimers();
      }
    });

    it('logs fetch, merge and push before and after (HIVE-270)', async () => {
      let head = 0;
      const fake: Git = async (_c, args) => {
        if (args[0] === 'merge' && args[2] === 'origin/dev') head = 1;
        return args[0] === 'rev-parse' ? `sha${head}\n` : '';
      };
      const notes: string[] = [];
      await mergeBaseIntoBranch('/d', 'b', 'dev', fake, undefined, (t) => notes.push(t));
      expect(notes).toContain('git fetch origin dev startet');
      expect(notes).toContain('git fetch origin dev fertig');
      expect(notes).toContain('git merge --no-edit origin/dev startet');
      expect(notes).toContain('git push origin HEAD:b fertig');
    });

    it('git never asks for credentials (HIVE-270)', async () => {
      expect(gitEnv({ PATH: 'x' })).toMatchObject({ PATH: 'x', GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' });
    });

    it('throws when the merge fails without conflict files', async () => {
      const fake: Git = async (_c, args) => {
        if (args[0] === 'merge' && args[1] === '--no-edit') throw new Error('boom');
        return args[0] === 'rev-parse' ? 'abc\n' : '';
      };
      await expect(mergeBaseIntoBranch('/d', 'b', 'dev', fake)).rejects.toThrow(/fehlgeschlagen: boom/);
    });
  });

  it('warns on fetch failure and continues with the local base', async () => {
    const { origin, repo } = await setup();
    await git(repo, ['remote', 'set-url', 'origin', join(origin, 'missing')]);
    const warnings: string[] = [];
    const dir = await ensureWorktree(repo, 'HM-7-off', 'dev', git, undefined, (m) => void warnings.push(m));
    expect(warnings[0]).toMatch(/fetch origin dev fehlgeschlagen/);
    expect((await git(dir, ['rev-parse', 'HEAD'])).trim()).toBe((await git(repo, ['rev-parse', 'dev'])).trim());
  });

  it('gives the consultant a read-only checkout of the newest origin/base, never touching the user checkout', async () => {
    const { origin, repo, c } = await setup();
    const userHead = (await git(repo, ['rev-parse', 'HEAD'])).trim();
    const dir = await ensureBaseWorktree(repo, 'dev');
    expect((await git(dir, ['rev-parse', 'HEAD'])).trim()).toBe((await git(origin, ['rev-parse', 'dev'])).trim());
    // next run: origin moved on, the same folder follows
    await git(origin, [...c, 'three']);
    expect(await ensureBaseWorktree(repo, 'dev')).toBe(dir);
    expect((await git(dir, ['rev-parse', 'HEAD'])).trim()).toBe((await git(origin, ['rev-parse', 'dev'])).trim());
    expect((await git(repo, ['rev-parse', 'HEAD'])).trim()).toBe(userHead);
    // offline: note, keep the last state
    await git(repo, ['remote', 'set-url', 'origin', join(origin, 'missing')]);
    const notes: string[] = [];
    await ensureBaseWorktree(repo, 'dev', git, undefined, (m) => void notes.push(m));
    expect(notes[0]).toMatch(/fehlgeschlagen/);
  });

  it('falls back to the local base without an origin ref', async () => {
    const calls: string[][] = [];
    const run = async (_cwd: string, args: string[]) => {
      calls.push(args);
      if (args[0] === 'rev-parse') throw new Error('no ref');
      return '';
    };
    await ensureBaseWorktree('/r/hm', 'dev', run, () => false);
    expect(calls.at(-1)).toEqual(['worktree', 'add', '--detach', expect.stringContaining('_base'), 'dev']);
    expect(await fetchBase('/r/hm', 'dev', run)).toBeNull();
  });

  it('HIVE-55: passes the abort signal to every git call of the setup, and stops on an aborted signal', async () => {
    const c = new AbortController();
    const signals: unknown[] = [];
    const run = async (_cwd: string, args: string[], signal?: AbortSignal) => {
      signals.push(signal);
      if (args[0] === 'rev-parse') throw new Error('no ref');
      return '';
    };
    await ensureBaseWorktree('/r/hm', 'dev', run, () => false, undefined, c.signal);
    expect(signals.length).toBeGreaterThan(1);
    expect(signals.every((s) => s === c.signal)).toBe(true);
    c.abort();
    await expect(git(tmpdir(), ['--version'], c.signal)).rejects.toThrow(/abgebrochen/);
  });

  it('reports git errors readably', async () => {
    await expect(git(tmpdir(), ['rev-parse', '--verify', 'does-not-exist-xyz'])).rejects.toThrow();
  });
});

describe('clearStaleLocks', () => {
  it('removes only old index.lock files of the repo and its worktrees', async () => {
    const { clearStaleLocks, STALE_LOCK_MS } = await import('./git');
    const { join } = await import('node:path');
    const repo = join('/r', 'repo');
    const now = 1_000_000_000;
    const ages: Record<string, number> = {
      [join(repo, '.git', 'index.lock')]: now - STALE_LOCK_MS - 1,
      [join(repo, '.git', 'worktrees', '_base', 'index.lock')]: now - STALE_LOCK_MS - 5,
      [join(repo, '.git', 'worktrees', 'HIVE-1', 'index.lock')]: now - 1000,
      [join(repo, '.git', 'worktrees', 'HIVE-2', 'index.lock')]: now - STALE_LOCK_MS - 9,
    };
    const removed: string[] = [];
    const fs = {
      list: (d: string) => (d === join(repo, '.git', 'worktrees') ? ['_base', 'HIVE-1', 'HIVE-2', 'HIVE-3'] : []),
      mtime: (f: string) => ages[f] ?? null,
      remove: (f: string) => {
        if (f.includes('HIVE-2')) throw new Error('EBUSY');
        removed.push(f);
      },
    };
    expect(clearStaleLocks(repo, now, fs)).toEqual([join(repo, '.git', 'index.lock'), join(repo, '.git', 'worktrees', '_base', 'index.lock')]);
    expect(removed).toHaveLength(2);
  });

  it('retries once after removing a stale lock that git names, never a fresh one', async () => {
    const { withStaleLockRetry, STALE_LOCK_MS } = await import('./git');
    const now = 1_000_000_000;
    const lock = 'E:/r/.git/worktrees/_base/HEAD.lock';
    const err = new Error(`fatal: Unable to create '${lock}': File exists. Another git process seems to be running`);
    const note = vi.fn();
    const removed: string[] = [];
    const fs = (age: number | null) => ({ list: () => [], mtime: () => (age === null ? null : now - age), remove: (f: string) => void removed.push(f) });
    let calls = 0;
    const step = async () => {
      if (calls++ === 0) throw err;
      return 'ok';
    };
    expect(await withStaleLockRetry(step, note, () => now, fs(STALE_LOCK_MS + 1))).toBe('ok');
    expect(removed).toEqual([lock]);
    expect(note).toHaveBeenCalledWith(expect.stringContaining('HEAD.lock'));
    calls = 0;
    await expect(withStaleLockRetry(step, note, () => now, fs(1000))).rejects.toThrow('File exists');
    calls = 0;
    await expect(withStaleLockRetry(step, note, () => now, fs(null))).rejects.toThrow('File exists');
    await expect(withStaleLockRetry(async () => Promise.reject(new Error('anders')), note)).rejects.toThrow('anders');
  });
});
