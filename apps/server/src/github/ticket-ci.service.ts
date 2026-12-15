import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, eq, isNull } from 'drizzle-orm';
import type { ProjectCi, TicketCi, TicketCiRun, TicketCiRunInput, TicketCiState } from '@ab/shared';
import { DB, type Db } from '../db/db';
import { projects, tickets } from '../db/schema';
import { GithubCiService, type CiActor, type CiRun } from './github-ci.service';

/** Cache lifetime: short while a run is active (matches the 30 s polling of the UI), long otherwise. */
export const CI_TTL_ACTIVE_MS = 30_000;
export const CI_TTL_IDLE_MS = 300_000;
/** At most this many tickets per project are looked up for the card icons. */
const MAX_CARDS = 20;

interface Entry {
  at: number;
  value: TicketCi;
}

/** Newest run per workflow decides: running > failure > success; no runs = none. */
export function ciState(runs: Array<{ name: string; status: string; conclusion: string | null }>): TicketCiState {
  const latest = new Map<string, { status: string; conclusion: string | null }>();
  for (const r of runs) if (!latest.has(r.name)) latest.set(r.name, r);
  const list = [...latest.values()];
  if (list.length === 0) return 'none';
  if (list.some((r) => r.status !== 'completed')) return 'running';
  if (list.some((r) => ['failure', 'timed_out', 'startup_failure'].includes(r.conclusion ?? ''))) return 'failure';
  return 'success';
}

const toRun = (r: CiRun): TicketCiRun => ({
  name: r.name,
  status: r.status,
  conclusion: r.conclusion,
  at: r.at,
  url: r.url,
  durationSec:
    r.status === 'completed' && r.startedAt && r.at ? Math.max(0, Math.round((Date.parse(r.at) - Date.parse(r.startedAt)) / 1000)) : null,
  failedStep: r.failedStep ?? null,
});

/** HIVE-132: CI of a ticket branch for the board. Cached on the server: no GitHub call per page view. */
@Injectable()
export class TicketCiService {
  private readonly cache = new Map<string, Entry>();
  private readonly inflight = new Map<string, Promise<TicketCi>>();

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly ci: GithubCiService,
  ) {}

  private now(): number {
    return Date.now();
  }

  private async find(ticketKey: string) {
    const i = ticketKey.lastIndexOf('-');
    const number = Number(ticketKey.slice(i + 1));
    if (i < 1 || !Number.isInteger(number)) throw new NotFoundException(`Ticket ${ticketKey} gibt es nicht`);
    const [row] = await this.db
      .select({ projectId: projects.id, linked: projects.githubRepo, account: projects.githubAccountId, branch: tickets.branch })
      .from(tickets)
      .innerJoin(projects, eq(projects.id, tickets.projectId))
      .where(and(eq(projects.key, ticketKey.slice(0, i).toUpperCase()), eq(tickets.number, number)));
    if (!row) throw new NotFoundException(`Ticket ${ticketKey} gibt es nicht`);
    return { projectId: row.projectId, linked: !!row.linked && !!row.account, branch: row.branch };
  }

  async forTicket(ticketKey: string): Promise<TicketCi> {
    const t = await this.find(ticketKey);
    return this.load(t.projectId, t.linked, t.branch);
  }

  async forProject(projectKey: string): Promise<ProjectCi> {
    const [p] = await this.db.select().from(projects).where(eq(projects.key, projectKey.toUpperCase()));
    if (!p) throw new NotFoundException(`Projekt ${projectKey} gibt es nicht`);
    const linked = !!p.githubRepo && !!p.githubAccountId;
    const out: ProjectCi = { linked, tickets: {} };
    if (!linked) return out;
    const rows = await this.db
      .select({ number: tickets.number, branch: tickets.branch })
      .from(tickets)
      .where(and(eq(tickets.projectId, p.id), isNull(tickets.archivedAt), isNull(tickets.doneAt)));
    for (const r of rows.filter((x) => x.branch).slice(0, MAX_CARDS)) {
      const ci = await this.load(p.id, true, r.branch);
      out.tickets[`${p.key}-${r.number}`] = { state: ci.state, checkedAt: ci.checkedAt };
    }
    return out;
  }

  /** Starts a workflow on the ticket branch and drops the cache so the next read shows the new run. */
  async start(ticketKey: string, input: TicketCiRunInput): Promise<{ started: string }> {
    const t = await this.find(ticketKey);
    if (!t.linked) throw new NotFoundException('GitHub ist für dieses Projekt nicht angebunden');
    if (!t.branch) throw new NotFoundException('Das Ticket hat noch keinen Branch');
    const res = await this.ci.run(this.actor(t.projectId), input.workflow, t.branch);
    this.cache.delete(`${t.projectId}:${t.branch}`);
    return { started: res.started };
  }

  private actor(projectId: string): CiActor {
    return { role: 'orchestrator', ticketKey: null, projectId };
  }

  private load(projectId: string, linked: boolean, branch: string | null): Promise<TicketCi> {
    if (!linked) return Promise.resolve({ linked: false, branch, state: 'none', checkedAt: null, runs: [], error: null });
    if (!branch) return Promise.resolve({ linked: true, branch, state: 'none', checkedAt: null, runs: [], error: null });
    const key = `${projectId}:${branch}`;
    const hit = this.cache.get(key);
    if (hit) {
      const ttl = hit.value.state === 'running' ? CI_TTL_ACTIVE_MS : CI_TTL_IDLE_MS;
      if (this.now() - hit.at < ttl) return Promise.resolve(hit.value);
    }
    const pending = this.inflight.get(key);
    if (pending) return pending;
    const p = this.fetch(projectId, branch, hit?.value).finally(() => this.inflight.delete(key));
    this.inflight.set(key, p);
    return p;
  }

  private async fetch(projectId: string, branch: string, last?: TicketCi): Promise<TicketCi> {
    const key = `${projectId}:${branch}`;
    try {
      const res = await this.ci.status(this.actor(projectId), branch);
      const runs = res.runs.map(toRun);
      const value: TicketCi = { linked: true, branch, state: ciState(runs), checkedAt: new Date(this.now()).toISOString(), runs, error: null };
      this.cache.set(key, { at: this.now(), value });
      return value;
    } catch (e) {
      const message = e instanceof Error ? e.message : 'GitHub nicht erreichbar';
      // errors are cached briefly too, so a broken token does not cause a call per page view
      const value: TicketCi = { ...(last ?? { linked: true, branch, state: 'none', checkedAt: null, runs: [] }), linked: true, branch, error: message };
      this.cache.set(key, { at: this.now() - CI_TTL_IDLE_MS + CI_TTL_ACTIVE_MS, value: { ...value, state: value.state === 'running' ? 'none' : value.state } });
      return value;
    }
  }
}
