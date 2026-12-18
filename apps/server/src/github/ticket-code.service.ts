import { createHash } from 'node:crypto';
import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import type { TicketCode, TicketCodeFile } from '@ab/shared';
import { DB, type Db } from '../db/db';
import { projects, tickets } from '../db/schema';
import { GithubCiService } from './github-ci.service';

export const CODE_TTL_MS = 60_000;
/** GitHub's compare API lists at most this many files. */
export const COMPARE_FILE_LIMIT = 300;
const DEFAULT_BASE = 'dev';

interface Entry {
  at: number;
  value: TicketCode;
}

const STATUS: Record<string, TicketCodeFile['status']> = { added: 'new', removed: 'deleted' };

const empty = (over: Partial<TicketCode>): TicketCode => ({
  linked: false,
  branch: null,
  base: DEFAULT_BASE,
  links: null,
  state: 'ok',
  error: null,
  ahead: null,
  lastCommitAt: null,
  lastCommitMessage: null,
  additions: 0,
  deletions: 0,
  files: [],
  truncated: false,
  ...over,
});

/** Commit summary for the connector (`get_ticket`); null unless the compare was read. */
export const codeSummary = (c: TicketCode) =>
  c.state === 'ok' && c.ahead != null ? { ahead: c.ahead, lastCommitAt: c.lastCommitAt, lastCommitMessage: c.lastCommitMessage } : null;

/** GitHub links of a branch; the file anchor of the compare view is the SHA-256 of the path. */
export function codeLinks(repo: string, base: string, branch: string) {
  const b = branch.split('/').map(encodeURIComponent).join('/');
  const root = `https://github.com/${repo}`;
  return { branch: `${root}/tree/${b}`, compare: `${root}/compare/${base}...${b}`, commits: `${root}/commits/${b}` };
}

export const fileAnchor = (filename: string) => `diff-${createHash('sha256').update(filename).digest('hex')}`;

/** HIVE-195: branch, commits and changed files of a ticket against the base branch. Cached shortly (rate limit). */
@Injectable()
export class TicketCodeService {
  private readonly cache = new Map<string, Entry>();

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly github: GithubCiService,
  ) {}

  private now(): number {
    return Date.now();
  }

  async forTicket(ticketKey: string): Promise<TicketCode> {
    const i = ticketKey.lastIndexOf('-');
    const number = Number(ticketKey.slice(i + 1));
    if (i < 1 || !Number.isInteger(number)) throw new NotFoundException(`Ticket ${ticketKey} gibt es nicht`);
    const [row] = await this.db
      .select({ projectId: projects.id, repo: projects.githubRepo, account: projects.githubAccountId, base: projects.githubBaseBranch, branch: tickets.branch })
      .from(tickets)
      .innerJoin(projects, eq(projects.id, tickets.projectId))
      .where(and(eq(projects.key, ticketKey.slice(0, i).toUpperCase()), eq(tickets.number, number)));
    if (!row) throw new NotFoundException(`Ticket ${ticketKey} gibt es nicht`);
    const base = row.base || DEFAULT_BASE;
    if (!row.repo || !row.account) return empty({ branch: row.branch, base });
    if (!row.branch) return empty({ linked: true, base });
    const key = `${row.projectId}:${row.branch}`;
    const hit = this.cache.get(key);
    if (hit && this.now() - hit.at < CODE_TTL_MS) return hit.value;
    const value = await this.load(row.projectId, row.repo, base, row.branch);
    this.cache.set(key, { at: this.now(), value });
    return value;
  }

  private async load(projectId: string, repo: string, base: string, branch: string): Promise<TicketCode> {
    const links = codeLinks(repo, base, branch);
    const head = empty({ linked: true, branch, base, links });
    try {
      const path = `/compare/${encodeURIComponent(base)}...${branch.split('/').map(encodeURIComponent).join('/')}?per_page=100`;
      const body = (await this.github.read(projectId, path)) as {
        ahead_by?: number;
        commits?: Array<{ commit?: { message?: string; committer?: { date?: string }; author?: { date?: string } } }>;
        files?: Array<{ filename?: string; status?: string; additions?: number; deletions?: number }>;
      } | null;
      const files: TicketCodeFile[] = (body?.files ?? []).map((f) => {
        const filename = String(f.filename ?? '');
        return {
          filename,
          status: STATUS[f.status ?? ''] ?? 'changed',
          additions: f.additions ?? 0,
          deletions: f.deletions ?? 0,
          url: `${links.compare}#${fileAnchor(filename)}`,
        };
      });
      const last = body?.commits?.[body.commits.length - 1]?.commit;
      return {
        ...head,
        ahead: body?.ahead_by ?? body?.commits?.length ?? 0,
        lastCommitAt: last?.committer?.date ?? last?.author?.date ?? null,
        lastCommitMessage: last?.message?.split('\n')[0] ?? null,
        additions: files.reduce((n, f) => n + f.additions, 0),
        deletions: files.reduce((n, f) => n + f.deletions, 0),
        files,
        truncated: files.length >= COMPARE_FILE_LIMIT,
      };
    } catch (e) {
      const message = e instanceof Error ? e.message : 'GitHub nicht erreichbar';
      return { ...head, state: /GitHub 404/.test(message) ? 'gone' : 'error', error: message };
    }
  }
}
