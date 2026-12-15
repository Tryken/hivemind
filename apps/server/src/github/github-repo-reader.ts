import { Inject, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { DESIGN_MAX_FILE_BYTES, DESIGN_MAX_FILES, isSafeDesignPath, isSafeRef } from '@ab/shared';
import { decrypt } from '../common/crypto';
import { CONFIG, type AppConfig } from '../config';
import { DB, type Db } from '../db/db';
import { githubAccounts, projects } from '../db/schema';
import { GithubClient, GithubError } from './github.client';

/** Reason texts shown in the UI when the server cannot read from GitHub (the app is then the fallback). */
export class RepoReadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RepoReadError';
  }
}

export interface RepoFile {
  /** path relative to the requested folder */
  path: string;
  /** git blob sha, equal sha = unchanged content */
  sha: string;
  size: number;
}

export interface RepoSnapshot {
  commit: string;
  files: RepoFile[];
}

export const DESIGN_FOLDER = 'design/';

/** Entries of a git tree that may be read: regular blobs only (no symlink 120000, no submodule `commit`, no folder). */
export function pickFiles(
  tree: Array<{ path?: unknown; mode?: unknown; type?: unknown; sha?: unknown; size?: unknown }>,
  folder: string,
  accept: (rel: string) => boolean,
  maxBytes: number,
  maxFiles: number,
): RepoFile[] {
  const out: RepoFile[] = [];
  for (const e of tree) {
    if (e.type !== 'blob' || (e.mode !== '100644' && e.mode !== '100755')) continue;
    if (typeof e.path !== 'string' || !e.path.startsWith(folder) || typeof e.sha !== 'string') continue;
    const rel = e.path.slice(folder.length);
    if (!accept(rel)) continue;
    const size = typeof e.size === 'number' ? e.size : 0;
    if (size > maxBytes) continue;
    out.push({ path: rel, sha: e.sha, size });
  }
  return out.sort((a, b) => a.path.localeCompare(b.path)).slice(0, maxFiles);
}

/** HIVE-133: the server reads the repository itself (trees API); ETags make unchanged polls free. */
@Injectable()
export class GithubRepoReader {
  private readonly etags = new Map<string, { etag: string; body: unknown }>();

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CONFIG) private readonly config: AppConfig,
    private readonly client: GithubClient,
  ) {}

  private async link(projectId: string): Promise<{ token: string; repo: string }> {
    const [p] = await this.db.select().from(projects).where(eq(projects.id, projectId));
    if (!p?.githubAccountId || !p.githubRepo) throw new RepoReadError('Kein GitHub-Repository mit dem Projekt verbunden');
    const [acc] = await this.db.select().from(githubAccounts).where(eq(githubAccounts.id, p.githubAccountId));
    if (!acc) throw new RepoReadError('Kein GitHub-Zugang für das Projekt hinterlegt');
    try {
      return { token: decrypt(acc.tokenEnc, this.config.appSecret), repo: p.githubRepo };
    } catch {
      throw new RepoReadError('Der gespeicherte GitHub-Token ist nicht lesbar');
    }
  }

  private async getJson(path: string, token: string): Promise<{ status: number; body: unknown }> {
    const cached = this.etags.get(path);
    const res = await this.client.get(path, token, cached ? { 'If-None-Match': cached.etag } : undefined);
    if (res.status === 304 && cached) return { status: 200, body: cached.body };
    const etag = res.headers.get('etag');
    if (res.status === 200 && etag) this.etags.set(path, { etag, body: res.body });
    return { status: res.status, body: res.body };
  }

  /** Files below `folder` at the head of `ref` (branch name). Throws RepoReadError with a plain sentence. */
  async snapshot(projectId: string, ref: string, folder: string, accept: (rel: string) => boolean, maxBytes = DESIGN_MAX_FILE_BYTES, maxFiles = DESIGN_MAX_FILES): Promise<RepoSnapshot> {
    if (!isSafeRef(ref)) throw new RepoReadError('Ungültiger Branch-Name');
    const { token, repo } = await this.link(projectId);
    try {
      const c = await this.getJson(`/repos/${repo}/commits/${ref.split('/').map(encodeURIComponent).join('/')}`, token);
      if (c.status === 404 || c.status === 422) throw new RepoReadError(`Branch ${ref} gibt es auf GitHub nicht`);
      const commit = (c.body as { sha?: string; commit?: { tree?: { sha?: string } } } | null) ?? {};
      if (c.status !== 200 || !commit.sha || !commit.commit?.tree?.sha) throw new RepoReadError(`GitHub antwortet unerwartet (${c.status})`);
      const t = await this.getJson(`/repos/${repo}/git/trees/${commit.commit.tree.sha}?recursive=1`, token);
      if (t.status !== 200) throw new RepoReadError(`GitHub antwortet unerwartet (${t.status})`);
      const tree = (t.body as { tree?: unknown[]; truncated?: boolean } | null)?.tree;
      if (!Array.isArray(tree)) throw new RepoReadError('GitHub lieferte keinen Dateibaum');
      return { commit: commit.sha, files: pickFiles(tree as never, folder, accept, maxBytes, maxFiles) };
    } catch (e) {
      if (e instanceof GithubError) throw new RepoReadError(e.message);
      throw e;
    }
  }

  /** Content of one blob; size is re-checked after decoding. */
  async blob(projectId: string, sha: string, maxBytes: number): Promise<Buffer> {
    if (!/^[0-9a-f]{40,64}$/.test(sha)) throw new RepoReadError('Ungültiger Blob');
    const { token, repo } = await this.link(projectId);
    try {
      const res = await this.client.get(`/repos/${repo}/git/blobs/${sha}`, token);
      const b = res.body as { content?: string; encoding?: string } | null;
      if (res.status !== 200 || typeof b?.content !== 'string' || b.encoding !== 'base64') {
        throw new RepoReadError(`Datei konnte nicht gelesen werden (GitHub ${res.status})`);
      }
      const buf = Buffer.from(b.content, 'base64');
      if (buf.length > maxBytes) throw new RepoReadError('Datei ist zu groß');
      return buf;
    } catch (e) {
      if (e instanceof GithubError) throw new RepoReadError(e.message);
      throw e;
    }
  }
}

export const designAccept = (rel: string): boolean => isSafeDesignPath(rel);
