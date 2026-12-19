import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, desc, eq, gt, gte, inArray, isNull, lt, lte, ne, sql } from 'drizzle-orm';
import {
  DEFAULT_AGENT_CONFIG,
  SUMMARY_MAX,
  mergeAgentConfig,
  pickModel,
  pickModelByRule,
  type OrchestratorSettings,
  type AgentRun,
  type ReportProgressInput,
  type RunFinished,
  type RunLive,
  type RunnableRole,
  type RunRole,
  type RunStatus,
  type RunActivity,
  type RunProgress,
} from '@ab/shared';
import { DB, type Db } from '../db/db';
import { ORCHESTRATOR_SETTING_KEY } from '../db/agent-library';
import { agentRuns, agents, appSettings, boardColumns, comments, projects, runActivity, tickets } from '../db/schema';
import { EventsService } from '../events/events.service';
import { NotificationsService } from '../notifications/notifications.service';
import { BoardService } from '../board/board.service';

export type RunRow = typeof agentRuns.$inferSelect;

/** HIVE-59: `error` of a run that "Alle anhalten" stopped (not a failure). */
export const PAUSED_BY_USER = 'Angehalten';

/** HIVE-51: a queued/waiting run drops its counters but keeps the last progress report. */
/** HIVE-53: a finished run keeps only its CodeGraph call count (zero tokens, so totals stay right) */
const keepCalls = sql`CASE WHEN COALESCE((${agentRuns.live}->>'codegraphCalls')::int, 0) > 0 THEN jsonb_build_object('inputTokens', 0, 'outputTokens', 0, 'cacheTokens', 0, 'turns', 0, 'step', NULL, 'at', ${agentRuns.live}->'at', 'codegraphCalls', ${agentRuns.live}->'codegraphCalls') ELSE NULL END`;
/** HIVE-53: a requeued run also keeps its CodeGraph call count, so the counter continues after the restart */
const keepProgress = sql`CASE WHEN ${agentRuns.live}->'progress' IS NULL AND COALESCE((${agentRuns.live}->>'codegraphCalls')::int, 0) <= 0 THEN NULL ELSE jsonb_build_object('inputTokens', 0, 'outputTokens', 0, 'cacheTokens', 0, 'turns', 0, 'step', NULL, 'at', COALESCE(${agentRuns.live}->'progress'->'at', ${agentRuns.live}->'at')) || CASE WHEN ${agentRuns.live}->'progress' IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('progress', ${agentRuns.live}->'progress') END || CASE WHEN COALESCE((${agentRuns.live}->>'codegraphCalls')::int, 0) > 0 THEN jsonb_build_object('codegraphCalls', ${agentRuns.live}->'codegraphCalls') ELSE '{}'::jsonb END END`;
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
  turns: r.turns,
  error: r.error,
  startedAt: iso(r.startedAt),
  finishedAt: iso(r.finishedAt),
  createdAt: r.createdAt.toISOString(),
  live: r.live ?? null,
});

/** HIVE-76: one line saying which sort key puts a queued run at its place. */
export const queueReason = (q: {
  run: RunRow;
  columnName: string | null;
  columnPriority: number | null;
  priority: number | null;
}): string =>
  q.run.ticketId === null
    ? 'Chat hat immer Vorrang'
    : `${q.priority === 1 ? 'Priorität 1 zuerst, dann ' : ''}Spalte „${q.columnName ?? '?'}“ (Rang ${q.columnPriority ?? 0}), Ticket-Priorität ${q.priority ?? 2}, dann Alter`;

