import { createHash } from 'node:crypto';
import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import {
  DESIGN_MAX_FILE_BYTES,
  DESIGN_MAX_FILES,
  DESIGN_MAX_SYNC_BYTES,
  DESIGN_TEXT_EXT,
  isSafeDesignPath,
  type DesignFile,
} from '@ab/shared';
import type { HashStore } from './repo-docs';

/** HIVE-33: `design/` is read only; the app never writes there. */
export const DESIGN_DIR = 'design';

interface Found extends DesignFile {
  hash: string;
}

async function walk(root: string, rel = ''): Promise<string[]> {
  const entries = await readdir(join(root, rel), { withFileTypes: true }).catch(() => []);
  const out: string[] = [];
  for (const e of entries) {
    const p = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...(await walk(root, p)));
    else if (e.isFile() && isSafeDesignPath(p)) out.push(p);
  }
  return out;
}

/** All allowed files below design/ (symlinks, odd names, oversize files and surplus files are skipped). */
export async function readDesign(repoPath: string): Promise<Found[]> {
  const root = join(repoPath, DESIGN_DIR);
  const found: Found[] = [];
  for (const path of (await walk(root)).sort().slice(0, DESIGN_MAX_FILES)) {
    const full = join(root, path);
    if ((await stat(full)).size > DESIGN_MAX_FILE_BYTES) continue;
    const buf = await readFile(full);
    const ext = path.slice(path.lastIndexOf('.') + 1).toLowerCase();
    const text = (DESIGN_TEXT_EXT as readonly string[]).includes(ext);
    found.push({
      path,
      encoding: text ? 'utf8' : 'base64',
      data: text ? buf.toString('utf8') : buf.toString('base64'),
      hash: createHash('sha256').update(buf).digest('hex'),
    });
  }
  return found;
}

/**
 * Delta sync against what the server has (HIVE-105): only missing or changed files go over the tunnel, in packages below the server limit;
 * every package names all present paths so the server can drop what vanished. Stored hashes are only
 * updated after the server accepted everything.
 */
export async function syncDesign(opts: {
  repoPath: string;
  store: HashStore;
  request: (method: string, params: unknown) => Promise<unknown>;
  force?: boolean;
  /** HIVE-94: base branch; design/ is then read from the `_base` worktree (origin/<base>), not the user's checkout. */
  base?: string;
  baseWorktree?: (repoPath: string, base: string) => Promise<string>;
}): Promise<{ sent: number; skipped: number }> {
  const source = opts.base && opts.baseWorktree ? await opts.baseWorktree(opts.repoPath, opts.base) : opts.repoPath;
  const files = await readDesign(source);
  const key = `${opts.repoPath}#design`;
  // HIVE-105: the server's manifest is the truth (it may have lost or never received files); the local store is
  // only the fallback for servers without `design.manifest`
  let known: Record<string, string>;
  try {
    const m = (await opts.request('design.manifest', { repoPath: opts.repoPath })) as { files?: Record<string, string> } | null;
    if (!m || typeof m.files !== 'object' || m.files === null) throw new Error('kein Manifest');
    known = m.files;
  } catch {
    known = opts.force ? {} : await opts.store.load(key);
  }
  const changed = files.filter((f) => known[f.path] !== f.hash);
  const next = Object.fromEntries(files.map((f) => [f.path, f.hash]));
  // a vanished file is also a change: the server must hear about it
  const removed = Object.keys(known).some((p) => !(p in next));
  if (changed.length === 0 && !removed) return { sent: 0, skipped: files.length };

  const present = files.map((f) => f.path);
  const packages: DesignFile[][] = [[]];
  let size = 0;
  for (const { hash: _h, ...f } of changed) {
    const bytes = Buffer.byteLength(f.data) * (f.encoding === 'base64' ? 0.75 : 1);
    if (size + bytes > DESIGN_MAX_SYNC_BYTES && packages[packages.length - 1]!.length > 0) {
      packages.push([]);
      size = 0;
    }
    packages[packages.length - 1]!.push(f);
    size += bytes;
  }
  for (const pkg of packages) await opts.request('design.sync', { repoPath: opts.repoPath, files: pkg, present });
  await opts.store.save(key, next);
  return { sent: changed.length, skipped: files.length - changed.length };
}
