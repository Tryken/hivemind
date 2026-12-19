import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
  type OnModuleInit,
} from '@nestjs/common';
import { orchestratorDecision, ORCHESTRATOR_MAX_REPEATS } from '@ab/shared/permissions';
import { ChatService } from './chat.service';
import { fullCommentIds, handoverComment, summaryOf } from './context';
import { MachinesService } from '../machines/machines.service';
import {
  BoardToolSchemas,
  commandPrefix,
  ORCHESTRATOR_OPS,
  permissionQuestion,
  UpdateTicketInputSchema,
  ungrantableReason,
  isProjectTool,
  mayMoveTo,
  mayUseOp,
  mayUseTool,
  resolveGrant,
  type PermissionGrant,
  ticketKey,
  budgetQuestion,
  type AgentsFileState,
  type AskUserInput,
  type Comment,
  type PermissionRequest,
  type RequestPermissionInput,
  type BoardToolMethod,
  type RecordDecisionInput,
  type SplitTicketInput,
  type ReportProgressInput,
  type RunFinished,
  type RateWindows,
  type RunProgress,
  type RunnableRole,
  LEGACY_WAIT_COLUMN_NAME,
  WAIT_COLUMN_NAME,
  RunsSyncSchema,
  DEFAULT_LOOP_THRESHOLD,
} from '@ab/shared';
import { BoardService } from '../board/board.service';
import { AttachmentsService } from '../board/attachments.service';
import { NotificationsService } from '../notifications/notifications.service';
import { RunsService, type RunRow } from './runs.service';
import { QueueService } from './queue.service';
import { ServerRunnerService } from './server-runner.service';
import { DocsService } from '../docs/docs.service';
import { GithubCiService } from '../github/github-ci.service';
import { CiWaitService } from './ci-wait.service';
import { ReferenceScreenshotsService } from './reference-screenshots.service';

const ROLE_NAME: Record<RunnableRole, string> = {
  consultant: 'Consultant',
  developer: 'Entwickler',
  reviewer: 'Reviewer',
  designer: 'Designer',
};
/** read-only doc tools: open to every run (HIVE-208: what else a run may call comes from its permission grant) */
const DOC_READ_TOOLS = new Set<string>(['docs.search', 'docs.expand', 'docs.toc']);
/** Checklist lines (`- [ ] …` / `- [x] …`) of a ticket description. */
export const acceptanceCriteria = (description: string): string[] =>
  description
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => /^[-*]\s+\[[ xX]\]\s/.test(l));
type OrchestratorOpsRunner = (
  projectId: string,
  name: string,
  args: Record<string, unknown>,
  grant: PermissionGrant,
) => Promise<unknown>;
const isOrchestratorOp = (m: string): boolean => m.startsWith('orch.') && Object.hasOwn(ORCHESTRATOR_OPS, m.slice(5));
const isMethod = (m: string): m is BoardToolMethod => Object.hasOwn(BoardToolSchemas, m);

/**
 * F-12: board tools called by agents on a machine, relayed through the tunnel. Every call names its run;
 * only a run that is running on the calling machine may touch its own ticket. Nothing else is reachable.
 */
@Injectable()
export class AgentToolsService implements OnModuleInit {
  private readonly log = new Logger('AgentTools');

  constructor(
    private readonly machines: MachinesService,
    private readonly runs: RunsService,
    private readonly queue: QueueService,
    private readonly board: BoardService,
    private readonly attachments: AttachmentsService,
    private readonly notifications: NotificationsService,
    private readonly chat: ChatService,
    private readonly serverRunner: ServerRunnerService,
    private readonly docs: DocsService,
    private readonly ci: GithubCiService,
    private readonly ciWait: CiWaitService,
    @Optional() private readonly screens?: ReferenceScreenshotsService,
  ) {}

  private orchestratorOps: OrchestratorOpsRunner | null = null;

  /** HIVE-148: the MCP module registers its tool code here (runs cannot import it: no cycle). */
  registerOrchestratorOps(fn: OrchestratorOpsRunner): void {
    this.orchestratorOps = fn;
  }

