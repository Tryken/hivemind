import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import {
  DEFAULT_AGENT_CONFIG,
  mergeAgentConfig,
  type AgentRun,
  type ReportProgressInput,
  type RunFinished,
  type RunLive,
  type RunnableRole,
  type RunRole,
  type RunStatus,
} from '@ab/shared';
import { DB, type Db } from '../db/db';
import { agentRuns, projects, runLog, tickets } from '../db/schema';
import { EventsService } from '../events/events.service';
import { NotificationsService } from '../notifications/notifications.service';
import { BoardService } from '../board/board.service';

export type RunRow = typeof agentRuns.$inferSelect;
const iso = (d: Date | null) => (d ? d.toISOString() : null);

export const toRun = (r: RunRow): AgentRun => ({
  id: r.id,
  ticketId: r.ticketId,
  projectId: r.projectId,
  role: r.role as RunRole,
  model: r.model,
  status: r.status,
  inputTokens: r.inputTokens,
  outputTokens: r.outputTokens,
  cacheTokens: r.cacheTokens,
  error: r.error,
  startedAt: iso(r.startedAt),
  finishedAt: iso(r.finishedAt),
  createdAt: r.createdAt.toISOString(),
  live: r.live ?? null,
});

/** F-14 run records. Status changes always go through here so the board sees them live. */
@Injectable()
export class RunsService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly events: EventsService,
    private readonly notifications: NotificationsService,
    private readonly board: BoardService,
  ) {}

  async configFor(projectId: string) {
    const [p] = await this.db.select().from(projects).where(eq(projects.id, projectId));
    return mergeAgentConfig(DEFAULT_AGENT_CONFIG, p?.agentConfig);
  }

  /** Queues a run unless the ticket already has one queued, running or waiting for an answer. */
  async enqueue(ticketId: string, role: RunnableRole): Promise<AgentRun | null> {
    const [ticket] = await this.db.select().from(tickets).where(eq(tickets.id, ticketId));
    if (!ticket) throw new NotFoundException('Ticket nicht gefunden');
    const [open] = await this.db
      .select({ id: agentRuns.id })
      .from(agentRuns)
      .where(and(eq(agentRuns.ticketId, ticketId), inArray(agentRuns.status, ['queued', 'running'])));
    if (open) return null;
    // a run that waited for an answer is over once the ticket comes back
    const answered = await this.db
      .update(agentRuns)
      .set({ status: 'done', finishedAt: new Date() })
      .where(and(eq(agentRuns.ticketId, ticketId), eq(agentRuns.status, 'waiting')))
      .returning();
    for (const r of answered) this.publish(r);
    const config = await this.configFor(ticket.projectId);
    const [row] = await this.db
      .insert(agentRuns)
      .values({ ticketId, projectId: ticket.projectId, role, model: config[role].model, status: 'queued' })
      .returning();
    await this.db.update(tickets).set({ assignedRole: role }).where(eq(tickets.id, ticketId));
    return toRun(this.publish(row!));
  }

  /** One queued orchestrator run per project is enough: it reads every message that came in. */
  async enqueueChat(projectId: string): Promise<AgentRun | null> {
    const [queued] = await this.db
      .select({ id: agentRuns.id })
      .from(agentRuns)
      .where(
        and(
          eq(agentRuns.projectId, projectId),
          eq(agentRuns.role, 'orchestrator'),
          isNull(agentRuns.ticketId),
          eq(agentRuns.status, 'queued'),
        ),
      );
    if (queued) return null;
    const config = await this.configFor(projectId);
    const [row] = await this.db
      .insert(agentRuns)
      .values({ projectId, role: 'orchestrator', model: config.orchestrator.model, status: 'queued' })
      .returning();
    return toRun(this.publish(row!));
  }

  async forTicket(ticketKey: string): Promise<AgentRun[]> {
    const { ticket } = await this.board.ticketByKey(ticketKey);
    const rows = await this.db
      .select()
      .from(agentRuns)
      .where(eq(agentRuns.ticketId, ticket.id))
      .orderBy(desc(agentRuns.createdAt));
    return rows.map(toRun);
  }

  /** Latest run per ticket that still matters for the board (queued, running, waiting). */
  async activeForProject(projectId: string): Promise<AgentRun[]> {
    const rows = await this.db
      .select()
      .from(agentRuns)
      .where(and(eq(agentRuns.projectId, projectId), inArray(agentRuns.status, ['queued', 'running', 'waiting'])))
      .orderBy(asc(agentRuns.createdAt));
    const latest = new Map<string, RunRow>();
    for (const r of rows) if (r.ticketId) latest.set(r.ticketId, r);
    return [...latest.values()].map(toRun);
  }

  async get(id: string): Promise<RunRow> {
    const [row] = await this.db.select().from(agentRuns).where(eq(agentRuns.id, id));
    if (!row) throw new NotFoundException('Lauf nicht gefunden');
    return row;
  }

  async queued(): Promise<RunRow[]> {
    return this.db.select().from(agentRuns).where(eq(agentRuns.status, 'queued')).orderBy(asc(agentRuns.createdAt));
  }

  async countRunning(projectId: string): Promise<number> {
    const [r] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(agentRuns)
      .where(
        and(eq(agentRuns.projectId, projectId), eq(agentRuns.status, 'running'), ne(agentRuns.role, 'orchestrator')),
      );
    return r!.n;
  }

  /** Atomic claim: only one scheduler pass can move a queued run to running. */
  async claim(id: string, machineId: string | null): Promise<RunRow | null> {
    const [row] = await this.db
      .update(agentRuns)
      .set({
        status: 'running',
        machineId,
        location: machineId ? 'local' : 'server',
        startedAt: new Date(),
        error: null,
      })
      .where(and(eq(agentRuns.id, id), eq(agentRuns.status, 'queued')))
      .returning();
    if (row) this.publish(row);
    return row ?? null;
  }

  async setStatus(id: string, status: RunStatus, error: string | null = null): Promise<RunRow> {
    const done = status === 'queued' || status === 'running' ? null : new Date();
    const [row] = await this.db
      .update(agentRuns)
      .set({ status, error, finishedAt: done, ...(status === 'queued' ? { startedAt: null, machineId: null } : {}) })
      .where(eq(agentRuns.id, id))
      .returning();
    return this.publish(row!);
  }

  /** Stops the active run of a ticket; a running one is told to stop on its machine. */
  async stopForTicket(ticketId: string): Promise<boolean> {
    const [run] = await this.db
      .select()
      .from(agentRuns)
      .where(and(eq(agentRuns.ticketId, ticketId), inArray(agentRuns.status, ['queued', 'running'])));
    if (!run) return false;
    if (run.status === 'running')
      this.events.emit({ name: 'runs.cancel', data: { runs: [{ id: run.id, machineId: run.machineId }] } });
    await this.setStatus(run.id, 'stopped');
    return true;
  }

  /** Machine went away: its running runs go back to the queue (F-33). */
  async requeueMachine(machineId: string): Promise<number> {
    const rows = await this.db
      .update(agentRuns)
      .set({ status: 'queued', startedAt: null, machineId: null })
      .where(and(eq(agentRuns.machineId, machineId), eq(agentRuns.status, 'running')))
      .returning();
    for (const r of rows) this.publish(r);
    return rows.length;
  }

  /** After a server restart no server run is alive any more: they go back to the queue (F-16). */
  async requeueServerRuns(): Promise<number> {
    const rows = await this.db
      .update(agentRuns)
      .set({ status: 'queued', startedAt: null })
      .where(and(eq(agentRuns.location, 'server'), eq(agentRuns.status, 'running')))
      .returning();
    for (const r of rows) this.publish(r);
    return rows.length;
  }

  /** The run must be running on exactly this machine (`null` = the server itself); anything else is refused. */
  async runningOn(machineId: string | null, runId: string): Promise<RunRow> {
    const row = await this.get(runId);
    if (row.machineId !== machineId || row.status !== 'running') throw new ConflictException('Lauf ist nicht aktiv');
    return row;
  }

  /** F-13/F-14: store usage, set final status, tell the user what needs attention. Returns the run. */
  async finish(machineId: string | null, result: RunFinished): Promise<RunRow> {
    const run = await this.runningOn(machineId, result.runId);
    const status: RunStatus = result.status === 'limited' ? 'queued' : result.status;
    const [row] = await this.db
      .update(agentRuns)
      .set({
        status,
        error: result.error ?? null,
        inputTokens: run.inputTokens + result.usage.inputTokens,
        outputTokens: run.outputTokens + result.usage.outputTokens,
        cacheTokens: run.cacheTokens + result.usage.cacheTokens,
        finishedAt: status === 'queued' ? null : new Date(),
        ...(status === 'queued' ? { startedAt: null, machineId: null, location: 'local' } : {}),
      })
      .where(eq(agentRuns.id, run.id))
      .returning();
    if (result.status === 'failed')
      await this.notifications.create(
        'failed',
        `Agent fehlgeschlagen: ${result.error ?? 'unbekannter Fehler'}`,
        run.ticketId,
      );
    return this.publish(row!);
  }

  /** HIVE-51: store the reported progress in `live`, append a `progress` log entry, tell the board. */
  async reportProgress(run: RunRow, input: ReportProgressInput): Promise<RunRow> {
    const live: RunLive = {
      percent: input.percent,
      doing: input.doing,
      next: input.next,
      at: new Date().toISOString(),
    };
    const [row] = await this.db.update(agentRuns).set({ live }).where(eq(agentRuns.id, run.id)).returning();
    await this.db.insert(runLog).values({ runId: run.id, kind: 'progress', data: live });
    return this.publish(row!);
  }

  async ticketKeyOf(run: RunRow): Promise<string> {
    const [t] = await this.db
      .select({ n: tickets.number, key: projects.key })
      .from(tickets)
      .innerJoin(projects, eq(projects.id, tickets.projectId))
      .where(eq(tickets.id, run.ticketId!));
    if (!t) throw new NotFoundException('Ticket nicht gefunden');
    return `${t.key}-${t.n}`;
  }

  private publish(row: RunRow): RunRow {
    this.events.emit({ name: 'run.upserted', data: toRun(row) });
    return row;
  }
}
