import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { removeAllModules } from './deps-cache';
import { cleanupMergedWorktrees, emptyTrash, runHousekeeping } from './housekeeping';

const repo = resolve('/p/repo');
const wtRoot = resolve('/p/.hivemind-worktrees/repo');

function setup(merged: string[], dirty: string[] = []) {
  const calls: string[] = [];
  const git = vi.fn(async (cwd: string, args: string[]) => {
    calls.push(args.join(' '));
    if (args[0] === 'merge-base' && !merged.includes(args[2]!)) throw new Error('not ancestor');
    if (args[0] === 'status') return dirty.some((b) => cwd.endsWith(b)) ? ' M file' : '';
    return '';
  });
  const detach = vi.fn(async () => undefined);
  return { calls, git, detach };
}

describe('cleanupMergedWorktrees', () => {
  it('removes merged, clean worktrees (modules first) and keeps open, dirty and active ones', async () => {
    const s = setup(['HIVE-1', 'HIVE-3', 'HIVE-4'], ['HIVE-3']);
    const removed = await cleanupMergedWorktrees(repo, 'dev', new Set(['HIVE-4']), {
      git: s.git,
      detach: s.detach,
      list: () => ['_deps', '_base', 'HIVE-1', 'HIVE-2', 'HIVE-3', 'HIVE-4'],
      log: () => undefined,
    });
    expect(removed).toEqual(['HIVE-1']);
    expect(s.detach).toHaveBeenCalledTimes(1);
    expect(s.detach).toHaveBeenCalledWith(join(wtRoot, 'HIVE-1'));
    expect(s.calls.filter((c) => c.startsWith('worktree remove'))).toHaveLength(1);
    expect(s.calls).toContain('branch -D HIVE-1');
    expect(s.calls).not.toContain('branch -D HIVE-2');
  });

  it('HIVE-220: unregisters via worktree remove, then prunes vanished folders', async () => {
    const s = setup(['HIVE-1']);
    await cleanupMergedWorktrees(repo, 'dev', new Set(), {
      git: s.git,
      detach: s.detach,
      list: () => ['HIVE-1'],
      log: () => undefined,
    });
    const remove = s.calls.findIndex((c) => c.startsWith('worktree remove --force'));
    expect(remove).toBeGreaterThanOrEqual(0);
    expect(s.calls.at(-1)).toBe('worktree prune');
  });

  it('HIVE-220: a failing prune does not fail the cleanup', async () => {
    const git = vi.fn(async (_cwd: string, args: string[]) => {
      if (args[0] === 'worktree' && args[1] === 'prune') throw new Error('locked');
      return '';
    });
    await expect(
      cleanupMergedWorktrees(repo, 'dev', new Set(), { git, detach: async () => undefined, list: () => ['HIVE-1'], log: () => undefined }),
    ).resolves.toEqual(['HIVE-1']);
  });

  it('touches nothing when the fetch fails', async () => {
    const git = vi.fn(async () => {
      throw new Error('offline');
    });
    const removed = await cleanupMergedWorktrees(repo, 'dev', new Set(), { git, list: () => ['HIVE-1'], log: () => undefined });
    expect(removed).toEqual([]);
    expect(git).toHaveBeenCalledTimes(1);
  });

  it('does nothing without worktrees', async () => {
    const s = setup([]);
    expect(await cleanupMergedWorktrees(repo, 'dev', new Set(), { git: s.git, list: () => [], log: () => undefined })).toEqual([]);
    expect(s.git).not.toHaveBeenCalled();
  });
});

describe('junction safety', () => {
  it('removeAllModules removes the junction but leaves the cache target intact', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'hm-hk-'));
    try {
      const cache = join(tmp, 'cache', 'zod');
      mkdirSync(cache, { recursive: true });
      writeFileSync(join(cache, 'package.json'), '{}');
      const wt = join(tmp, 'wt');
      mkdirSync(join(wt, 'node_modules'), { recursive: true });
      symlinkSync(cache, join(wt, 'node_modules', 'zod'), 'junction');
      await removeAllModules(wt);
      expect(existsSync(join(wt, 'node_modules'))).toBe(false);
      expect(existsSync(join(cache, 'package.json'))).toBe(true);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe('emptyTrash', () => {
  it('deletes every entry', async () => {
    const remove = vi.fn(async () => undefined);
    const log = vi.fn();
    expect(await emptyTrash(resolve('/'), { list: () => ['a', 'b'], remove, log })).toEqual([]);
    expect(remove).toHaveBeenCalledTimes(2);
    expect(log).not.toHaveBeenCalled();
  });

  it('logs a hint for entries that cannot be deleted and goes on', async () => {
    const remove = vi.fn(async (p: string) => {
      if (p.endsWith('a')) throw new Error('EBUSY');
    });
    const log = vi.fn();
    const failed = await emptyTrash(resolve('/'), { list: () => ['a', 'b'], remove, log });
    expect(failed).toEqual([join(resolve('/'), '.hm-trash', 'a')]);
    expect(log).toHaveBeenCalledWith(expect.stringContaining('EBUSY'));
    expect(remove).toHaveBeenCalledTimes(2);
  });
});

describe('runHousekeeping', () => {
  it('runs all three ways and never throws', async () => {
    const s = setup(['HIVE-1']);
    const log = vi.fn();
    const cleanCaches = vi.fn(async () => ['k.1']);
    const remove = vi.fn(async () => undefined);
    const list = (d: string) => (d.endsWith('.hm-trash') ? ['x'] : ['HIVE-1']);
    await runHousekeeping({ [repo]: 'dev' }, new Set(), { git: s.git, detach: s.detach, list, remove, cleanCaches, log });
    expect(cleanCaches).toHaveBeenCalledWith(wtRoot);
    expect(remove).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith(expect.stringContaining('1 Worktrees'));
    expect(log).toHaveBeenCalledWith(expect.stringContaining('1 alte'));
  });

  it('logs and carries on when a repo fails', async () => {
    const log = vi.fn();
    const cleanCaches = vi.fn(async () => {
      throw new Error('boom');
    });
    await runHousekeeping({ [repo]: 'dev' }, new Set(), { git: setup([]).git, list: () => [], cleanCaches, log });
    expect(log).toHaveBeenCalledWith(expect.stringContaining('boom'));
  });
});