  onModuleInit(): void {
    this.machines.onRequest((machineId, method, params) => this.handle(machineId, method, params));
    // F-16: server runs use the same tools and checks, in-process (machine = null)
    this.serverRunner.onRequest((_runId, method, params) => this.handle(null, method, params));
  }

  /** HIVE-60: user comments always in full; only the last agent comments in full, older ones as a one-line summary. */
  private compactComments(list: (Comment & { summary?: string | null })[]) {
    const keep = fullCommentIds(list);
    return list.map((c) =>
      keep.has(c.id)
        ? { author: c.authorName, body: c.body }
        : { id: c.id, author: c.authorName, summary: summaryOf(c) },
    );
  }

  async handle(machineId: string | null, method: string, params: unknown): Promise<unknown> {
    if (method === 'runs.sync' && machineId) {
      // HIVE-64: reconcile with the app's idea of its active runs
      const parsed = RunsSyncSchema.safeParse(params);
      if (!parsed.success) throw new BadRequestException('runIds fehlt');
      return { stale: await this.runs.staleOn(machineId, parsed.data.runIds) };
    }
    if (!isMethod(method)) throw new NotFoundException(`Unbekannte Methode ${method}`);
    const parsed = BoardToolSchemas[method].safeParse(params);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues.map((i) => i.message).join(', '));
    if (method === 'usage.report') {
      const d = parsed.data as { windows: RateWindows; note?: string | null };
      await this.queue.reportWindows(d.windows, d.note ?? null);
      return { ok: true };
    }
    const input = parsed.data as { runId: string };
    const run = await this.runs.runningOn(machineId, input.runId);
    if (method === 'run.finished') return this.finish(machineId, run, parsed.data as RunFinished);
    if (method === 'run.progress') {
      const w = (parsed.data as RunProgress).windows;
      if (w) await this.queue.reportWindows(w);
      await this.runs.progress(run, parsed.data as RunProgress);
      return { ok: true };
    }
    if (method === 'agents.file') {
      const { runId: _r, ...state } = parsed.data as AgentsFileState & { runId: string };
      await this.board.saveAgentsFile(run.projectId, state);
      return { ok: true };
    }
    if (method === 'ci.status' || method === 'ci.run_workflow' || method === 'ci.wait') {
      // HIVE-138: the access rule (role, own ticket branch, workflow) lives in GithubCiService; no token passes the tunnel
      const actor = {
        role: run.role,
        ticketKey: run.ticketId ? await this.runs.ticketKeyOf(run) : null,
        projectId: run.projectId,
      };
      if (method === 'ci.wait') return this.ciWait.start(actor, (parsed.data as unknown as { branch: string }).branch);
      if (method === 'ci.status') return this.ci.status(actor, (parsed.data as unknown as { branch: string }).branch);
      const w = parsed.data as unknown as { name: string; branch: string; explicit?: boolean };
      return this.ci.run(actor, w.name, w.branch, w.explicit);
    }
    // HIVE-208: the grant of the run's role decides (levels per area, single rights); unknown tools are denied
    const grant = resolveGrant(run.role);
    const op = isOrchestratorOp(method);
    const allowed = op ? mayUseOp(grant, method.slice('orch.'.length)) : mayUseTool(grant, method);
    if (!allowed) throw new ForbiddenException(`${method} ist für diese Rolle nicht erlaubt`);
    if (op) {
      // HIVE-148: the same code as the MCP connector, limited to the project of the run and to its grant
      if (!this.orchestratorOps) throw new ServiceUnavailableException('Orchestrator-Werkzeuge sind nicht bereit');
      return this.orchestratorOps(run.projectId, method.slice('orch.'.length), parsed.data as Record<string, unknown>, grant);
    }
    if (isProjectTool(method) || (!run.ticketId && DOC_READ_TOOLS.has(method))) return this.orchestrate(method, parsed.data, run);
    if (!run.ticketId) throw new ForbiddenException(`${method} ist ohne Ticket nicht erlaubt`);
    const key = await this.runs.ticketKeyOf(run);
    return this.dispatch(method, parsed.data, run, key);
  }

  /** HIVE-253: runs whose permission request the orchestrator approved; value = comment text of the answer */
  private readonly pendingGrants = new Map<string, string>();

  private async finish(machineId: string | null, run: RunRow, result: RunFinished) {
    const finished = await this.runs.finish(machineId, result);
    this.screens?.release(run.id);
    // HIVE-251: a run that failed or was stopped can no longer receive the answer: its questions expire
    if (run.ticketId && (result.status === 'failed' || result.status === 'stopped'))
      await this.board.expireQuestions(run.ticketId, 'run_ended', { role: run.role, since: run.createdAt }).catch(() => 0);
    // HIVE-23: hand-over comment; server runs have no worktree and send no checkpoint. Never blocks delivery.
    if (result.checkpoint && run.ticketId && result.status !== 'done') {
      try {
        const key = await this.runs.ticketKeyOf(run);
        const role = run.role as RunnableRole;
        const byUser = result.status === 'stopped' && (await this.board.projectById(run.projectId)).paused;
        await this.board.addComment(
          key,
          { role, name: ROLE_NAME[role] },
          handoverComment(result.status, result.error, result.checkpoint, byUser),
        );
      } catch {
        // the comment is a courtesy; the run result matters more
      }
    }
    // HIVE-159: loop brake; never blocks delivery
    if (run.ticketId && run.role !== 'orchestrator') {
      try {
        const config = await this.runs.configFor(run.projectId);
        const reason = await this.board.recordRunEnd(
          run.ticketId,
          { role: run.role, status: result.status, error: result.error, headSha: result.headSha },
          config.loopThreshold ?? DEFAULT_LOOP_THRESHOLD,
        );
        if (reason) {
          const role = run.role as RunnableRole;
          await this.board.addComment(
            await this.runs.ticketKeyOf(run),
            { role, name: ROLE_NAME[role] },
            `Angehalten: Schleife. ${reason} Klicke im Ticket auf „Fortsetzen“, wenn es weitergehen soll.`,
          );
        }
      } catch (e) {
        this.log.warn(`loop brake for run ${run.id} failed: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    // HIVE-25: budget stop → question "continue with more budget or abort"; without an answer the run stays waiting
    if (result.status === 'budget' && result.budget && run.ticketId) {
      try {
        const role = run.role as RunnableRole;
        const used = (finished.inputTokens ?? 0) + (finished.outputTokens ?? 0);
        await this.askHuman(
          await this.runs.ticketKeyOf(run),
          { role, name: ROLE_NAME[role] },
          budgetQuestion(result.budget, used),
          run.role,
        );
      } catch (e) {
        this.log.warn(`budget question for run ${run.id} failed: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    await this.runs.purgeActivity();
    if (result.status === 'waiting' || result.status === 'done') {
      await this.settleOrchestratorGrant(run).catch((e: unknown) =>
        this.log.warn(`orchestrator grant for run ${run.id} failed: ${e instanceof Error ? e.message : String(e)}`),
      );
    } else this.pendingGrants.delete(run.id);
    if (!run.ticketId) {
      // runs without a ticket work on the project chat (F-15)
      const text =
        result.status === 'done'
          ? result.reply?.trim() || 'Erledigt.'
          : result.status === 'limited'
            ? 'Das 5-Stunden-Limit ist erreicht. Ich antworte, sobald es wieder geht.'
            : result.status === 'failed'
              ? `Das hat nicht geklappt: ${result.error ?? 'unbekannter Fehler'}`
              : 'Abgebrochen.';
      await this.chat.add(run.projectId, 'orchestrator', text, run.id);
    }
    if (result.status === 'done') await this.queue.handOver(finished);
    if (result.windows) await this.queue.reportWindows(result.windows);
    if (result.status === 'limited') {
      const weekly = result.limitedWindow?.startsWith('seven_day');
      await this.queue.pause(result.resetsAt ?? Date.now() + 60 * 60_000, weekly ? 'weekly' : 'limit');
    }
    await this.queue.tick();
    return { ok: true };
  }

  /** F-15: the orchestrator works on the whole board of its project, never on files. */
  private async orchestrate(method: BoardToolMethod, input: unknown, run: RunRow): Promise<unknown> {
    if (DOC_READ_TOOLS.has(method)) return this.readDocs(method, input, run.projectId);
    const project = await this.board.projectById(run.projectId);
    const board = await this.board.board(project.key);
    const colByName = (name: string | undefined) => {
      const wanted = (name ?? '').trim().toLowerCase();
      // HIVE-22: the old name "Rückfrage" still finds the shared wait column
      const alias = wanted === LEGACY_WAIT_COLUMN_NAME.toLowerCase() ? WAIT_COLUMN_NAME.toLowerCase() : wanted;
      return board.columns.find((c) => c.name.toLowerCase() === wanted || c.name.toLowerCase() === alias);
    };
    switch (method) {
      case 'board.list_tickets': {
        const { column } = input as { column?: string };
        const col = column ? colByName(column) : undefined;
        if (column && !col) throw new NotFoundException(`Spalte „${column}“ gibt es nicht`);
        return board.tickets
          .filter((t) => !col || t.columnId === col.id)
          .map((t) => ({
            key: t.key,
            title: t.title,
            type: t.type,
            column: board.columns.find((c) => c.id === t.columnId)?.name,
            points: t.storyPoints,
          }));
      }
      case 'board.list_attachments': {
        const { ticket } = input as { ticket: string };
        return this.attachments.listForProject(run.projectId, ticket);
      }
      case 'board.read_ticket': {
        const { ticket, full } = input as { ticket: string; full?: boolean };
        const key = await this.ownTicketKey(run.projectId, ticket);
        const d = await this.board.ticketDetail(key);
        const last = d.comments.at(-1);
        return {
          key,
          title: d.ticket.title,
          column: board.columns.find((c) => c.id === d.ticket.columnId)?.name,
          priority: d.ticket.priority,
          storyPoints: d.ticket.storyPoints,
          assignedRole: d.ticket.assignedRole,
          acceptanceCriteria: acceptanceCriteria(d.ticket.description),
          ...(full
            ? { comments: d.comments.map((c) => ({ author: c.authorName, body: c.body })) }
            : { lastComment: last ? { author: last.authorName, body: last.body } : null }),
          commentCount: d.ticket.commentCount,
          attachments: { count: d.attachments.length, items: d.attachments.map((a) => ({ id: a.id, name: a.fileName })) },
        };
      }
      case 'board.edit_ticket': {
        const { runId: _r, ticket, ...changes } = input as { runId: string; ticket: string } & Record<string, unknown>;
        const key = await this.ownTicketKey(run.projectId, ticket);
        const parsed = UpdateTicketInputSchema.safeParse(changes);
        if (!parsed.success)
          throw new BadRequestException(
            parsed.error.issues.map((i) => (i.path.length ? `${i.path.join('.')}: ${i.message}` : i.message)).join(', '),
          );
        const updated = await this.board.updateTicket(key, parsed.data);
        return { ok: true, key, title: updated.title, changed: Object.keys(parsed.data) };
      }
      case 'board.create_tickets': {
        const { tickets: list } = input as {
          tickets: { title: string; description?: string; column?: string; points?: number; type?: 'story' | 'bug' }[];
        };
        const created: string[] = [];
        for (const t of list) {
          const col = colByName(t.column ?? 'Neu') ?? board.columns.find((c) => c.kind !== 'backlog')!;
          const ticket = await this.board.createTicket(project.key, {
            title: t.title,
            description: t.description,
            columnId: col.id,
            type: t.type ?? 'story',
            storyPoints: t.points as never,
          });
          created.push(`${ticket.key} (${col.name})`);
        }
        return { created };
      }
      case 'board.set_ticket_dependency': {
        const { ticket, blockedBy, remove } = input as { ticket: string; blockedBy: string; remove?: boolean };
        // the orchestrator only reaches tickets of its own project
        for (const k of [ticket, blockedBy])
          if ((await this.board.ticketByKey(k)).project.id !== run.projectId)
            throw new NotFoundException('Ticket nicht gefunden');
        const t = remove
          ? await this.board.removeDependency(ticket, blockedBy)
          : await this.board.addDependency(ticket, blockedBy);
        return { ticket: t.key, blockedBy: (t.blockedBy ?? []).map((b) => b.key) };
      }
      case 'board.start_agent': {
        const { ticket, role } = input as { ticket: string; role: RunnableRole };
        const { ticket: row } = await this.board.ticketByKey(await this.ownTicketKey(run.projectId, ticket));
        const queued = await this.runs.enqueue(row.id, role);
        await this.queue.tick();
        return { queued: !!queued };
      }
      default: {
        const { ticket } = input as { ticket: string };
        const { ticket: row } = await this.board.ticketByKey(await this.ownTicketKey(run.projectId, ticket));
        return { stopped: await this.runs.stopForTicket(row.id) };
      }
    }
  }

  /** Orchestrator tickets: only the own project; foreign tickets look like missing ones. */
  private async ownTicketKey(projectId: string, key: string): Promise<string> {
    const { ticket, project } = await this.board.ticketByKey(key);
    if (ticket.projectId !== projectId) throw new NotFoundException('Ticket nicht gefunden');
    return ticketKey(project.key, ticket.number);
  }

  /** Doc lookups for the orchestrator: project from the run, no board load, graph errors reported in German. */
  private async readDocs(method: BoardToolMethod, input: unknown, projectId: string): Promise<unknown> {
    try {
      if (method === 'docs.search') {
        const { query, limit } = input as { query: string; limit?: number };
        return await this.docs.search(projectId, query, limit);
      }
      if (method === 'docs.toc') return await this.docs.toc(projectId, (input as { depth?: number }).depth);
      const { id, offset } = input as { id: string; offset?: number };
      const r = await this.docs.expand(projectId, id, { offset });
      if (!r) throw new NotFoundException('Eintrag nicht gefunden');
      return r;
    } catch (e) {
      if (e instanceof NotFoundException || e instanceof BadRequestException) throw e;
      throw new ServiceUnavailableException(
        'Die Dokumentation ist gerade nicht erreichbar (Graph-Datenbank). Versuche es später erneut.',
      );
    }
  }

  /** Posts a question (or permission request) and moves the ticket to "Rückfrage"; the answer sends it back. */
  private async askHuman(
    key: string,
    author: { role: RunnableRole; name: string },
    question: AskUserInput,
    role: string,
    permission?: PermissionRequest,
    silent = false,
  ): Promise<string> {
    const { ticket } = await this.board.ticketByKey(key);
    const waitCol = await this.board.columnByName(ticket.projectId, WAIT_COLUMN_NAME);
    // after the answer the ticket goes back to the column that starts this role again (the developer's "Bereit",
    // not "In Arbeit", which starts nobody); boards without such a column keep the old place
    const back = (await this.board.columnForRole(ticket.projectId, role))?.id ?? ticket.columnId;
    // HIVE-251: at most one open question per ticket; the new one visibly replaces the old
    await this.board.expireQuestions(ticket.id, 'superseded');
    const asked = await this.board.addComment(key, author, question.title, {
      ...question,
      returnColumnId: back,
      ...(permission ? { permission } : {}),
    });
    if (waitCol && waitCol.id !== ticket.columnId)
      await this.board.moveTicket(key, { columnId: waitCol.id, position: 0 });
    // HIVE-22: the board says why the ticket waits; the answer (or any move out of the column) clears it again
    await this.board.setSystemTag(key, permission ? 'Freigabe' : 'Rückfrage', true);
    if (!silent)
      await this.notifications.create(
        'question',
        `${author.name} fragt: ${question.title}`,
        ticket.id,
        permission ? 'approval' : 'question',
      );
    return asked.id;
  }

  /**
   * HIVE-253: the orchestrator decides first. Returns true when it approved "Nur dieses Mal" (the ticket then goes
   * back to the agent); false = forwarded to the human. Every decision is a ticket comment.
   */
  private async orchestratorStage(
    key: string,
    author: { role: RunnableRole; name: string },
    run: RunRow,
    input: RequestPermissionInput,
  ): Promise<boolean> {
    const project = await this.board.projectById(run.projectId);
    if (!project.orchestratorApproval) return false;
    const detail = await this.board.ticketDetail(key);
    const repeats = detail.comments.filter((c) => c.question?.permission?.command === input.command).length;
    const verdict = orchestratorDecision(input.command);
    const approve = verdict.approve && repeats < ORCHESTRATOR_MAX_REPEATS;
    const reason = verdict.approve && !approve ? 'Derselbe Befehl wurde schon mehrfach freigegeben (Schleifenbremse)' : verdict.reason;
    const orch = { role: 'human' as const, name: 'Orchestrator' };
    if (!approve) {
      await this.board.addComment(key, orch, `Orchestrator: „${input.command}“ Nein, weitergeleitet an dich. ${reason}.`);
      return false;
    }
    // the question stays open and silent until the run ends (settleOrchestratorGrant): only then can the answer restart it
    await this.askHuman(key, author, permissionQuestion(input), run.role, { ...input, prefix: commandPrefix(input.command) }, true);
    this.pendingGrants.set(run.id, `Orchestrator: Ja. ${reason}.`);
    return true;
  }

  /** HIVE-253: the run that asked has ended; the orchestrator's "Nur dieses Mal" answer now sends the ticket back. */
  private async settleOrchestratorGrant(run: RunRow): Promise<void> {
    const note = this.pendingGrants.get(run.id);
    if (!note || !run.ticketId) return;
    this.pendingGrants.delete(run.id);
    const key = await this.runs.ticketKeyOf(run);
    const detail = await this.board.ticketDetail(key);
    const open = [...detail.comments].reverse().find((c) => c.question?.permission && !c.answers);
    if (!open) return;
    await this.board.answerQuestion(key, open.id, '', { decision: 'once' }, 'Orchestrator', note);
    await this.notifications.create('reply', `Vom Orchestrator freigegeben: ${open.question!.permission!.command}`, detail.ticket.id);
  }

  private async dispatch(method: BoardToolMethod, input: unknown, run: RunRow, key: string) {
    const author = { role: run.role as RunnableRole, name: ROLE_NAME[run.role as RunnableRole] };
    // doc graph (F-21/F-22): always scoped to the project of the run, never to anything the agent passes in
    switch (method) {
      case 'docs.search': {
        const { query, limit } = input as { query: string; limit?: number };
        return this.docs.search(run.projectId, query, limit);
      }
      case 'docs.expand': {
        const { id, offset } = input as { id: string; offset?: number };
        const r = await this.docs.expand(run.projectId, id, { offset });
        if (!r) throw new NotFoundException('Eintrag nicht gefunden');
        return r;
      }
      case 'docs.toc':
        return this.docs.toc(run.projectId, (input as { depth?: number }).depth);
      case 'docs.index':
        return this.docs.index(run.projectId, (input as { files: { path: string; content: string }[] }).files);
      case 'docs.record_decision': {
        const { runId: _r, ...decision } = input as RecordDecisionInput & { runId: string };
        const saved = await this.docs.recordDecision(run.projectId, key, decision);
        if (decision.fundamental) {
          const project = await this.board.projectById(run.projectId);
          const entry = `\n\n## Entscheidung (${key}): ${decision.title}\n${decision.summary}`;
          await this.board.updateProject(project.key, { projectDoc: (project.projectDoc + entry).slice(-40_000) });
        }
        return saved;
      }
      case 'board.get_ticket': {
        const d = await this.board.ticketDetail(key);
        return {
          key,
          title: d.ticket.title,
          description: d.ticket.description,
          type: d.ticket.type,
          storyPoints: d.ticket.storyPoints,
          comments: this.compactComments(d.comments),
          attachments: d.attachments.map((a) => a.fileName),
        };
      }
      case 'board.get_comment': {
        const { id } = input as { id: string };
        const d = await this.board.ticketDetail(key);
        const c = d.comments.find((x) => x.id === id);
        if (!c) throw new NotFoundException('Kommentar nicht gefunden');
        return { id: c.id, author: c.authorName, body: c.body };
      }
      case 'board.comment': {
        const { body, summary } = input as { body: string; summary?: string };
        await this.board.addComment(key, author, body, undefined, summary);
        return { ok: true };
      }
      case 'board.update_ticket': {
        const { title, description, type } = input as { title?: string; description?: string; type?: 'story' | 'bug' };
        await this.board.updateTicket(key, { title, description, type });
        return { ok: true };
      }
      case 'board.set_points': {
        const { points } = input as { points: number };
        await this.board.updateTicket(key, { storyPoints: points as never });
        return { ok: true };
      }
      case 'board.split_ticket': {
        const { tickets: items, epic } = input as SplitTicketInput;
        const { created } = await this.board.splitTicket(key, items, epic);
        return { ok: true, created, note: 'Aufgeteilt. Das Ursprungsticket bleibt als Klammer; verschiebe es nicht.' };
      }
      case 'board.move_status': {
        const { column } = input as { column: string };
        const { ticket } = await this.board.ticketByKey(key);
        const col = await this.board.columnByName(ticket.projectId, column);
        if (!col) throw new NotFoundException(`Spalte „${column}“ gibt es nicht`);
        if (!mayMoveTo(resolveGrant(run.role), col.name))
          throw new ForbiddenException(`Verschieben nach „${col.name}“ ist für diese Rolle nicht erlaubt`);
        // HIVE-251: a ticket with an open question stays where it is until the human answers
        if (col.id !== ticket.columnId && (await this.board.hasOpenQuestion(ticket.id)))
          throw new ConflictException(
            'Das Ticket hat eine offene Rückfrage und bleibt in seiner Spalte, bis sie beantwortet ist. Beende den Lauf.',
          );
        await this.board.moveTicket(key, { columnId: col.id, position: 0 });
        if (/test/i.test(col.name)) await this.notifications.create('ready', `${key} ist bereit zum Testen`, ticket.id);
        return { ok: true };
      }
      case 'board.set_dependency': {
        const { blockedBy, remove } = input as { blockedBy: string; remove?: boolean };
        if ((await this.board.ticketByKey(blockedBy)).project.id !== run.projectId)
          throw new NotFoundException('Ticket nicht gefunden');
        const t = remove
          ? await this.board.removeDependency(key, blockedBy)
          : await this.board.addDependency(key, blockedBy);
        return { ticket: t.key, blockedBy: (t.blockedBy ?? []).map((b) => b.key) };
      }
      case 'board.attach_file': {
        const f = input as { fileName: string; mimeType: string; dataBase64: string };
        const a = await this.attachments.add(key, {
          fileName: f.fileName,
          mimeType: f.mimeType,
          data: Buffer.from(f.dataBase64, 'base64'),
        });
        return { id: a.id, fileName: a.fileName };
      }
      case 'board.get_screenshot': {
        // HIVE-256: images are an exception for the designer only; the reload limit is enforced here
        if (run.role !== 'designer' || !this.screens) throw new ForbiddenException('get_screenshot ist nur für den Designer');
        const { name } = input as { name: string };
        return this.screens.reload(run.id, run.projectId, (await this.runs.configFor(run.projectId)).baseBranch, name);
      }
      case 'board.report_progress': {
        const { runId: _r, ...progress } = input as ReportProgressInput & { runId: string };
        await this.runs.reportProgress(run, progress);
        return { ok: true };
      }
      case 'board.ask_user': {
        const { runId: _r, ...question } = input as { runId: string; title: string; questions: never[] };
        await this.askHuman(key, author, question, run.role);
        return { ok: true, note: 'Frage gestellt. Beende den Lauf jetzt.' };
      }
      case 'board.request_permission': {
        const { command, reason } = input as RequestPermissionInput;
        const blocked = ungrantableReason(command);
        if (blocked) throw new BadRequestException(`${blocked}. Dafür gibt es keine Freigabe.`);
        if (await this.orchestratorStage(key, author, run, { command, reason }))
          return { ok: true, note: 'Der Orchestrator hat „Nur dieses Mal“ freigegeben. Beende den Lauf jetzt, der nächste Lauf darf den Befehl.' };
        const question = permissionQuestion({ command, reason });
        await this.askHuman(key, author, question, run.role, { command, reason, prefix: commandPrefix(command) });
        return { ok: true, note: 'Freigabe angefragt. Beende den Lauf jetzt.' };
      }
    }
  }
}
