import { Inject, Injectable } from '@nestjs/common';
import { inArray } from 'drizzle-orm';
import type { ActiveRun, AgentRun, RunnableRole } from '@ab/shared';
import { DB, type Db } from '../db/db';
import { machines, projects, tickets } from '../db/schema';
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
  async start(ticketKey: string, role: RunnableRole, force?: { userId: string }): Promise<{ queued: boolean }> {
    const { ticket } = await this.board.ticketByKey(ticketKey);
    if (force) {
      const open = await this.board.openBlockerKeys(ticket.id);
      if (open.length) {
        await this.board.setForceStart(ticket.id, true);
        const at = new Date().toLocaleString('de-DE', { timeZone: 'Europe/Berlin' });
        await this.board.addHumanComment(ticketKey, force.userId, {
          body: `Sperre übersteuert (${at}): Start trotz offener Vorgänger ${open.join(', ')}`,
        });
      }
    }
    const run = await this.runs.enqueue(ticket.id, role);
    await this.queue.tick();
    return { queued: !!run };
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
    for (const r of rows) {
      if (r.status !== 'queued' || !r.ticketId || r.role === 'orchestrator') continue;
      const reason = this.queue.waitReason(r, project.get(r.projectId)!, running.get(r.projectId) ?? 0);
      if (reason !== 'startet gleich' && !reason?.startsWith('Limit ')) continue;
      if (await this.board.isForceStart(r.ticketId)) continue;
      const open = await this.board.openBlockerKeys(r.ticketId);
      if (open.length) blocked.set(r.id, open);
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
        waitReason: open ? `blockiert durch ${open.join(', ')}` : this.queue.waitReason(r, p, running.get(r.projectId) ?? 0),
        queueRank: ranked.get(r.id)?.rank ?? null,
        queueReason: ranked.get(r.id)?.reason ?? null,
      };
    });
  }
}
