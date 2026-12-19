import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import {
  isDoneColumn,
  openBlockers,
  type ActiveRun,
  type AgentRun,
  type RunnableRole,
  type StuckItem,
  type Ticket,
  type WaitReason,
  type WaitReasons,
} from '@ab/shared';
import { DB, type Db } from '../db/db';
import { agentRuns, boardColumns, comments, machines, projects, tickets } from '../db/schema';
import { computeWaitReason } from './wait-reason';

/** HIVE-180: a ticket in an agent column without run or wait reason for STUCK_AFTER_MINUTES. */
export interface StalledTicket {
  ticket: string;
  projectKey: string;
  title: string;
  column: string;
  since: string;
  minutes: number;
  lastRun: { role: string; status: string; at: string } | null;
  lastComment: { by: string; text: string } | null;
}
import { BoardService } from '../board/board.service';
import { MachinesService } from '../machines/machines.service';
import { RunsService, queueReason, toRun } from './runs.service';
import { QueueService } from './queue.service';
import { ServerRunnerService } from './server-runner.service';

/** Manual start/stop of agent runs, shared by the REST API and the MCP connector. */
@Injectable()
export class RunControlService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly runs: RunsService,
    private readonly queue: QueueService,
    private readonly board: BoardService,
    private readonly machines: MachinesService,
    private readonly serverRunner: ServerRunnerService,
  ) {}

  /**
   * `force` (HIVE-31): a person overrides the dependency lock once. Only counts while predecessors are open; it is
   * written to the ticket history with time and user and reset by the queue when the next run starts.
   */
  async start(
    ticketKey: string,
    role: RunnableRole,
    force?: { userId: string },
  ): Promise<{ queued: boolean; message?: string }> {
    const { ticket } = await this.board.ticketByKey(ticketKey);
    if (force) {
      const open = await this.board.openBlockerKeys(ticket.id);
      const sameFiles = await this.board.fileLockKeys(ticket.id);
      if (open.length || sameFiles.length) {
        await this.board.setForceStart(ticket.id, true);
        const at = new Date().toLocaleString('de-DE', { timeZone: 'Europe/Berlin' });
        const why = [
          open.length ? `Start trotz offener Vorgänger ${open.join(', ')}` : '',
          sameFiles.length ? `Start trotz gleicher Dateien wie ${sameFiles.join(', ')}` : '',
        ]
          .filter(Boolean)
          .join('; ');
        await this.board.addHumanComment(ticketKey, force.userId, { body: `Sperre übersteuert (${at}): ${why}` });
      }
    }
    const run = await this.runs.enqueue(ticket.id, role);
    await this.queue.tick();
    if (run) return { queued: true };
    // say why nothing started instead of always "already running"
    const siblings = role === 'developer' ? await this.board.openSiblingKeys(ticket) : [];
    if (siblings.length)
      return { queued: false, message: `Wartet auf ${siblings.join(', ')}. Es startet von selbst, sobald der Vorgänger fertig ist.` };
    if (ticket.loopReason)
      return { queued: false, message: `Angehalten: Schleife (${ticket.loopReason}). Erst „Fortsetzen“, dann startet der Agent.` };
    if (!(await this.runs.hasOpenRun(ticket.id)))
      return { queued: false, message: 'Diese Rolle ist in den Projekteinstellungen ausgeschaltet.' };
    return { queued: false, message: 'Für dieses Ticket läuft schon ein Agent.' };
  }

  async stop(id: string): Promise<AgentRun> {
    const run = await this.runs.get(id);
    if (run.status === 'running' && run.machineId)
      await this.machines.hub.call(run.machineId, 'run.stop', { runId: id }, 5_000).catch(() => undefined);
    else if (run.status === 'running') this.serverRunner.stop(id); // F-16: server run
    if (run.status === 'queued' || run.status === 'running' || run.status === 'waiting')
      return toRun(await this.runs.setStatus(id, 'stopped'));
    return toRun(run);
  }

  /**
   * HIVE-59 "Alle anhalten": pauses the project, then stops every running run of it. The runner makes its
   * checkpoint (WIP commit + push of the ticket branch) and delivers `run.finished`, which writes the hand-over
   * comment; we wait for that (up to `timeoutMs`) before the run is marked as stopped. Runs stay `stopped`
   * until `resumeProject`. Never touches the 5h-limit or update pause.
   */
  async pauseProject(projectKey: string, timeoutMs = 60_000): Promise<{ paused: true; stopped: number }> {
    const project = await this.board.projectByKey(projectKey);
    await this.board.updateProject(project.key, { paused: true });
    const running = await this.runs.runningForProject(project.id);
    for (const r of running) {
      if (r.machineId) await this.machines.hub.call(r.machineId, 'run.stop', { runId: r.id }, 5_000).catch(() => undefined);
      else this.serverRunner.stop(r.id);
    }
    const deadline = Date.now() + timeoutMs;
    for (const r of running) {
      while (Date.now() < deadline && (await this.runs.get(r.id)).status === 'running')
        await new Promise((res) => setTimeout(res, 200));
      // runs that did not report back in time are closed here (the commit stays local on the machine)
      const status = (await this.runs.get(r.id)).status;
      if (status === 'running' || status === 'stopped') await this.runs.markPaused(r.id);
    }
    return { paused: true, stopped: running.length };
  }

  /**
   * HIVE-59 "Fortsetzen": lifts only the project pause and queues the runs it stopped again; a developer run
   * starts in the same worktree/branch and reads the hand-over comment. Runs that were resumed once are not
   * queued twice.
   */
  async resumeProject(projectKey: string): Promise<{ paused: false; resumed: number }> {
    const project = await this.board.projectByKey(projectKey);
    await this.board.updateProject(project.key, { paused: false });
    let resumed = 0;
    for (const r of await this.runs.pausedByUser(project.id)) {
      await this.runs.clearPauseMark(r.id);
      const queued = r.ticketId
        ? await this.runs.enqueue(r.ticketId, r.role as RunnableRole)
        : await this.runs.enqueueChat(project.id);
      if (queued) resumed++;
    }
    await this.queue.tick();
    return { paused: false, resumed };
  }

  /**
   * HIVE-124: wait reason per ticket (key -> reason) of one project or all; tickets without a reason are left out.
   * `ticketKeyFilter` narrows it to one ticket.
   */
  async waitReasons(projectKey?: string, ticketKeyFilter?: string): Promise<WaitReasons> {
    const out: WaitReasons = {};
    for (const x of await this.waitContext(projectKey, ticketKeyFilter)) out[x.key] = x.reason;
    return out;
  }

  /** HIVE-124: stuck tickets of all projects for the inbox. */
  async stuck(): Promise<StuckItem[]> {
    return (await this.waitContext())
      .filter((x) => x.reason.type === 'stuck')
      .map((x) => ({ ticketKey: x.key, projectKey: x.projectKey, title: x.title, reason: x.reason }));
  }

  private async waitContext(projectKey?: string, ticketKeyFilter?: string) {
    const projectRows = (await this.db.select().from(projects)).filter(
      (p) => !projectKey || p.key === projectKey.toUpperCase(),
    );
    const project = new Map(projectRows.map((p) => [p.id, p]));
    const ids = [...project.keys()];
    if (!ids.length) return [];
    const columns = new Map(
      (await this.db.select().from(boardColumns).where(inArray(boardColumns.projectId, ids))).map((c) => [c.id, c]),
    );
    const all = await this.db
      .select()
      .from(tickets)
      .where(and(inArray(tickets.projectId, ids), isNull(tickets.archivedAt)));
    // sub-tickets wait for siblings (dependsOn); an umbrella ticket with sub-tickets is never worked on itself
    const byId = new Map(all.map((t) => [t.id, t]));
    const umbrellas = new Set(all.flatMap((t) => (t.parentId ? [t.parentId] : [])));
    const rows = all.filter((t) => {
      const c = columns.get(t.columnId);
      return !!c && !isDoneColumn(c.name) && (!ticketKeyFilter || `${project.get(t.projectId)!.key}-${t.number}` === ticketKeyFilter.toUpperCase());
    });
    if (!rows.length) return [];
    const blockers = new Map(
      (await this.board.withBlockers(rows.map((t) => ({ id: t.id }) as Ticket))).map((t) => [t.id, openBlockers(t.blockedBy).map((b) => b.key)]),
    );
    const runRows = await this.db
      .select()
      .from(agentRuns)
      .where(inArray(agentRuns.ticketId, rows.map((t) => t.id)))
      .orderBy(desc(agentRuns.createdAt));
    const active = new Map<string, (typeof runRows)[number]>();
    const last = new Map<string, (typeof runRows)[number]>();
    for (const r of runRows) {
      if (!r.ticketId) continue;
      if (r.status === 'queued' || r.status === 'running' || r.status === 'waiting') {
        if (!active.has(r.ticketId)) active.set(r.ticketId, r);
      } else if (!last.has(r.ticketId)) last.set(r.ticketId, r);
    }
    const running = new Map<string, number>();
    for (const r of await this.runs.active())
      if (r.status === 'running' && r.role !== 'orchestrator') running.set(r.projectId, (running.get(r.projectId) ?? 0) + 1);
    const rank = new Map((await this.runs.queuedRanked()).map((q, i) => [q.run.id, i + 1]));
    const now = Date.now();
    const result: {
      key: string;
      projectKey: string;
      title: string;
      reason: WaitReason;
      ticketId: string;
      columnName: string;
      lastRun: StalledTicket['lastRun'];
    }[] = [];
    for (const t of rows) {
      if (umbrellas.has(t.id)) continue;
      const p = project.get(t.projectId)!;
      const siblings = (t.dependsOn ?? [])
        .map((id) => byId.get(id))
        .filter((d): d is NonNullable<typeof d> => !!d && !d.doneAt)
        .map((d) => `${p.key}-${d.number}`);
      const col = columns.get(t.columnId)!;
      const run = active.get(t.id);
      const finished = last.get(t.id);
      const reason = computeWaitReason({
        now,
        columnName: col.name,
        triggerRole: col.triggerRole,
        isDoneColumn: false,
        openBlockers: [...(blockers.get(t.id) ?? []), ...siblings],
        fileLocks: run?.status === 'queued' && !t.forceStart ? await this.board.fileLockKeys(t.id) : [],
        forced: t.forceStart,
        activeRun: run
          ? {
              status: run.status as 'queued' | 'running' | 'waiting',
              state: this.queue.waitState(run, p, running.get(p.id) ?? 0),
              rank: rank.get(run.id) ?? null,
            }
          : null,
        lastRun: finished ? { role: finished.role, status: finished.status, at: (finished.finishedAt ?? finished.createdAt).getTime() } : null,
        idleSince: t.updatedAt.getTime(),
        parked: p.paused || t.systemTags.length > 0,
      });
      if (reason)
        result.push({
          key: `${p.key}-${t.number}`,
          projectKey: p.key,
          title: t.title,
          reason,
          ticketId: t.id,
          columnName: col.name,
          lastRun: finished ? { role: finished.role, status: finished.status, at: (finished.finishedAt ?? finished.createdAt).toISOString() } : null,
        });
    }
    return result;
  }

  /** HIVE-180: stuck tickets with column, minutes without a run, last run and last comment (inbox alarm, MCP tool). */
  async stalled(projectKey?: string): Promise<StalledTicket[]> {
    const out: StalledTicket[] = [];
    for (const x of (await this.waitContext(projectKey)).filter((y) => y.reason.type === 'stuck')) {
      const [c] = await this.db
        .select({ by: comments.authorName, body: comments.body })
        .from(comments)
        .where(eq(comments.ticketId, x.ticketId))
        .orderBy(desc(comments.createdAt))
        .limit(1);
      const since = x.reason.since ?? new Date().toISOString();
      out.push({
        ticket: x.key,
        projectKey: x.projectKey,
        title: x.title,
        column: x.columnName,
        since,
        minutes: Math.floor((Date.now() - new Date(since).getTime()) / 60_000),
        lastRun: x.lastRun,
        lastComment: c ? { by: c.by, text: c.body.slice(0, 300) } : null,
      });
    }
    return out;
  }

  /** HIVE-24: every queued, running or waiting run with ticket, project, machine and why it waits. */
  async overview(projectKey?: string): Promise<ActiveRun[]> {
    let rows = await this.runs.active();
    const projectRows = await this.db.select().from(projects);
    const project = new Map(projectRows.map((p) => [p.id, p]));
    if (projectKey) rows = rows.filter((r) => project.get(r.projectId)?.key === projectKey.toUpperCase());
    const ticketIds = rows.map((r) => r.ticketId).filter((id): id is string => !!id);
    const ticketRows = ticketIds.length
      ? await this.db.select().from(tickets).where(inArray(tickets.id, ticketIds))
      : [];
    const ticket = new Map(ticketRows.map((t) => [t.id, t]));
    const machineName = new Map((await this.db.select().from(machines)).map((m) => [m.id, m.name]));
    const running = new Map<string, number>();
    for (const r of rows)
      if (r.status === 'running' && r.role !== 'orchestrator') running.set(r.projectId, (running.get(r.projectId) ?? 0) + 1);
    const ranked = new Map(
      (await this.runs.queuedRanked()).map((q, i) => [q.run.id, { rank: i + 1, reason: queueReason(q) }]),
    );
    // HIVE-90: a queued run held back by open predecessors says so instead of "startet gleich"
    const blocked = new Map<string, string[]>();
    const fileLocked = new Map<string, string[]>();
    for (const r of rows) {
      if (r.status !== 'queued' || !r.ticketId || r.role === 'orchestrator') continue;
      const reason = this.queue.waitReason(r, project.get(r.projectId)!, running.get(r.projectId) ?? 0);
      if (reason !== 'startet gleich' && !reason?.startsWith('Limit ')) continue;
      if (await this.board.isForceStart(r.ticketId)) continue;
      const open = await this.board.openBlockerKeys(r.ticketId);
      if (open.length) blocked.set(r.id, open);
      else {
        // HIVE-226: held back by a ticket with the same files
        const files = await this.board.fileLockKeys(r.ticketId);
        if (files.length) fileLocked.set(r.id, files);
      }
    }
    return rows.map((r) => {
      const p = project.get(r.projectId)!;
      const t = r.ticketId ? ticket.get(r.ticketId) : undefined;
      const open = blocked.get(r.id);
      return {
        ...toRun(r),
        ticketKey: t ? `${p.key}-${t.number}` : null,
        ticketTitle: t?.title ?? null,
        projectKey: p.key,
        machineName: r.machineId ? (machineName.get(r.machineId) ?? null) : r.status === 'running' ? 'Server' : null,
        waitReason: open
          ? `blockiert durch ${open.join(', ')}`
          : fileLocked.has(r.id)
            ? `wartet auf ${fileLocked.get(r.id)!.join(', ')} (gleiche Dateien)`
            : this.queue.waitReason(r, p, running.get(r.projectId) ?? 0),
        queueRank: ranked.get(r.id)?.rank ?? null,
        queueReason: ranked.get(r.id)?.reason ?? null,
      };
    });
  }
}
