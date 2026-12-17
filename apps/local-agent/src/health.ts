import { lstat, readdir, statfs } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, parse } from 'node:path';
import type { CleanupResult, MachineHealth, PrerequisiteResult } from '@ab/shared';
import { DEPS_DIR, READY, BROKEN } from './deps-cache';
import { worktreePath } from './git';
import { TRASH_DIR } from './housekeeping';

/** HIVE-129: measures what the app keeps on disk. Read-only; never deletes and never follows links. */

/**
 * Size of a folder tree. Symlinks and junctions are not followed (a worktree's node_modules point into the shared
 * cache, following them would count it again and, worse, walk outside the tree). Unreadable entries count as 0.
 */
export async function dirSize(path: string): Promise<number> {
  let st;
  try {
    st = await lstat(path);
  } catch {
    return 0;
  }
  if (st.isSymbolicLink()) return 0;
  if (!st.isDirectory()) return st.size;
  let names: string[];
  try {
    names = await readdir(path);
  } catch {
    return 0;
  }
  let total = 0;
  for (const n of names) total += await dirSize(join(path, n));
  return total;
}

const list = async (dir: string): Promise<string[]> => readdir(dir).catch(() => []);
const exists = (p: string) =>
  lstat(p).then(
    () => true,
    () => false,
  );

const CHECK_IDS: Record<string, MachineHealth['checks'][number]['id']> = {
  git: 'git',
  node: 'node',
  pnpm: 'pnpm',
  gh: 'gh',
  codegraph: 'codegraph',
  'claude-login': 'claude',
};

export function toChecks(results: PrerequisiteResult[]): MachineHealth['checks'] {
  const out: MachineHealth['checks'] = [];
  for (const r of results) {
    const id = CHECK_IDS[r.id];
    if (!id) continue;
    const status = r.status === 'ok' ? 'ok' : r.status === 'missing' ? 'bad' : 'unknown';
    const text =
      r.status === 'ok'
        ? (r.version ?? 'in Ordnung')
        : r.id === 'claude-login' && r.status === 'missing'
          ? 'Nicht angemeldet'
          : r.status === 'missing'
            ? 'Nicht gefunden'
            : 'Nicht prüfbar';
    out.push({ id, label: r.label, status, text });
  }
  return out;
}

export interface MeasureDeps {
  freeSpace?: (path: string) => Promise<{ freeBytes: number; totalBytes: number }>;
  now?: () => Date;
}

const realFree = async (path: string) => {
  const s = await statfs(path);
  return { freeBytes: Number(s.bavail) * Number(s.bsize), totalBytes: Number(s.blocks) * Number(s.bsize) };
};

/** Sums worktrees, dependency caches and .hm-trash over all known repos (each root once). */
export async function measureHealth(
  repos: string[],
  lastCleanup: CleanupResult | null,
  checks: PrerequisiteResult[],
  d: MeasureDeps = {},
): Promise<MachineHealth> {
  const roots = [...new Set(repos.map((r) => dirname(worktreePath(r, 'x'))))];
  const drives = new Set<string>();
  let wtCount = 0;
  let wtBytes = 0;
  let gens = 0;
  let cacheBytes = 0;
  let newestComplete: boolean | null = null;
  let newestMtime = -1;
  for (const root of roots) {
    drives.add(parse(root).root);
    for (const n of await list(root)) {
      if (n === DEPS_DIR || n.startsWith('_') || n.startsWith('.')) continue;
      wtCount++;
      wtBytes += await dirSize(join(root, n));
    }
    const base = join(root, DEPS_DIR);
    for (const k of await list(base)) {
      gens++;
      cacheBytes += await dirSize(join(base, k));
      if (await exists(join(base, k, BROKEN))) continue;
      const m = await lstat(join(base, k)).then((s) => s.mtimeMs, () => 0);
      if (m > newestMtime) {
        newestMtime = m;
        newestComplete = await exists(join(base, k, READY));
      }
    }
  }
  let trashFolders = 0;
  let trashBytes = 0;
  for (const drive of drives) {
    for (const n of await list(join(drive, TRASH_DIR))) {
      trashFolders++;
      trashBytes += await dirSize(join(drive, TRASH_DIR, n));
    }
  }
  const probe = roots[0] ?? homedir();
  const disk = await (d.freeSpace ?? realFree)(probe).catch(() => ({ freeBytes: 0, totalBytes: 0 }));
  return {
    measuredAt: (d.now?.() ?? new Date()).toISOString(),
    worktrees: { count: wtCount, bytes: wtBytes },
    caches: { generations: gens, bytes: cacheBytes, newestComplete },
    trash: { folders: trashFolders, bytes: trashBytes },
    disk: { drive: parse(probe).root.replace(/[\\/]+$/, '') || '/', ...disk },
    lastCleanup,
    checks: toChecks(checks),
  };
}

/** HIVE-129: tidy-up gate. Refuses (`busy`, nothing touched) while an agent runs or another tidy-up is in progress. */
export function createCleanupGate<T>(
  activeTickets: () => Iterable<string>,
  run: () => Promise<T>,
): () => Promise<{ result: 'busy'; activeTickets: string[] } | { result: 'done'; value: T }> {
  let running = false;
  return async () => {
    const active = [...activeTickets()];
    if (active.length > 0 || running) return { result: 'busy', activeTickets: active };
    running = true;
    try {
      return { result: 'done', value: await run() };
    } finally {
      running = false;
    }
  };
}
