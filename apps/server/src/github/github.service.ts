import { BadGatewayException, BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import type {
  GithubAccount,
  GithubAccountInput,
  GithubAccountRemoved,
  GithubProjectLink,
  GithubProjectLinkResult,
  GithubRepo,
  GithubRepoPage,
  GithubRepoQuery,
  GithubTokenCheck,
} from '@ab/shared';
import { decrypt, encrypt } from '../common/crypto';
import { CONFIG, type AppConfig } from '../config';
import { DB, type Db } from '../db/db';
import { githubAccounts, projects } from '../db/schema';
import { EventsService } from '../events/events.service';
import { toProject } from '../board/board.service';
import { GithubClient, GithubError } from './github.client';

type Row = typeof githubAccounts.$inferSelect;

const ACTIONS = 'Actions (Lesen/Schreiben)';
const CONTENTS = 'Contents (Lesen)';
const METADATA = 'Metadata (Lesen)';

/** `https://github.com/o/n(.git)` or `git@github.com:o/n.git` to `o/n`; null for anything else. */
export const repoFromUrl = (url: string | null | undefined): string | null => {
  const m = /github\.com[/:]([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/.exec((url ?? '').trim());
  return m ? `${m[1]}/${m[2]}` : null;
};

/** Row without ciphertext: only the last 4 characters of the token ever leave the server. */
export const toGithubAccount = (r: Row): GithubAccount => ({
  id: r.id,
  label: r.label,
  login: r.login,
  tokenTail: r.tokenTail,
  checkStatus: r.checkStatus as GithubAccount['checkStatus'],
  checkedAt: r.checkedAt?.toISOString() ?? null,
  tokenExpiresAt: r.tokenExpiresAt?.toISOString() ?? null,
});

/** HIVE-141: `github-authentication-token-expiration` (e.g. `2027-06-30 12:00:00 UTC`) to a Date; null if absent or invalid. */
export const parseTokenExpiry = (header: string | null): Date | null => {
  if (!header) return null;
  const d = new Date(header.trim());
  return Number.isNaN(d.getTime()) ? null : d;
};

/** HIVE-136: GitHub accounts of the server. The token is stored encrypted and never returned or logged. */
@Injectable()
export class GithubService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CONFIG) private readonly config: AppConfig,
    private readonly client: GithubClient,
    private readonly events: EventsService,
  ) {}

  async list(): Promise<GithubAccount[]> {
    const rows = await this.db.select().from(githubAccounts).orderBy(githubAccounts.createdAt);
    return rows.map(toGithubAccount);
  }

  /** Resolves the login with the token (so a wrong token fails right away), then stores it encrypted. */
  async create(input: GithubAccountInput): Promise<GithubAccount> {
    const user = await this.call(() => this.client.get('/user', input.token));
    const login = (user.body as { login?: unknown } | null)?.login;
    if (user.status !== 200 || typeof login !== 'string') {
      throw new BadGatewayException('GitHub konnte den Token nicht zuordnen. Prüfe, ob er vollständig kopiert wurde');
    }
    const [row] = await this.db
      .insert(githubAccounts)
      .values({
        label: input.label,
        login,
        tokenEnc: encrypt(input.token, this.config.appSecret),
        tokenTail: input.token.slice(-4),
        tokenExpiresAt: parseTokenExpiry(user.headers.get('github-authentication-token-expiration')),
      })
      .returning();
    return toGithubAccount(row!);
  }

  /** Counts affected projects, detaches them (account, repo, base branch to null) and deletes the account. */
  async remove(id: string): Promise<GithubAccountRemoved> {
    await this.row(id);
    const detached = await this.db
      .update(projects)
      .set({ githubAccountId: null, githubRepo: null, githubBaseBranch: null })
      .where(eq(projects.githubAccountId, id))
      .returning();
    await this.db.delete(githubAccounts).where(eq(githubAccounts.id, id));
    for (const p of detached) this.events.emit({ name: 'project.upserted', data: toProject(p) });
    return { detachedProjects: detached.length };
  }

  /** "Token prüfen": login, reachable repositories and missing permissions in one sentence. */
  async check(id: string): Promise<GithubTokenCheck> {
    const row = await this.row(id);
    let token: string;
    try {
      token = decrypt(row.tokenEnc, this.config.appSecret);
    } catch {
      await this.mark(id, 'failed');
      throw new BadGatewayException('Der gespeicherte Token ist nicht lesbar (APP_SECRET geändert?). Konto neu anlegen');
    }
    try {
      const result = await this.probe(token, row.login);
      const { expiresAt, ...rest } = result;
      const account = await this.mark(id, result.ok ? 'ok' : 'failed', result.login, expiresAt);
      return { ...rest, account };
    } catch (e) {
      await this.mark(id, 'failed');
      if (e instanceof GithubError) throw new BadGatewayException(e.message);
      throw new BadGatewayException('Die Prüfung ist fehlgeschlagen. Versuche es später erneut');
    }
  }

  /**
   * HIVE-137: repositories of one account as owner/name with default branch, searchable and paged.
   * Always fetched with that account's own token and never cached, so lists cannot leak across accounts.
   */
  async repos(accountId: string, query: GithubRepoQuery): Promise<GithubRepoPage> {
    const all = await this.fetchRepos(accountId);
    const q = (query.q ?? '').toLowerCase();
    const hits = q ? all.filter((r) => r.fullName.toLowerCase().includes(q)) : all;
    const start = (query.page - 1) * query.perPage;
    return {
      items: hits.slice(start, start + query.perPage),
      page: query.page,
      perPage: query.perPage,
      total: hits.length,
      hasMore: start + query.perPage < hits.length,
    };
  }

  /** Sets or clears (all null) account, repo and base branch of a project; the repo must belong to the account. */
  async setProjectLink(key: string, link: GithubProjectLink): Promise<GithubProjectLinkResult> {
    const [project] = await this.db.select().from(projects).where(eq(projects.key, key.toUpperCase()));
    if (!project) throw new NotFoundException('Projekt nicht gefunden');
    const set = [link.githubAccountId, link.githubRepo, link.githubBaseBranch];
    if (set.every((v) => v === null)) {
      await this.save(project.id, { githubAccountId: null, githubRepo: null, githubBaseBranch: null });
      return { ...link, hint: null, suggestion: null };
    }
    if (set.some((v) => v === null)) {
      throw new BadRequestException('Gib Konto, Repository und Basis-Branch zusammen an oder wähle „Keiner“');
    }
    const repo = (await this.fetchRepos(link.githubAccountId!)).find((r) => r.fullName === link.githubRepo);
    if (!repo) throw new BadRequestException('Dieses Repository gehört nicht zum gewählten GitHub-Konto');
    await this.save(project.id, link);
    const suggestion = repoFromUrl(project.repoUrl);
    const hint =
      suggestion && suggestion.toLowerCase() !== repo.fullName.toLowerCase()
        ? `Die Repo-URL des Projekts verweist auf ${suggestion}, du hast ${repo.fullName} gewählt`
        : null;
    return { ...link, hint, suggestion };
  }

  /** HIVE-245: does `owner/name` exist in the account (case-insensitive), and which default branch it has */
  async repoLookup(accountId: string, fullName: string): Promise<{ exists: boolean; defaultBranch: string | null }> {
    const hit = (await this.fetchRepos(accountId)).find((r) => r.fullName.toLowerCase() === fullName.toLowerCase());
    return { exists: !!hit, defaultBranch: hit?.defaultBranch ?? null };
  }

  /** Suggestion `owner/name` from the project's repo URL (F-01), or null. */
  async suggestion(key: string): Promise<{ suggestion: string | null }> {
    const [project] = await this.db.select().from(projects).where(eq(projects.key, key.toUpperCase()));
    if (!project) throw new NotFoundException('Projekt nicht gefunden');
    return { suggestion: repoFromUrl(project.repoUrl) };
  }

  private async save(projectId: string, link: GithubProjectLink): Promise<void> {
    const [row] = await this.db.update(projects).set(link).where(eq(projects.id, projectId)).returning();
    this.events.emit({ name: 'project.upserted', data: toProject(row!) });
  }

  private async fetchRepos(accountId: string): Promise<GithubRepo[]> {
    const row = await this.row(accountId);
    let token: string;
    try {
      token = decrypt(row.tokenEnc, this.config.appSecret);
    } catch {
      throw new BadGatewayException('Der gespeicherte Token ist nicht lesbar (APP_SECRET geändert?). Konto neu anlegen');
    }
    const out: GithubRepo[] = [];
    for (let page = 1; page <= 10; page++) {
      const res = await this.call(() =>
        this.client.get(`/user/repos?per_page=100&page=${page}&sort=full_name&affiliation=owner,collaborator,organization_member`, token),
      );
      if (res.status !== 200 || !Array.isArray(res.body)) {
        throw new BadGatewayException('GitHub hat die Repositories nicht geliefert. Versuche es später erneut');
      }
      for (const r of res.body as Array<{ full_name?: unknown; default_branch?: unknown }>) {
        if (typeof r.full_name === 'string') {
          out.push({ fullName: r.full_name, defaultBranch: typeof r.default_branch === 'string' ? r.default_branch : 'main' });
        }
      }
      if (!/rel="next"/.test(res.headers.get('link') ?? '')) break;
    }
    return out;
  }

  private async probe(token: string, fallbackLogin: string): Promise<Omit<GithubTokenCheck, 'account'> & { expiresAt: Date | null }> {
    const user = await this.client.get('/user', token);
    const login = (user.body as { login?: unknown } | null)?.login;
    if (user.status !== 200 || typeof login !== 'string') throw new GithubError('GitHub konnte den Token nicht prüfen');
    const repos = await this.client.get('/user/repos?per_page=100&affiliation=owner,collaborator,organization_member', token);
    const list = Array.isArray(repos.body) ? (repos.body as Array<{ full_name?: string }>) : [];
    const more = /rel="next"/.test(repos.headers.get('link') ?? '');
    const missing: string[] = [];
    const scopes = user.headers.get('x-oauth-scopes');
    if (scopes !== null) {
      // classic token: scopes are listed in the header
      const s = scopes.split(',').map((x) => x.trim());
      if (!s.includes('repo') && !s.includes('public_repo')) missing.push(ACTIONS, CONTENTS);
    } else if (list.length === 0) {
      missing.push(METADATA);
    } else {
      // fine-grained token: no scope header, so probe the first repository
      const name = list[0]!.full_name;
      const actions = await this.client.get(`/repos/${name}/actions/workflows?per_page=1`, token);
      if (actions.status === 403) missing.push(ACTIONS);
      const contents = await this.client.get(`/repos/${name}/contents`, token);
      if (contents.status === 403) missing.push(CONTENTS);
    }
    const count = `${more ? 'mindestens ' : ''}${list.length}`;
    const repoText = `${count} ${list.length === 1 && !more ? 'Repository' : 'Repositories'} erreichbar`;
    const ok = missing.length === 0 && list.length > 0;
    const message = missing.length
      ? `Angemeldet als ${login || fallbackLogin}, ${repoText}. Es fehlen Rechte: ${missing.join(', ')}`
      : list.length === 0
        ? `Angemeldet als ${login}, aber der Token erreicht kein Repository. Gib ihm Zugriff auf mindestens ein Repository`
        : `Angemeldet als ${login}, ${repoText}. Alle nötigen Rechte sind vorhanden`;
    const expiresAt = parseTokenExpiry(user.headers.get('github-authentication-token-expiration'));
    return { ok, login, repoCount: list.length, missing, message, expiresAt };
  }

  private async call<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof GithubError) throw new BadGatewayException(e.message);
      throw e;
    }
  }

  private async mark(id: string, status: 'ok' | 'failed', login?: string, expiresAt?: Date | null): Promise<GithubAccount> {
    const [row] = await this.db
      .update(githubAccounts)
      .set({
        checkStatus: status,
        checkedAt: new Date(),
        ...(login ? { login } : {}),
        ...(expiresAt !== undefined ? { tokenExpiresAt: expiresAt } : {}),
      })
      .where(eq(githubAccounts.id, id))
      .returning();
    return toGithubAccount(row!);
  }

  private async row(id: string): Promise<Row> {
    const [row] = await this.db.select().from(githubAccounts).where(eq(githubAccounts.id, id));
    if (!row) throw new NotFoundException('GitHub-Konto nicht gefunden');
    return row;
  }
}