export const ACTIVITY_MAX_PER_RUN = 2000;
export const ACTIVITY_KEEP_DAYS = 30;
/** HIVE-178: logs of this many newest runs per ticket are kept */
export const RUN_ACTIVITY_KEEP = 5;
type ActivityRow = typeof runActivity.$inferSelect;
export const toActivity = (a: ActivityRow): RunActivity => ({
  id: a.id,
  at: a.at.toISOString(),
  kind: a.kind as RunActivity['kind'],
  ...(a.tool ? { tool: a.tool } : {}),
  summary: a.summary,
  ...(a.detail !== null ? { detail: a.detail } : {}),
  ...(a.ok !== null ? { ok: a.ok } : {}),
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

  /** HIVE-210: the model comes from the library agent of the role (story point tiers); without one the project config decides. */
  async modelFor(config: ReturnType<typeof mergeAgentConfig>, role: RunnableRole, points: number | null | undefined): Promise<string> {
    const [agent] = await this.db.select({ rule: agents.modelRule }).from(agents).where(eq(agents.builtinRole, role));
    return agent ? pickModelByRule(agent.rule, points) : pickModel(config, role, points);
  }

  /** HIVE-210: server-wide extra prompt of the orchestrator ('' if unset). */
  async orchestratorPrompt(): Promise<string> {
    const [row] = await this.db.select().from(appSettings).where(eq(appSettings.key, ORCHESTRATOR_SETTING_KEY));
    const v = row?.value as { prompt?: unknown } | null | undefined;
    return typeof v?.prompt === 'string' ? v.prompt : '';
  }

  async setOrchestratorPrompt(prompt: string): Promise<OrchestratorSettings> {
    const [row] = await this.db.select().from(appSettings).where(eq(appSettings.key, ORCHESTRATOR_SETTING_KEY));
    const value = { ...((row?.value as object | null) ?? {}), prompt };
    await this.db
      .insert(appSettings)
      .values({ key: ORCHESTRATOR_SETTING_KEY, value })
      .onConflictDoUpdate({ target: appSettings.key, set: { value } });
    return { prompt };
  }

  /** Queues a run unless the ticket already has one queued, running or waiting for an answer. */
  /** A queued or running run of the ticket exists. */
  async hasOpenRun(ticketId: string): Promise<boolean> {
    const [open] = await this.db
      .select({ id: agentRuns.id })
      .from(agentRuns)
      .where(and(eq(agentRuns.ticketId, ticketId), inArray(agentRuns.status, ['queued', 'running'])));
    return !!open;
  }

  async enqueue(ticketId: string, role: RunnableRole): Promise<AgentRun | null> {
    const [ticket] = await this.db.select().from(tickets).where(eq(tickets.id, ticketId));
    if (!ticket) throw new NotFoundException('Ticket nicht gefunden');
    // HIVE-159: the loop brake holds the ticket until "Fortsetzen"
    if (ticket.loopReason) return null;
    // HIVE-39: an umbrella ticket is never worked on itself; a sub-ticket waits for its dependencies
    if (role === 'developer') {
      if (await this.board.hasChildren(ticketId))
        throw new ConflictException(
          'Das Ticket ist in Unter-Tickets aufgeteilt und bekommt keinen Entwickler. Löse zuerst die Aufteilung',
        );
      if (await this.board.hasOpenDependencies(ticket)) return null;
    }
    const config = await this.configFor(ticket.projectId);
    // HIVE-91: a role switched off in the project settings starts nothing
    if (config[role].enabled === false) return null;
    const [open] = await this.db
      .select({ id: agentRuns.id })
      .from(agentRuns)
      .where(and(eq(agentRuns.ticketId, ticketId), inArray(agentRuns.status, ['queued', 'running'])));
    if (open) return null;
    // HIVE-251: an open question belongs to its role; no other role starts on the ticket until it is answered
    const asker = await this.board.openQuestionRole(ticketId);
    if (asker && asker !== role) return null;
    // a run that waited for an answer is over once the ticket comes back
    const answered = await this.db
      .update(agentRuns)
      .set({ status: 'done', finishedAt: new Date() })
      .where(and(eq(agentRuns.ticketId, ticketId), eq(agentRuns.status, 'waiting')))
      .returning();
    for (const r of answered) this.publish(r);
    const [row] = await this.db
      .insert(agentRuns)
      .values({ ticketId, projectId: ticket.projectId, role, model: await this.modelFor(config, role, ticket.storyPoints), status: 'queued' })
      .returning();
    await this.db.update(tickets).set({ assignedRole: role }).where(eq(tickets.id, ticketId));
    await this.pruneActivity(ticketId);
    return toRun(this.publish(row!));
  }

  /** HIVE-178: only the logs of the newest RUN_ACTIVITY_KEEP runs of a ticket stay; open runs are never touched. */
  async pruneActivity(ticketId: string): Promise<void> {
    const rows = await this.db
      .select({ id: agentRuns.id, status: agentRuns.status })
      .from(agentRuns)
      .where(eq(agentRuns.ticketId, ticketId))
      .orderBy(desc(agentRuns.createdAt));
    const old = rows
      .slice(RUN_ACTIVITY_KEEP)
      .filter((r) => r.status !== 'queued' && r.status !== 'running' && r.status !== 'waiting')
      .map((r) => r.id);
    if (old.length > 0) await this.db.delete(runActivity).where(inArray(runActivity.runId, old));
  }

  /**
   * HIVE-81: a run that stays `waiting` without an open question (the answer never started a new run) is queued
   * again after `graceMs`; the log of the new run says why. Returns the new runs.
   */
  async requeueStalledWaiting(graceMs = 120_000, now = new Date()): Promise<RunRow[]> {
    const waiting = await this.db
      .select()
      .from(agentRuns)
      .where(and(eq(agentRuns.status, 'waiting'), sql`${agentRuns.ticketId} is not null`));
    const out: RunRow[] = [];
    for (const run of waiting) {
      const ticketId = run.ticketId!;
      const [ticket] = await this.db.select().from(tickets).where(eq(tickets.id, ticketId));
      if (!ticket || ticket.archivedAt) continue;
      const cs = await this.db.select().from(comments).where(eq(comments.ticketId, ticketId));
      if (cs.some((c) => c.question && !c.answers)) continue;
      // only a run whose question was answered is stalled; a budget stop (HIVE-25) waits for the user on purpose
      const answered = cs
        .filter((c) => c.question && c.answers && c.createdAt.getTime() >= run.createdAt.getTime())
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
      const lastAnswered = answered.at(-1);
      if (!lastAnswered || 'budget_decision' in (lastAnswered.answers as Record<string, unknown>)) continue;
      const last = Math.max(ticket.updatedAt.getTime(), run.createdAt.getTime(), ...cs.map((c) => c.createdAt.getTime()));
      if (now.getTime() - last < graceMs) continue;
      const queued = await this.enqueue(ticketId, run.role as RunnableRole).catch(() => null);
      if (!queued) continue;
      const [row] = await this.db.select().from(agentRuns).where(eq(agentRuns.id, queued.id));
      if (!row) continue;
      await this.db.insert(runActivity).values({
        runId: row.id,
        at: now,
        kind: 'progress',
        tool: 'watchdog',
        summary: 'Lauf stand auf „wartet“ ohne offene Rückfrage und wurde automatisch neu eingereiht',
        ok: true,
      });
      out.push(row);
    }
    return out;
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
    if (config.orchestrator.enabled === false) return null;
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
    const withLog = new Set(
      rows.length === 0
        ? []
        : (
            await this.db
              .selectDistinct({ runId: runActivity.runId })
              .from(runActivity)
              .where(inArray(runActivity.runId, rows.map((r) => r.id)))
          ).map((x) => x.runId),
    );
    return rows.map((r) => ({ ...toRun(r), activityAvailable: withLog.has(r.id) }));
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

  /** HIVE-222: ids (of the given) of runs that ended failed or stopped; their one-time grants are not used up. */
  async lostRunIds(ids: string[]): Promise<Set<string>> {
    if (!ids.length) return new Set();
    const rows = await this.db
      .select({ id: agentRuns.id, status: agentRuns.status })
      .from(agentRuns)
      .where(inArray(agentRuns.id, [...new Set(ids)]));
    return new Set(rows.filter((r) => r.status === 'failed' || r.status === 'stopped').map((r) => r.id));
  }

  async get(id: string): Promise<RunRow> {
    const [row] = await this.db.select().from(agentRuns).where(eq(agentRuns.id, id));
    if (!row) throw new NotFoundException('Lauf nicht gefunden');
    return row;
  }

  /**
   * HIVE-193: tickets with priority 1 come before all others (then the same order). Otherwise
   * HIVE-76 start order: orchestrator chats first, then the column priority of the ticket's column (higher
   * first, default: further right), then ticket priority (1 dringend … 4 niedrig), then oldest first.
   */
  async queued(): Promise<RunRow[]> {
    return (await this.queuedRanked()).map((r) => r.run);
  }

  /** The queue with the sort keys, so the UI can show why a run is ahead of another. */
  async queuedRanked(): Promise<{ run: RunRow; columnName: string | null; columnPriority: number | null; priority: number | null }[]> {
    return this.db
      .select({
        run: agentRuns,
        columnName: boardColumns.name,
        columnPriority: boardColumns.queuePriority,
        priority: tickets.priority,
      })
      .from(agentRuns)
      .leftJoin(tickets, eq(tickets.id, agentRuns.ticketId))
      .leftJoin(boardColumns, eq(boardColumns.id, tickets.columnId))
      .where(eq(agentRuns.status, 'queued'))
      .orderBy(
        asc(sql`case when ${agentRuns.ticketId} is null then 0 else 1 end`),
        asc(sql`case when ${tickets.priority} = 1 then 0 else 1 end`), // HIVE-193: Priorität 1 zuerst
        desc(sql`coalesce(${boardColumns.queuePriority}, 0)`),
        asc(sql`coalesce(${tickets.priority}, 0)`),
        asc(agentRuns.createdAt),
      );
  }

  /** Running runs of a project by role (reserved review slot). */
  async countRunningNonReview(projectId: string): Promise<number> {
    const [r] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(agentRuns)
      .where(
        and(
          eq(agentRuns.projectId, projectId),
          eq(agentRuns.status, 'running'),
          ne(agentRuns.role, 'orchestrator'),
          ne(agentRuns.role, 'reviewer'),
        ),
      );
    return r!.n;
  }

  /** HIVE-76: running runs of one role (per-column limit). */
  async countRunningRole(projectId: string, role: string): Promise<number> {
    const [r] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(agentRuns)
      .where(and(eq(agentRuns.projectId, projectId), eq(agentRuns.status, 'running'), sql`${agentRuns.role} = ${role}`));
    return r!.n;
  }

  /** HIVE-77: input + output tokens of the project's runs created since `since` (running attempts via `live`). */
  async tokensSince(projectId: string, since: Date): Promise<number> {
    const [r] = await this.db
      .select({
        n: sql<number>`coalesce(sum(${agentRuns.inputTokens} + ${agentRuns.outputTokens} + coalesce((${agentRuns.live}->>'inputTokens')::int, 0) + coalesce((${agentRuns.live}->>'outputTokens')::int, 0)), 0)::float8`,
      })
      .from(agentRuns)
      .where(and(eq(agentRuns.projectId, projectId), gte(agentRuns.createdAt, since)));
    return r!.n;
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

  /** All runs running right now (incl. orchestrator chat): a restart would abort every one. */
  async countAllRunning(): Promise<number> {
    const [r] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(agentRuns)
      .where(eq(agentRuns.status, 'running'));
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
    // HIVE-61: ending without a final SDK result (stop, cancel) keeps the last live usage
    const ending = status === 'stopped' || status === 'failed' || status === 'done';
    const [cur] = ending ? await this.db.select().from(agentRuns).where(eq(agentRuns.id, id)) : [];
    const live = cur?.live;
    const [row] = await this.db
      .update(agentRuns)
      .set({
        status,
        error,
        finishedAt: done,
        ...(live
          ? {
              inputTokens: cur!.inputTokens + live.inputTokens,
              outputTokens: cur!.outputTokens + live.outputTokens,
              cacheTokens: cur!.cacheTokens + live.cacheTokens,
              turns: cur!.turns + live.turns,
            }
          : {}),
        ...(status === 'running' ? {} : { live: status === 'queued' || status === 'waiting' ? keepProgress : null }),
        ...(status === 'queued' ? { startedAt: null, machineId: null } : {}),
      })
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

  /** HIVE-59: every run of the project that is running right now (orchestrator chat included). */
  async runningForProject(projectId: string): Promise<RunRow[]> {
    return this.db
      .select()
      .from(agentRuns)
      .where(and(eq(agentRuns.projectId, projectId), eq(agentRuns.status, 'running')));
  }

  /** HIVE-59: marks a run as stopped by "Alle anhalten"; only these are picked up again on resume. */
  async markPaused(id: string): Promise<RunRow> {
    return this.setStatus(id, 'stopped', PAUSED_BY_USER);
  }

  /** HIVE-59: runs of the project that "Alle anhalten" stopped and that were not resumed yet. */
  async pausedByUser(projectId: string): Promise<RunRow[]> {
    return this.db
      .select()
      .from(agentRuns)
      .where(
        and(eq(agentRuns.projectId, projectId), eq(agentRuns.status, 'stopped'), eq(agentRuns.error, PAUSED_BY_USER)),
      );
  }

  async clearPauseMark(id: string): Promise<void> {
    await this.db.update(agentRuns).set({ error: null }).where(eq(agentRuns.id, id));
  }

  /** Machine went away: its running runs go back to the queue (F-33). */
  async requeueMachine(machineId: string): Promise<number> {
    const rows = await this.db
      .update(agentRuns)
      .set({ status: 'queued', startedAt: null, machineId: null, live: keepProgress })
      .where(and(eq(agentRuns.machineId, machineId), eq(agentRuns.status, 'running')))
      .returning();
    for (const r of rows) this.publish(r);
    return rows.length;
  }

  /** After a server restart no server run is alive any more: they go back to the queue (F-16). */
  async requeueServerRuns(): Promise<number> {
    const rows = await this.db
      .update(agentRuns)
      .set({ status: 'queued', startedAt: null, live: keepProgress })
      .where(and(eq(agentRuns.location, 'server'), eq(agentRuns.status, 'running')))
      .returning();
    for (const r of rows) this.publish(r);
    return rows.length;
  }

  /** HIVE-64: of these run ids, the ones the server does NOT know as running on this machine. */
  async staleOn(machineId: string, runIds: string[]): Promise<string[]> {
    if (runIds.length === 0) return [];
    // ids that are no uuid cannot be a run of ours (and would make the query fail)
    const valid = runIds.filter((id) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id));
    if (valid.length === 0) return runIds;
    const rows = await this.db
      .select({ id: agentRuns.id })
      .from(agentRuns)
      .where(and(eq(agentRuns.machineId, machineId), eq(agentRuns.status, 'running'), inArray(agentRuns.id, valid)));
    const alive = new Set(rows.map((r) => r.id));
    return runIds.filter((id) => !alive.has(id));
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
    // HIVE-25: a budget stop waits for the user's decision (no automatic continuation)
    const status: RunStatus =
      result.status === 'limited' ? 'queued' : result.status === 'budget' ? 'waiting' : result.status;
    const [row] = await this.db
      .update(agentRuns)
      .set({
        status,
        error: result.error ?? null,
        // HIVE-61: a missing/zero final number never drops the last live usage
        inputTokens: run.inputTokens + Math.max(result.usage.inputTokens, run.live?.inputTokens ?? 0),
        outputTokens: run.outputTokens + Math.max(result.usage.outputTokens, run.live?.outputTokens ?? 0),
        cacheTokens: run.cacheTokens + Math.max(result.usage.cacheTokens, run.live?.cacheTokens ?? 0),
        turns: run.turns + (run.live?.turns ?? 0),
        finishedAt: status === 'queued' ? null : new Date(),
        live: status === 'queued' ? keepProgress : keepCalls,
        ...(status === 'queued' ? { startedAt: null, machineId: null, location: 'local' } : {}),
      })
      .where(eq(agentRuns.id, run.id))
      .returning();
    if (result.status === 'failed') {
      await this.notifications.create(
        'failed',
        `Agent fehlgeschlagen: ${result.error ?? 'unbekannter Fehler'}`,
        run.ticketId,
      );
      for (const fn of this.failedListeners) fn(row!);
    }
    return this.publish(row!);
  }

  private readonly failedListeners: ((run: RunRow) => void)[] = [];

  /** HIVE-269: called after a run ended as failed (retry service). */
  onFailed(fn: (run: RunRow) => void): void {
    this.failedListeners.push(fn);
  }

  /** HIVE-269: newest runs of a ticket. */
  async recentForTicket(ticketId: string, limit: number): Promise<RunRow[]> {
    return this.db.select().from(agentRuns).where(eq(agentRuns.ticketId, ticketId)).orderBy(desc(agentRuns.createdAt)).limit(limit);
  }

  /** HIVE-24: live numbers and new log lines of a running run; old lines beyond the cap are dropped. */
  async progress(run: RunRow, p: RunProgress): Promise<void> {
    const live: RunLive = {
      ...p.usage,
      turns: p.turns,
      step: p.step,
      codegraphCalls: p.codegraphCalls ?? run.live?.codegraphCalls ?? 0,
      at: new Date().toISOString(),
      progress: run.live?.progress ?? null,
    };
    const [row] = await this.db.update(agentRuns).set({ live }).where(eq(agentRuns.id, run.id)).returning();
    this.publish(row!);
    if (p.entries.length === 0) return;
    const inserted = await this.db
      .insert(runActivity)
      .values(
        p.entries.map((e) => ({
          runId: run.id,
          at: new Date(e.at),
          kind: e.kind,
          tool: e.tool ?? null,
          summary: e.summary,
          detail: e.detail ?? null,
          ok: e.ok ?? null,
        })),
      )
      .returning();
    const [edge] = await this.db
      .select({ id: runActivity.id })
      .from(runActivity)
      .where(eq(runActivity.runId, run.id))
      .orderBy(desc(runActivity.id))
      .offset(ACTIVITY_MAX_PER_RUN)
      .limit(1);
    if (edge) await this.db.delete(runActivity).where(and(eq(runActivity.runId, run.id), lte(runActivity.id, edge.id)));
    this.events.emit({
      name: 'run.activity',
      data: { runId: run.id, ticketId: run.ticketId, projectId: run.projectId, entries: inserted.map(toActivity) },
    });
  }

  /** HIVE-51: the agent reports how far it is; kept in `live.progress` and logged as kind `progress`. */
  async reportProgress(run: RunRow, p: ReportProgressInput): Promise<RunRow> {
    const at = new Date();
    const progress = { ...p, at: at.toISOString() };
    const base = run.live ?? { inputTokens: 0, outputTokens: 0, cacheTokens: 0, turns: 0, step: null, at: progress.at };
    const [row] = await this.db
      .update(agentRuns)
      .set({ live: { ...base, progress } })
      .where(eq(agentRuns.id, run.id))
      .returning();
    const [entry] = await this.db
      .insert(runActivity)
      .values({
        runId: run.id,
        at,
        kind: 'progress',
        tool: 'report_progress',
        summary: `ca. ${p.percent} %: ${p.doing}`.slice(0, SUMMARY_MAX),
        detail: `Als Nächstes: ${p.next}`,
        ok: true,
      })
      .returning();
    this.events.emit({
      name: 'run.activity',
      data: { runId: run.id, ticketId: run.ticketId, projectId: run.projectId, entries: [toActivity(entry!)] },
    });
    return this.publish(row!);
  }

  /** Log of a run, oldest first; `after` continues from a known line. */
  async activity(runId: string, after = 0, limit = 500, before?: number): Promise<RunActivity[]> {
    const run = await this.get(runId);
    if (run.status !== 'queued' && run.status !== 'running' && run.status !== 'waiting') {
      const [any] = await this.db.select({ id: runActivity.id }).from(runActivity).where(eq(runActivity.runId, runId)).limit(1);
      if (!any) throw new NotFoundException('Protokoll nicht mehr vorhanden');
    }
    if (before !== undefined) {
      // HIVE-52: the newest `limit` lines older than `before` (0 = from the end), still oldest first
      const older = await this.db
        .select()
        .from(runActivity)
        .where(and(eq(runActivity.runId, runId), before > 0 ? lt(runActivity.id, before) : undefined))
        .orderBy(desc(runActivity.id))
        .limit(limit);
      return older.reverse().map(toActivity);
    }
    const rows = await this.db
      .select()
      .from(runActivity)
      .where(and(eq(runActivity.runId, runId), gt(runActivity.id, after)))
      .orderBy(asc(runActivity.id))
      .limit(limit);
    return rows.map(toActivity);
  }

  /** Logs of runs that ended more than ACTIVITY_KEEP_DAYS ago go away. */
  async purgeActivity(now = Date.now()): Promise<void> {
    const old = this.db
      .select({ id: agentRuns.id })
      .from(agentRuns)
      .where(lt(agentRuns.finishedAt, new Date(now - ACTIVITY_KEEP_DAYS * 86_400_000)));
    await this.db.delete(runActivity).where(inArray(runActivity.runId, old));
  }

  /** Runs that are queued, running or waiting, over all projects (Agenten overview). */
  async active(): Promise<RunRow[]> {
    return this.db
      .select()
      .from(agentRuns)
      .where(inArray(agentRuns.status, ['queued', 'running', 'waiting']))
      .orderBy(asc(agentRuns.createdAt));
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
