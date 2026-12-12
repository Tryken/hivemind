import { ConflictException, Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import {
  AgentConfigOverrideSchema,
  onceCommands,
  RunnableRoleSchema,
  RunStartSchema,
  ticketBranch,
  type BoardEvent,
  type QueueState,
  type RunRole,
  type RunStart,
} from '@ab/shared';
import { DB, type Db } from '../db/db';
import { boardColumns, projects, tickets } from '../db/schema';
import { EventsService } from '../events/events.service';
import { NotificationsService } from '../notifications/notifications.service';
import { adjustAgentTarget, BoardService, projectAgentTarget } from '../board/board.service';
import { MachinesService } from '../machines/machines.service';
import { MachineRpcError } from '../machines/machine-hub';
import { RunsService, type RunRow } from './runs.service';
import { chatPrompt, runBudget, systemPrompt, systemPromptTemplate, taskPrompt } from './context';
import { ChatService } from './chat.service';
import { ServerRunnerService } from './server-runner.service';

export const IN_PROGRESS_COLUMN = 'In Arbeit';
export const QUEUE_CLOCK = Symbol('QUEUE_CLOCK');
export type Clock = () => number;
export type PauseReason = 'limit' | 'update';

/**
 * F-13 queue. One pass ("tick") hands queued runs to their project's machine while the project is not
 * paused, its machine is online and its parallel limit allows. A 5h-limit report pauses all dispatching
 * until the reset time; then it resumes by itself.
 */
@Injectable()
export class QueueService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('Queue');
  private pausedUntil: number | null = null;
  /** HIVE-16: pause for a server update has no end; it lasts until the restart (state is in memory) or resume. */
  private pausedForUpdate = false;
  private timer: ReturnType<typeof setInterval> | null = null;
  private unsubscribe: (() => void) | null = null;
  private ticking: Promise<void> | null = null;
  private again = false;

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(QUEUE_CLOCK) private readonly now: Clock,
    private readonly runs: RunsService,
    private readonly machines: MachinesService,
    private readonly board: BoardService,
    private readonly events: EventsService,
    private readonly notifications: NotificationsService,
    private readonly chat: ChatService,
    private readonly serverRunner: ServerRunnerService,
  ) {}

  onModuleInit(): void {
    this.unsubscribe = this.events.subscribe((e) => void this.onEvent(e));
    this.timer = setInterval(() => void this.tick(), 10_000);
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    this.unsubscribe?.();
    if (this.timer) clearInterval(this.timer);
  }

  async state(): Promise<QueueState> {
    const queued = await this.runs.queued();
    const running = await this.runs.countAllRunning();
    return { pausedUntil: this.pausedIso(), pausedReason: this.pausedReason(), running, queued: queued.length };
  }

  /**
   * Stops handing out work; running agents are never stopped. `limit`: 5h window used up, until `until`
   * (epoch ms). `update`: server update, `until: null` = no end.
   */
  async pause(until: number | null, reason: PauseReason): Promise<void> {
    if (reason === 'update') {
      if (this.pausedForUpdate) return;
      this.pausedForUpdate = true;
      await this.notifications.create('limit', 'Warteschlange pausiert für das Server-Update', null);
      await this.publishState();
      return;
    }
    const end = Math.max(until ?? 0, this.now() + 60_000);
    if (this.pausedUntil && this.pausedUntil >= end) return;
    this.pausedUntil = end;
    const at = new Date(end).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
    await this.notifications.create('limit', `5-Stunden-Limit erreicht, Warteschlange pausiert bis ${at}`, null);
    await this.publishState();
  }

  /** HIVE-24: why a queued run does not start yet (same checks as a scheduling pass); null if not queued. */
  waitReason(run: RunRow, project: typeof projects.$inferSelect, running: number): string | null {
    if (run.status !== 'queued') return null;
    if (this.pausedForUpdate) return 'Warteschlange pausiert für das Server-Update';
    if (this.pausedUntil !== null && this.now() < this.pausedUntil)
      return `5h-Limit, weiter um ${new Date(this.pausedUntil).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}`;
    const onServer = project.runLocation === 'server' && run.role !== 'developer' && run.role !== 'designer';
    if (!onServer && (!project.machineId || !project.repoPath)) return 'Kein Rechner oder Repo-Pfad im Projekt eingestellt';
    if (!onServer && !this.machines.hub.isOnline(project.machineId!)) return 'Rechner offline';
    if (run.role === 'orchestrator') return 'startet gleich';
    if (project.paused) return 'Projekt pausiert';
    const limit = projectAgentTarget(project, new Date(this.now())).count;
    if (running >= limit) return `Limit ${running}/${limit} erreicht`;
    return 'startet gleich';
  }

  /** Lifts the update pause again (the trigger failed, the server keeps running). */
  async resumeFromUpdate(): Promise<void> {
    if (!this.pausedForUpdate) return;
    this.pausedForUpdate = false;
    await this.publishState();
    await this.tick();
  }

  /** Runs one scheduling pass; concurrent calls are folded into one follow-up pass. */
  tick(): Promise<void> {
    if (this.ticking) {
      this.again = true;
      return this.ticking;
    }
    this.ticking = (async () => {
      do {
        this.again = false;
        await this.pass();
      } while (this.again);
    })().finally(() => (this.ticking = null));
    return this.ticking;
  }

  private async pass(): Promise<void> {
    if (this.pausedForUpdate) return;
    if (this.pausedUntil !== null) {
      if (this.now() < this.pausedUntil) return;
      this.pausedUntil = null;
      await this.publishState();
    }
    const running = new Map<string, number>();
    const nonReview = new Map<string, number>();
    const roleRunning = new Map<string, number>();
    const queued = await this.runs.queued();
    const waiting = new Map<string, number>();
    for (const r of queued) if (r.role !== 'orchestrator') waiting.set(r.projectId, (waiting.get(r.projectId) ?? 0) + 1);
    const limits = new Map<string, number>();
    for (const run of queued) {
      const [project] = await this.db.select().from(projects).where(eq(projects.id, run.projectId));
      if (!project) continue;
      // F-16: orchestrator and consultant of a "server" project run here; developers always run locally
      const onServer = project.runLocation === 'server' && run.role !== 'developer' && run.role !== 'reviewer' && run.role !== 'designer';
      if (!onServer) {
        if (!project.machineId || !project.repoPath) continue;
        if (!this.machines.hub.isOnline(project.machineId)) continue;
      }
      // the chat answers right away: the orchestrator ignores the limit and the project pause
      if (run.role === 'orchestrator') {
        await this.dispatch(run, project, onServer);
        continue;
      }
      if (project.paused) continue; // a paused project still answers in the chat
      // HIVE-31: open predecessors hold the run back unless a human overrode the lock once
      const forced = !!run.ticketId && (await this.board.isForceStart(run.ticketId));
      if (run.ticketId && !forced && (await this.board.openBlockerKeys(run.ticketId)).length > 0) continue;
      const busy = running.get(project.id) ?? (await this.runs.countRunning(project.id));
      // HIVE-77: the current count may sit below max; running agents are never stopped, only fewer new ones start
      let limit = limits.get(project.id);
      if (limit === undefined) {
        limit = await this.agentLimit(project, waiting.get(project.id)!);
        limits.set(project.id, limit);
      }
      if (busy >= limit) continue;
      // HIVE-76: with a reserved review slot the other roles may use all slots but one
      const reserved = project.reserveReviewSlot && limit > 1 && run.role !== 'reviewer';
      if (reserved) {
        const others = nonReview.get(project.id) ?? (await this.runs.countRunningNonReview(project.id));
        nonReview.set(project.id, others);
        if (others >= limit - 1) continue;
      }
      // HIVE-76: per-column limit (agents of this role at once)
      const colLimit = await this.columnLimit(run);
      if (colLimit !== null) {
        const key = `${project.id}:${run.role}`;
        const n = roleRunning.get(key) ?? (await this.runs.countRunningRole(project.id, run.role));
        roleRunning.set(key, n);
        if (n >= colLimit) continue;
      }
      if (await this.dispatch(run, project, onServer)) {
        running.set(project.id, busy + 1);
        if (colLimit !== null) roleRunning.set(`${project.id}:${run.role}`, roleRunning.get(`${project.id}:${run.role}`)! + 1);
        if (run.role !== 'reviewer' && nonReview.has(project.id)) nonReview.set(project.id, nonReview.get(project.id)! + 1);
        if (forced) await this.board.setForceStart(run.ticketId!, false);
      }
    }
  }

  /** HIVE-76: agent limit of the column the run's ticket sits in; null = none */
  private async columnLimit(run: RunRow): Promise<number | null> {
    if (!run.ticketId) return null;
    const [row] = await this.db
      .select({ limit: boardColumns.agentLimit })
      .from(boardColumns)
      .where(eq(boardColumns.id, sql`(select ${tickets.columnId} from ${tickets} where ${tickets.id} = ${run.ticketId})`));
    return row?.limit ?? null;
  }

  /** HIVE-77: current agent count; with a daily budget it steps towards min/max (one step per window). */
  private async agentLimit(project: typeof projects.$inferSelect, waiting: number): Promise<number> {
    const at = new Date(this.now());
    if (!project.dailyTokenBudget || project.overrideParallelAgents !== null) return adjustAgentTarget(project, at, 0, waiting).count;
    const midnight = new Date(at);
    midnight.setHours(0, 0, 0, 0);
    return adjustAgentTarget(project, at, await this.runs.tokensSince(project.id, midnight), waiting).count;
  }

  private async dispatch(run: RunRow, project: typeof projects.$inferSelect, onServer = false): Promise<boolean> {
    const payload = await this.payload(run, project, onServer ? this.serverRunner.workDir : project.repoPath);
    const claimed = await this.runs.claim(run.id, onServer ? null : project.machineId!);
    if (!claimed) return false;
    try {
      if (onServer) await this.serverRunner.start(payload);
      else await this.machines.hub.call(project.machineId!, 'run.start', payload, 15_000);
      if (run.role === 'developer') await this.markInProgress(run);
      return true;
    } catch (e) {
      const rpc = e instanceof MachineRpcError ? e : null;
      if (rpc && rpc.code !== 'remote_error') {
        await this.runs.setStatus(run.id, 'queued'); // machine flaky: try again later
        return false;
      }
      const message = e instanceof Error ? e.message : String(e);
      this.log.warn(`run ${run.id} could not start: ${message}`);
      await this.runs.setStatus(run.id, 'failed', message);
      await this.notifications.create('failed', `Agent konnte nicht starten: ${message}`, run.ticketId);
      return false;
    }
  }

  /** A started developer run puts its ticket into "In Arbeit" (if the board has that column and it is not there yet). */
  private async markInProgress(run: RunRow): Promise<void> {
    const col = await this.board.columnByName(run.projectId, IN_PROGRESS_COLUMN);
    if (!col) return;
    const key = await this.runs.ticketKeyOf(run);
    const { ticket } = await this.board.ticketByKey(key);
    if (ticket.columnId !== col.id) await this.board.moveTicket(key, { columnId: col.id, position: 0 });
  }

  /** HIVE-38: the app merges default < agents.yaml < project itself; it gets the raw project override and the prompt template. */
  private fileMerge(project: typeof projects.$inferSelect, role: RunRole, ticketBranchName?: string) {
    const projectConfig = AgentConfigOverrideSchema.safeParse(project.agentConfig ?? {});
    return {
      projectConfig: projectConfig.success ? projectConfig.data : {},
      systemPromptTemplate: systemPromptTemplate(role, ticketBranchName),
    };
  }

  private async payload(run: RunRow, project: typeof projects.$inferSelect, repoPath: string | null): Promise<RunStart> {
    if (run.role === 'orchestrator') {
      const config = await this.runs.configFor(project.id);
      return RunStartSchema.parse({
        runId: run.id,
        role: 'orchestrator',
        ticketKey: '',
        config: config.orchestrator,
        baseBranch: config.baseBranch,
        branch: '',
        repoPath,
        systemPrompt: systemPrompt('orchestrator', config.orchestrator.prompt),
        ...this.fileMerge(project, 'orchestrator'),
        prompt: chatPrompt({
          projectName: project.name,
          projectDoc: project.projectDoc,
          board: await this.board.board(project.key),
          messages: await this.chat.recent(project.id, 12),
        }),
      });
    }
    const role = RunnableRoleSchema.parse(run.role);
    const key = await this.runs.ticketKeyOf(run);
    const detail = await this.board.ticketDetail(key);
    const config = await this.runs.configFor(project.id);
    const branch = ticketBranch(key, detail.ticket.title);
    return RunStartSchema.parse({
      runId: run.id,
      role,
      ticketKey: key,
      // HIVE-63: "Nur dieses Mal" approvals of this ticket count for the run that follows the answer
      // HIVE-29: the model chosen at enqueue time (story point tiers) wins over the role default
      config: {
        ...config[role],
        model: run.model,
        commands: [...config[role].commands, ...onceCommands(detail.comments)],
      },
      baseBranch: config.baseBranch,
      branch,
      repoPath,
      budget: runBudget(config[role].maxTokensPerTicket, detail.ticket.storyPoints, detail.comments, role),
      ...this.fileMerge(project, role, role === 'developer' || role === 'designer' ? branch : undefined),
      systemPrompt: systemPrompt(role, config[role].prompt, {
        baseBranch: config.baseBranch,
        ticketBranch: role === 'developer' || role === 'designer' ? branch : undefined,
      }),
      prompt: taskPrompt({
        projectName: project.name,
        projectDoc: project.projectDoc,
        ticketKey: key,
        title: detail.ticket.title,
        description: detail.ticket.description,
        storyPoints: detail.ticket.storyPoints,
        type: detail.ticket.type,
        comments: detail.comments,
        baseBranch: config.baseBranch,
      }),
    });
  }

  /**
   * A finished run may have moved its ticket into another role's column while it was still running
   * (consultant → "Bereit"); the trigger was skipped then, so queue the next role now.
   */
  async handOver(run: RunRow): Promise<void> {
    if (!run.ticketId) return;
    const [ticket] = await this.db.select().from(tickets).where(eq(tickets.id, run.ticketId));
    const [col] = await this.db.select().from(boardColumns).where(eq(boardColumns.id, ticket!.columnId));
    const role = RunnableRoleSchema.safeParse(col?.triggerRole);
    if (role.success && role.data !== run.role)
      await this.runs.enqueue(run.ticketId, role.data).catch((err: unknown) => {
        if (!(err instanceof ConflictException)) throw err;
      });
  }

  private async onEvent(e: BoardEvent): Promise<void> {
    if (e.name === 'ticket.entered') {
      const [col] = await this.db.select().from(boardColumns).where(eq(boardColumns.id, e.data.columnId));
      const role = RunnableRoleSchema.safeParse(col?.triggerRole);
      if (!role.success) return;
      // the event is handled asynchronously: a ticket that was moved on in the meantime must not start a stale run
      const [current] = await this.db.select().from(tickets).where(eq(tickets.id, e.data.ticketId));
      if (!current || current.columnId !== e.data.columnId || current.archivedAt) return;
      // HIVE-39: an umbrella ticket in a developer column simply starts nobody
      const queued = await this.runs.enqueue(e.data.ticketId, role.data).catch((err: unknown) => {
        if (err instanceof ConflictException) return null;
        throw err;
      });
      if (queued) await this.tick();
    } else if (e.name === 'machine.upserted') {
      if (!e.data.online && (await this.runs.requeueMachine(e.data.id)) === 0) return;
      await this.tick();
    } else if (e.name === 'runs.cancel') {
      for (const r of e.data.runs) {
        if (r.machineId === null) this.serverRunner.stop(r.id);
        else await this.machines.hub.call(r.machineId, 'run.stop', { runId: r.id }, 5_000).catch(() => undefined);
      }
    } else if (e.name === 'project.upserted') {
      await this.tick();
    } else if (e.name === 'ticket.deleted' || (e.name === 'ticket.upserted' && e.data.doneAt)) {
      // HIVE-31: a predecessor finished or vanished; waiting tickets may be free now
      await this.tick();
    }
  }

  private pausedReason(): PauseReason | null {
    return this.pausedForUpdate ? 'update' : this.pausedUntil !== null ? 'limit' : null;
  }

  private pausedIso(): string | null {
    return this.pausedUntil === null ? null : new Date(this.pausedUntil).toISOString();
  }

  private async publishState(): Promise<void> {
    this.events.emit({ name: 'queue.changed', data: await this.state() });
  }
}
