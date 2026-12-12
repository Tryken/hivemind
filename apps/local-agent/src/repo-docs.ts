import { createHash } from 'node:crypto';
import { fetchBase, type Git } from './git';

/** HIVE-58: markdown folders of the repo that feed the doc graph. */
export const DOC_ROOTS = ['docs', 'documentation'] as const;
const MAX_FILE_BYTES = 400_000;
const MAX_FILES = 300;

/** SHA-256 per file, kept per repo folder on this machine. Losing it only means everything is sent again. */
export interface HashStore {
  load: (repoPath: string) => Promise<Record<string, string>>;
  save: (repoPath: string, hashes: Record<string, string>) => Promise<void>;
}

export interface RepoDocFile {
  path: string;
  content: string;
}

export const sha256 = (s: string): string => createHash('sha256').update(s).digest('hex');

/** Reads docs/**.md and documentation/**.md from the freshly fetched base branch (not from a working copy). */
export async function readRepoDocs(repoPath: string, base: string, run: Git): Promise<RepoDocFile[]> {
  await fetchBase(repoPath, base, run);
  const hasRemote = await run(repoPath, ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${base}`]).then(
    () => true,
    () => false,
  );
  const ref = hasRemote ? `origin/${base}` : base;
  const listing = await run(repoPath, ['ls-tree', '-r', '--name-only', ref, '--', ...DOC_ROOTS]);
  const paths = listing
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => /\.md$/i.test(l))
    .slice(0, MAX_FILES);
  const files: RepoDocFile[] = [];
  for (const path of paths) {
    const content = await run(repoPath, ['show', `${ref}:${path}`]);
    if (Buffer.byteLength(content) <= MAX_FILE_BYTES) files.push({ path, content });
  }
  return files;
}

/**
 * Only files whose hash differs from the stored one are returned. `commit` stores the new state;
 * call it after the server accepted the files. `force` ignores the stored state (rebuild).
 */
export async function changedDocs(
  repoPath: string,
  files: RepoDocFile[],
  store: HashStore,
  force = false,
): Promise<{ changed: RepoDocFile[]; skipped: number; commit: () => Promise<void> }> {
  const known = force ? {} : await store.load(repoPath);
  const next: Record<string, string> = {};
  const changed: RepoDocFile[] = [];
  for (const f of files) {
    const h = sha256(f.content);
    next[f.path] = h;
    if (known[f.path] !== h) changed.push(f);
  }
  return {
    changed,
    skipped: files.length - changed.length,
    // files that vanished from the repo drop out of the stored state
    commit: () => store.save(repoPath, next),
  };
}

/** After a reviewer merge: read the docs, send only changed files with `docs.index`, then store the hashes. */
export async function syncRepoDocs(opts: {
  repoPath: string;
  base: string;
  runId: string;
  run: Git;
  store: HashStore;
  request: (method: string, params: unknown) => Promise<unknown>;
}): Promise<{ sent: number; skipped: number }> {
  const files = await readRepoDocs(opts.repoPath, opts.base, opts.run);
  const { changed, skipped, commit } = await changedDocs(opts.repoPath, files, opts.store);
  for (let i = 0; i < changed.length; i += 50) {
    await opts.request('docs.index', { runId: opts.runId, files: changed.slice(i, i + 50) });
  }
  await commit();
  return { sent: changed.length, skipped };
}

/** Server command `docs.collect` (rebuild): all files, regardless of the stored hashes. */
export async function collectRepoDocs(opts: {
  repoPath: string;
  base: string;
  run: Git;
  store: HashStore;
  force: boolean;
}): Promise<{ files: RepoDocFile[]; skipped: number }> {
  const files = await readRepoDocs(opts.repoPath, opts.base, opts.run);
  const { changed, skipped, commit } = await changedDocs(opts.repoPath, files, opts.store, opts.force);
  await commit();
  return { files: changed, skipped };
}
