import { readdirSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { basename, dirname, join, parse, resolve } from 'node:path';
import type { CleanupResult } from '@ab/shared';
import { cleanupCaches, DEPS_DIR, removeAllModules } from './deps-cache';
import { git, worktreePath, type Git } from './git';

/** HIVE-122: tidy-up at app start: worktrees of merged branches, old dependency caches, leftover .hm-trash. */

export const TRASH_DIR = '.hm-trash';
const RM_RETRY = { recursive: true, force: true, maxRetries: 10, retryDelay: 300 } as const;

export interface HousekeepingDeps {
  git?: Git;
  list?: (dir: string) => string[];
  /** removes node_modules (links only) of a worktree; must be Node, never PowerShell Remove-Item -Recurse */
  detach?: (dir: string) => Promise<void>;
  remove?: (path: string) => Promise<void>;
  cleanCaches?: (root: string) => Promise<string[]>;
  log: (msg: string) => void;
  /** HIVE-129: reports a worktree that was left alone on purpose */
  skip?: (what: string, reason: string) => void;
}

const realList = (dir: string): string[] => {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
};

/**
 * Removes worktree + branch of every ticket branch that is contained in origin/<base>. Worktrees with uncommitted
 * changes, branches that are not merged and tickets that are running (`active`) are never touched.
 */
export async function cleanupMergedWorktrees(
  repoPath: string,
  base: string,
  active: ReadonlySet<string>,
  d: HousekeepingDeps,
): Promise<string[]> {
  const run = d.git ?? git;
  const list = d.list ?? realList;
  const detach = d.detach ?? removeAllModules;
  const root = dirname(worktreePath(repoPath, 'x'));
  const names = list(root).filter((n) => n !== DEPS_DIR && !n.startsWith('_') && !n.startsWith('.'));
  if (!names.length) return [];
  try {
    await run(repoPath, ['fetch', 'origin', base]);
  } catch {
    return []; // offline: we cannot prove anything is merged
  }
  const removed: string[] = [];
  for (const branch of names) {
    if (active.has(branch)) {
      d.skip?.(branch, 'Lauf aktiv');
      continue;
    }
    const dir = worktreePath(repoPath, branch);
    try {
      await run(repoPath, ['merge-base', '--is-ancestor', branch, `origin/${base}`]);
      if ((await run(dir, ['status', '--porcelain'])).trim()) {
        d.skip?.(branch, 'ungespeicherte Änderungen'); // uncommitted work
        continue;
      }
      await detach(dir); // junctions into the cache: git would follow them and empty it
      await run(repoPath, ['worktree', 'remove', '--force', dir]);
      await run(repoPath, ['branch', '-D', branch]);
      removed.push(branch);
    } catch {
      // not merged (or no such branch): leave everything as it is
    }
  }
  // HIVE-220: folders that vanished some other way must not stay registered ("missing but already registered")
  await run(repoPath, ['worktree', 'prune']).catch(() => undefined);
  return removed;
}

/** Empties `<drive>\.hm-trash`. Returns the entries that could not be deleted. */
export async function emptyTrash(driveRoot: string, d: HousekeepingDeps): Promise<string[]> {
  const list = d.list ?? realList;
  const remove = d.remove ?? ((p: string) => rm(p, RM_RETRY));
  const failed: string[] = [];
  for (const n of list(join(driveRoot, TRASH_DIR))) {
    const p = join(driveRoot, TRASH_DIR, n);
    try {
      await remove(p);
    } catch (e) {
      failed.push(p);
      d.log(`.hm-trash: ${p} konnte nicht gelöscht werden (${e instanceof Error ? e.message : String(e)}). Bitte manuell löschen.`);
    }
  }
  return failed;
}

/** App start or button (HIVE-129): never throws; says what was removed, skipped and what failed. */
export async function runHousekeeping(
  repos: Record<string, string>,
  active: ReadonlySet<string>,
  d: HousekeepingDeps,
  trigger: CleanupResult['trigger'] = 'start',
): Promise<CleanupResult> {
  const result: CleanupResult = {
    at: new Date().toISOString(),
    trigger,
    removed: { worktrees: 0, caches: 0, trash: 0 },
    skipped: [],
    errors: [],
  };
  const dd: HousekeepingDeps = {
    ...d,
    skip: (what, reason) => result.skipped.push({ what, reason }),
    log: (m) => {
      d.log(m);
    },
  };
  const roots = new Set<string>();
  for (const [repo, base] of Object.entries(repos)) {
    const wtRoot = dirname(worktreePath(repo, basename(repo)));
    roots.add(parse(resolve(repo)).root);
    try {
      const gone = await cleanupMergedWorktrees(repo, base, active, dd);
      result.removed.worktrees += gone.length;
      if (gone.length) d.log(`${gone.length} Worktrees gemergter Branches aufgeräumt (${basename(repo)})`);
      const caches = await (d.cleanCaches ?? ((r: string) => cleanupCaches(r)))(wtRoot);
      result.removed.caches += caches.length;
      if (caches.length) d.log(`${caches.length} alte Abhängigkeits-Caches entfernt (${basename(repo)})`);
    } catch (e) {
      const msg = `Aufräumen fehlgeschlagen (${basename(repo)}): ${e instanceof Error ? e.message : String(e)}`;
      d.log(msg);
      result.errors.push(msg);
    }
  }
  for (const r of roots) {
    const before = (d.list ?? realList)(join(r, TRASH_DIR)).length;
    try {
      const failed = await emptyTrash(r, d);
      result.removed.trash += before - failed.length;
      for (const f of failed) result.errors.push(`Nicht gelöscht: ${f}`);
    } catch (e) {
      result.errors.push(`${TRASH_DIR}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return result;
}
