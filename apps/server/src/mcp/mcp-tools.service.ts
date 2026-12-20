import { BadRequestException, ForbiddenException, Inject, Injectable, NotFoundException, type OnModuleInit } from '@nestjs/common';
import { AgentToolsService } from '../runs/tools.service';
import { AgentsService } from '../agents/agents.service';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lte } from 'drizzle-orm';
import { z } from 'zod';
import {
  AnswersSchema,
  BUDGET_QUESTION_ID,
  CACHE_WEIGHT,
  CONSUMPTION_DEFAULT_DAYS,
  TicketFieldsSchema,
  parseTicketUpdate,
  CONSUMPTION_MAX_TOP,
  CreateLibraryAgentInputSchema,
  SetAgentColumnsInputSchema,
  UpdateLibraryAgentInputSchema,
  ORCHESTRATOR_OPS,
  cacheOrUnknown,
  consumptionReport,
  isDoneColumn,
  COLUMN_PAGE_DEFAULT,
  COLUMN_PAGE_MAX,
  type ConsumptionRow,
  DailyBudgetActionSchema,
  UpdateAgentSettingsSchema,
  UpdateProjectInputSchema,
  PrioritySchema,
  RunnableRoleSchema,
  mayMoveTo,
  type PermissionGrant,
  StoryPointsSchema,
  TicketTypeSchema,
  type TicketType,
  type StoredQuestion,
  type Ticket,
} from '@ab/shared';
import { DB, type Db } from '../db/db';
import { agentRuns, boardColumns, comments, projects, tickets } from '../db/schema';
import { BoardService, projectAgentTarget } from '../board/board.service';
import { RunsService } from '../runs/runs.service';
import { RunControlService } from '../runs/run-control.service';
import { QueueService } from '../runs/queue.service';
import { ChatService } from '../runs/chat.service';
import type { McpPrincipal } from '../oauth/oauth.service';
import { ArchiveService } from '../board/archive.service';
import { MachinesService } from '../machines/machines.service';
import { MachineRpcError } from '../machines/machine-hub';
import { NotificationsService } from '../notifications/notifications.service';
import { DocsService } from '../docs/docs.service';
import { DocsRebuildService } from '../docs/docs-rebuild.service';
import { UpdateService } from '../update/update.service';
import { TokenService } from '../runner/token.service';
import { DesignService } from '../design/design.service';
import { GithubCiService } from '../github/github-ci.service';
import { TicketCodeService, codeSummary } from '../github/ticket-code.service';
import { CONFIG, type AppConfig } from '../config';
import { assertNoSecretInputs, connectorAuthor, describeChanges, historyText, redactSecrets } from './connector-base';
import { CREATE_PROJECT_ASK_RULE, ConnectorProjectsService } from './connector-projects.service';
import { AttachmentsService } from '../board/attachments.service';
import { SituationService } from '../situation/situation.service';

/** HIVE-148: the orchestrator calls the same tools with a principal limited to its project. */
type Who = McpPrincipal & { orchestrator?: boolean; grant?: PermissionGrant };
const NIL_UUID = '00000000-0000-0000-0000-000000000000';
const ACTIVE = new Set(['queued', 'running', 'waiting']);
const PROJECT_SETTING_KEYS = [
  'name', 'paused', 'machineId', 'repoPath', 'projectDoc', 'maxParallelAgents', 'minParallelAgents',
  'runLocation', 'reserveReviewSlot', 'orchestratorApproval', 'archiveAfterDays', 'dailyTokenBudget',
];
/** zod error → 400 with the rule's German message (same text as the UI) */
function parseOrThrow<S extends z.ZodTypeAny>(schema: S, value: unknown): z.infer<S> {
  const r = schema.safeParse(value);
  if (!r.success) throw new BadRequestException(r.error.issues.map((i) => i.message).join('; '));
  return r.data;
}
const text = (data: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(data) }] });
/** HIVE-242: rule for images; the connector shows the text to the model */
export const VIEW_IMAGE_DESCRIPTION =
  'Zeigt ein Bild-Anhang (PNG/JPG) eines Tickets, verkleinert. Regel: Bilder nur ansehen, wenn Sven es im Gespräch ausdrücklich erlaubt hat. Frage dafür im Gespräch nach; keine Rückfrage in Hivemind stellen. Bilder kosten viele Tokens.';
const projectArg = z.string().min(1).max(20).describe('Projekt-Key, z. B. HIVE');
const ticketArg = z.string().min(3).max(30).describe('Ticket-Key, z. B. HIVE-12');

/** M9-A: the Hivemind board as MCP tools, restricted to the projects the user allowed in the consent. */
@Injectable()
export class McpToolsService implements OnModuleInit {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly board: BoardService,
    private readonly runs: RunsService,
    private readonly control: RunControlService,
    private readonly queue: QueueService,
    private readonly chat: ChatService,
    private readonly archive: ArchiveService,
    private readonly machines: MachinesService,
    private readonly notifications: NotificationsService,
    private readonly docs: DocsService,
    private readonly rebuilder: DocsRebuildService,
    private readonly updates: UpdateService,
    private readonly claudeToken: TokenService,
    private readonly design: DesignService,
    private readonly ci: GithubCiService,
    private readonly code: TicketCodeService,
    @Inject(CONFIG) private readonly config: AppConfig,
    private readonly agentTools: AgentToolsService,
    private readonly connectorProjects: ConnectorProjectsService,
    private readonly attachments: AttachmentsService,
    private readonly situation: SituationService,
    private readonly agents: AgentsService,
  ) {}

  /** HIVE-242: the situation picture (236b) for the principal's projects, as lines of text. */
  private async situationText(who: McpPrincipal) {
    const s = await this.situation.situation();
    let rows = s.tickets;
    if (who.projectIds !== null) {
      const keys = (await this.board.listProjects()).filter((p) => this.allowed(who, p.id)).map((p) => p.key);
      rows = rows.filter((r) => keys.some((k) => r.key.startsWith(`${k}-`)));
    }
    return { ...s, tickets: rows.map((r) => r.line) };
  }

  onModuleInit(): void {
    this.agentTools.registerOrchestratorOps((projectId, name, args, grant) => this.orchestratorOp(projectId, name, args, grant));
  }

  /**
   * HIVE-148: runs one connector tool for the orchestrator of a project: same code as the MCP tool, principal
   * limited to this project. Only tools of ORCHESTRATOR_OPS (no delete, no update, no settings).
   */
  async orchestratorOp(
    projectId: string,
    name: string,
    args: Record<string, unknown>,
    grant: PermissionGrant,
  ): Promise<unknown> {
    if (!Object.hasOwn(ORCHESTRATOR_OPS, name)) throw new NotFoundException(`Unbekanntes Werkzeug ${name}`);
    const who: Who = { grantId: 'orchestrator', userId: NIL_UUID, projectIds: [projectId], orchestrator: true, grant };
    const handlers = new Map<string, (a: never) => Promise<unknown>>();
    this.server(who, handlers);
    const { runId: _r, ...rest } = args;
    const project = await this.board.projectById(projectId);
    return handlers.get(name)!({ project: project.key, ...rest } as never);
  }

  /** A fresh server per request (stateless transport); every tool checks the principal's project list. */
  server(who: Who, collect?: Map<string, (a: never) => Promise<unknown>>): McpServer {
    const s = new McpServer({ name: 'hivemind', version: '1.0.0' });
    const tool = <T extends z.ZodRawShape>(
      name: string,
      description: string,
      shape: T,
      run: (a: z.objectOutputType<T, z.ZodTypeAny>) => Promise<unknown>,
      readOnly = false,
    ) => {
      // HIVE-244: no tool takes secrets; outputs show secrets only as set / not set
      assertNoSecretInputs(name, shape);
      const safe = async (a: z.objectOutputType<T, z.ZodTypeAny>) => redactSecrets(await run(a));
      collect?.set(name, safe as never);
      return s.registerTool(
        name,
        { description, inputSchema: shape, annotations: { readOnlyHint: readOnly, destructiveHint: false } },
        (async (a: z.objectOutputType<T, z.ZodTypeAny>) => text(await safe(a))) as never,
      );
    };

    tool('list_projects', 'Alle Projekte mit Anzahl offener Tickets und offener Rückfragen.', {}, () => this.listProjects(who), true);
    // HIVE-138: same access rule as for agents (GithubCiService.checkCiAccess), here as orchestrator: any branch
    tool(
      'ci_status',
      'CI-Läufe eines Branches: Name, Status, Ergebnis, Zeitpunkt, bei Fehler der fehlgeschlagene Schritt und die Fehlermeldungen (Testname, Datei:Zeile, Text; begrenzt) des neuesten roten Laufs.',
      { project: projectArg, branch: z.string().min(1).max(200) },
      async (a) => this.ci.status(await this.ciActor(who, a.project), a.branch),
      true,
    );
    tool(
      'run_workflow',
      'Startet einen GitHub-Workflow per workflow_dispatch auf einem Branch. Name „Läufe wiederholen“ wiederholt die fehlgeschlagenen Jobs des neuesten fehlgeschlagenen Laufs. „Release“ nur mit explicit=true auf ausdrückliche Anweisung des Nutzers.',
      {
        project: projectArg,
        name: z.string().min(1).max(100),
        branch: z.string().min(1).max(200),
        explicit: z.boolean().optional(),
        inputs: z.record(z.string()).optional().describe('workflow_dispatch-Eingaben als flaches Objekt aus Text, z. B. {"bump":"patch"}'),
      },
      async (a) => this.ci.run(await this.ciActor(who, a.project), a.name, a.branch, a.explicit, a.inputs),
    );
    tool(
      'get_board',
      'Spalten eines Projekts mit ihren Tickets (Key, Titel, Punkte, Tags, Agentenstatus). Optional nur Tickets mit allen genannten Tags.',
      { project: projectArg, tags: z.array(z.string().max(24)).max(10).optional() },
      (a) => this.getBoard(who, a.project, a.tags ?? []),
      true,
    );
    tool(
      'get_column',
      'Tickets einer Spalte seitenweise als Kurzzeilen mit Gesamtzahl (Standard 20, Maximum 50 pro Seite).',
      {
        project: projectArg,
        column: z.string().min(1).max(40),
        offset: z.number().int().min(0).optional(),
        limit: z.number().int().min(1).max(COLUMN_PAGE_MAX).optional(),
      },
      (a) => this.getColumn(who, a.project, a.column, a.offset ?? 0, a.limit ?? COLUMN_PAGE_DEFAULT),
      true,
    );
    tool(
      'get_situation',
      'Lagebild in einem Aufruf: Rahmen (Pause, Maschinen, Versionen, CI, Budgets), alle Tickets mit Abweichungen als Kurzzeilen, Fertig/Backlog nur als Zahl.',
      {},
      () => this.situationText(who),
      true,
    );
    // HIVE-242: image content, not JSON; never available to the orchestrator (not in ORCHESTRATOR_OPS, not collected)
    s.registerTool(
      'view_image',
      { description: VIEW_IMAGE_DESCRIPTION, inputSchema: { ticket: ticketArg, attachment: z.string().min(1).max(80).describe('Anhang-ID') }, annotations: { readOnlyHint: true, destructiveHint: false } },
      (async (a: { ticket: string; attachment: string }) => {
        await this.ticket(who, a.ticket);
        const img = await this.attachments.image(a.ticket, a.attachment);
        return { content: [{ type: 'image' as const, data: img.data.toString('base64'), mimeType: img.mimeType }] };
      }) as never,
    );
    tool(
      'get_ticket',
      'Ein Ticket. Standard: Kurzfassung mit letztem Kommentar und offener Rückfrage. full=true: alle letzten Kommentare.',
      { ticket: ticketArg, full: z.boolean().optional() },
      (a) => this.getTicket(who, a.ticket, a.full ?? false),
      true,
    );
    tool(
      'create_ticket',
      'Legt ein Ticket an. Ohne Spalte landet es in der ersten Spalte (dort startet der Consultant).',
      {
        project: projectArg,
        title: z.string().trim().min(1).max(200),
        description: z.string().max(50_000).optional(),
        column: z.string().max(40).optional().describe('Spaltenname, z. B. Bereit'),
        priority: PrioritySchema.optional().describe('1 dringend … 4 niedrig'),
        storyPoints: StoryPointsSchema.optional(),
        type: TicketTypeSchema.optional().describe('story (Standard) oder bug'),
      },
      (a) => this.createTicket(who, a),
    );
    tool(
      'update_ticket',
      'Ändert Titel, Beschreibung, Typ (story/bug), Priorität, Storypunkte oder Tags (ersetzt die eigenen Tags; Systemtags setzt nur das Board).',
      {
        ticket: ticketArg,
        // HIVE-244: same fields and rules as the UI (TicketFieldsSchema)
        ...TicketFieldsSchema.pick({ type: true, tags: true, title: true, description: true, priority: true, storyPoints: true }).partial().shape,
      },
      async ({ ticket, ...fields }) => {
        const { ticket: before } = await this.ticket(who, ticket);
        const input = parseTicketUpdate(fields);
        const changes = describeChanges(before, input);
        const updated = await this.board.updateTicket(ticket, input);
        if (changes.length) await this.board.addComment(ticket, connectorAuthor(who), historyText(changes));
        return brief(updated);
      },
    );
    tool(
      'move_ticket',
      'Verschiebt ein Ticket in eine Spalte (per Name). Spalten mit Agent starten ihn dabei.',
      { ticket: ticketArg, column: z.string().min(1).max(40), position: z.number().int().min(0).optional() },
      async (a) => {
        const { project, ticket } = await this.ticket(who, a.ticket);
        const col = await this.column(project.id, a.column);
        // HIVE-208: a grant limits the target columns (the human's connector has none)
        if (who.grant && !mayMoveTo(who.grant, col.name))
          throw new Error(`Verschieben nach „${col.name}“ ist nicht erlaubt`);
        const [from] = await this.db.select().from(boardColumns).where(eq(boardColumns.id, ticket.columnId));
        const moved = await this.board.moveTicket(a.ticket, { columnId: col.id, position: a.position ?? 0 });
        const changes = describeChanges({ Spalte: from?.name }, { Spalte: col.name });
        if (changes.length) await this.board.addComment(a.ticket, connectorAuthor(who), historyText(changes));
        return brief(moved);
      },
    );
    tool(
      'set_dependency',
      'Setzt oder entfernt „blockiert durch“: Das Ticket startet erst, wenn der Vorgänger fertig und gemergt ist. Gleiches Projekt, keine Zyklen.',
      { ticket: ticketArg, blockedBy: ticketArg, remove: z.boolean().optional() },
      async (a) => {
        await this.ticket(who, a.ticket);
        await this.ticket(who, a.blockedBy);
        const t = a.remove
          ? await this.board.removeDependency(a.ticket, a.blockedBy)
          : await this.board.addDependency(a.ticket, a.blockedBy);
        return { ticket: t.key, blockedBy: t.blockedBy };
      },
    );
    tool('comment_ticket', 'Schreibt einen Kommentar ans Ticket.', { ticket: ticketArg, text: z.string().trim().min(1).max(20_000) }, async (a) => {
      await this.ticket(who, a.ticket);
      const c = await this.board.addComment(a.ticket, connectorAuthor(who), a.text);
      return { id: c.id };
    });
    tool(
      'list_open_questions',
      'Offene Rückfragen der Agenten (über alle erlaubten Projekte oder ein Projekt), mit Fragen und Antwortmöglichkeiten.',
      { project: projectArg.optional() },
      (a) => this.openQuestions(who, a.project),
      true,
    );
    tool(
      'answer_question',
      'Beantwortet die offene Rückfrage eines Tickets. answers: Frage-id → Wert (single/select/text) oder Liste (multi). Der Agent macht danach weiter.',
      { ticket: ticketArg, answers: AnswersSchema },
      (a) => this.answer(who, a.ticket, a.answers),
    );
    tool(
      'start_agent',
      'Startet einen Agenten für ein Ticket (consultant verfeinert, developer setzt um).',
      { ticket: ticketArg, role: RunnableRoleSchema },
      async (a) => {
        await this.ticket(who, a.ticket);
        return this.control.start(a.ticket, a.role);
      },
    );
    tool(
      'resume_ticket',
      'Hebt die Schleifenbremse eines Tickets auf (wie „Fortsetzen“ im Ticket): Zähler zurück, der Agent der Spalte startet wieder. Vorher die Ursache der Schleife beheben.',
      { ticket: ticketArg },
      async (a) => {
        await this.ticket(who, a.ticket);
        const t = await this.board.resumeLoop(a.ticket);
        return { key: t.key, resumed: true };
      },
    );
    tool('stop_agent', 'Stoppt den laufenden oder wartenden Agenten eines Tickets.', { ticket: ticketArg }, async (a) => {
      await this.ticket(who, a.ticket);
      const active = (await this.runs.forTicket(a.ticket)).filter((r) => ACTIVE.has(r.status));
      for (const r of active) await this.control.stop(r.id);
      return { stopped: active.length };
    });
    tool(
      'get_consumption',
      `Verbrauch eines Zeitraums (UTC-Tage): Summe neu/Cache/gewichtet (Cache × ${CACHE_WEIGHT}), teuerste Tickets (top, max. ${CONSUMPTION_MAX_TOP}), je Rolle, je Tag, Token je Storypunkt (gesamt und je Tag). Läufe ohne Cache-Wert zählen als unbekannt.`,
      {
        from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe(`YYYY-MM-DD, Standard ${CONSUMPTION_DEFAULT_DAYS} Tage vor to`),
        to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('YYYY-MM-DD, Standard heute'),
        project: projectArg.optional(),
        top: z.number().int().min(1).max(CONSUMPTION_MAX_TOP).optional().describe('Anzahl teuerster Tickets, Standard 5'),
      },
      (a) => this.consumption(who, a),
      true,
    );
    tool(
      'list_runs',
      'Woran die Agenten gerade arbeiten: laufende und wartende Läufe mit Ticket, Rolle, Laufzeit, Tokens, aktuellem Schritt und Wartegrund.',
      { project: projectArg.optional() },
      async (a) => {
        if (a.project) await this.project(who, a.project);
        const list = (await this.control.overview(a.project)).filter((r) => this.allowed(who, r.projectId));
        return list.map((r) => ({
          ticket: r.ticketKey,
          title: r.ticketTitle,
          role: r.role,
          status: r.status,
          machine: r.machineName,
          startedAt: r.startedAt,
          step: r.live?.step ?? null,
          turns: r.live?.turns ?? 0,
          tokens: r.live ? { neu: r.live.inputTokens + r.live.outputTokens, cache: r.live.cacheTokens } : null,
          waitReason: r.waitReason,
          queueRank: r.queueRank,
          queueReason: r.queueReason,
          live: r.live ?? null, // HIVE-51: incl. live.progress (percent, doing, next)
        }));
      },
      true,
    );
    tool(
      'get_run_activity',
      'Protokoll des letzten Laufs eines Tickets (oder mit runId eines früheren Laufs; die Protokolle der letzten 5 Läufe bleiben erhalten): was der Agent gesagt, gelesen, geändert und ausgeführt hat. detail=true liefert auch Diffs und Ausgaben (gekürzt).',
      {
        ticket: ticketArg,
        last: z.number().int().min(1).max(200).optional(),
        detail: z.boolean().optional(),
        runId: z.string().optional(),
      },
      async (a) => {
        await this.ticket(who, a.ticket);
        const all = await this.runs.forTicket(a.ticket);
        const run = a.runId ? all.find((r) => r.id === a.runId) : all[0];
        if (a.runId && !run) throw new Error('Lauf nicht gefunden: Die runId gehört zu keinem Lauf dieses Tickets');
        if (!run) return { run: null, entries: [] };
        const entries = (await this.runs.activity(run.id, 0, 2000)).slice(-(a.last ?? 40));
        return {
          run: { role: run.role, status: run.status, startedAt: run.startedAt, finishedAt: run.finishedAt, step: run.live?.step ?? null },
          entries: entries.map((e) => ({
            at: e.at,
            kind: e.kind,
            text: e.summary,
            ...(a.detail && e.detail ? { detail: e.detail } : {}),
            ...(e.ok === false ? { ok: false } : {}),
          })),
        };
      },
      true,
    );
    tool(
      'list_stalled_tickets',
      'Tickets im Stillstand: in einer Agenten-Spalte seit 15 Min ohne Lauf und ohne Wartegrund (nicht geparkt). Mit Key, Spalte, Dauer, letztem Lauf und letztem Kommentar.',
      { project: projectArg },
      async (a) => {
        await this.project(who, a.project);
        return (await this.control.stalled(a.project)).map((s) => ({
          ticket: s.ticket,
          title: s.title,
          column: s.column,
          since: s.since,
          minutes: s.minutes,
          lastRun: s.lastRun,
          lastComment: s.lastComment,
        }));
      },
      true,
    );
    tool(
      'queue_state',
      'Warteschlange: laufende und wartende Agenten, Pause (5h-Limit, Wochenlimit, Wochenbudget, Tagesbudget, Update), 5h-/Wochen-Auslastung, Wochenobergrenze und Tagesbudget mit Übersteuerung.',
      {},
      () => this.queue.state(),
      true,
    );
    tool(
      'set_daily_budget',
      'Tagesbudget der Agenten übersteuern: today_off (heute aus), raise (heute um percent Prozentpunkte anheben), reset (Übersteuerung zurücknehmen), disable/enable (Funktion ganz aus/an). Übersteuerungen gelten nur heute und werden im Verlauf vermerkt.',
      { action: z.enum(['today_off', 'raise', 'reset', 'disable', 'enable']), percent: z.number().min(0.5).max(100).optional() },
      (a) => this.queue.dailyOverride(DailyBudgetActionSchema.parse(a)),
    );
    tool(
      'set_weekly_budget',
      'Wochenobergrenze der Agenten setzen (value 1–100 Prozent). scope: permanent (dauerhaft) oder until_reset (bis zum nächsten Wochen-Reset, danach gilt wieder der vorherige Wert). Eine Pause wegen Wochenbudget wird sofort neu bewertet; laufende Agenten werden nie abgebrochen. Antwort: alter und neuer Wert, Gültigkeit. Wird im Verlauf vermerkt.',
      { value: z.number().int().min(1).max(100), scope: z.enum(['permanent', 'until_reset']) },
      (a) => this.queue.setWeeklyCap(a, who.orchestrator ? 'Orchestrator' : 'Connector'),
    );
    tool(
      'set_server_settings',
      'Server-Einstellungen setzen (ohne Geheimnisse): weeklyCap (value 1–100, scope permanent oder until_reset, wie set_weekly_budget) und autoUpdate (true/false). Tokens, Passwörter und Adressen sind nicht setzbar. Jede Änderung wird im Verlauf vermerkt. Antwort: alter und neuer Wert.',
      {
        weeklyCap: z.object({ value: z.number().int().min(1).max(100), scope: z.enum(['permanent', 'until_reset']) }).optional(),
        autoUpdate: z.boolean().optional(),
      },
      async (a) => {
        if (a.weeklyCap === undefined && a.autoUpdate === undefined) {
          throw new BadRequestException('Mindestens eine Einstellung angeben: weeklyCap oder autoUpdate');
        }
        const actor = 'Connector'; // the orchestrator has no access to this tool
        const result: Record<string, unknown> = {};
        if (a.weeklyCap) result.weeklyCap = await this.queue.setWeeklyCap(a.weeklyCap, actor);
        if (a.autoUpdate !== undefined) {
          const previous = await this.updates.autoUpdateEnabled();
          await this.updates.setAutoUpdate(a.autoUpdate);
          await this.notifications.create(
            'limit',
            `Auto-Update von ${previous ? 'an' : 'aus'} auf ${a.autoUpdate ? 'an' : 'aus'} gesetzt (${actor}, ${new Date().toISOString()})`,
            null,
          );
          result.autoUpdate = { previous, value: a.autoUpdate };
        }
        return result;
      },
    );
    tool(
      'ask_orchestrator',
      'Schreibt in den Orchestrator-Chat eines Projekts. Die Antwort kommt später, lesen mit read_orchestrator_chat.',
      { project: projectArg, message: z.string().trim().min(1).max(20_000) },
      async (a) => {
        await this.project(who, a.project);
        const msg = await this.chat.send(a.message, a.project);
        await this.queue.tick();
        return { id: msg.id };
      },
    );
    tool(
      'read_orchestrator_chat',
      'Die letzten Nachrichten im Orchestrator-Chat und ob er gerade arbeitet.',
      { project: projectArg, limit: z.number().int().min(1).max(100).optional() },
      async (a) => {
        const project = await this.project(who, a.project);
        const state = await this.chat.state();
        return {
          busy: state.busy,
          // HIVE-210: the chat is server-wide; a connector sees only the messages of the project it may access
          messages: state.messages
            .filter((m) => m.projectId === project.id)
            .slice(-(a.limit ?? 20)).map((m) => ({ role: m.role, text: m.body, at: m.createdAt })),
        };
      },
      true,
    );
    // ---------- board operation (allowed: run the board; not allowed: tokens and configuration) ----------
    tool(
      'get_project',
      'Stand eines Projekts: pausiert, Limit paralleler Agenten, Ausführungsort, Rechner, Projektdokument. Keine Tokens.',
      { project: projectArg },
      async (a) => {
        const p = await this.project(who, a.project);
        const machine = p.machineId ? (await this.machines.list()).find((m) => m.id === p.machineId) : undefined;
        return {
          key: p.key,
          name: p.name,
          paused: p.paused,
          maxParallelAgents: p.maxParallelAgents,
          minParallelAgents: p.minParallelAgents,
          effectiveAgents: projectAgentTarget(p).count,
          runLocation: p.runLocation,
          machine: machine ? { name: machine.name, online: machine.online, appVersion: machine.appVersion } : null,
          projectDoc: p.projectDoc,
          // HIVE-105: state of the design area (file count, last sync, reason of a failure)
          design: await this.design.status(p.key),
        };
      },
      true,
    );
    // HIVE-245: create and change projects (same rules as the UI; the repo on GitHub is never created here)
    const fields = {
      description: z.string().max(40_000).optional().describe('Projektdokument (Beschreibung)'),
      baseBranch: z.string().max(200).optional().describe('Basis-Branch, z. B. main'),
      githubAccountId: z.string().nullable().optional().describe('GitHub-Konto (id)'),
      githubRepo: z.string().nullable().optional().describe('Repository als owner/name'),
      machine: z.string().max(80).nullable().optional().describe('Rechnername'),
      repoPath: z.string().max(500).nullable().optional().describe('Ordner auf dem Rechner'),
      runLocation: z.enum(['machine', 'server']).optional().describe('Laufort'),
      paused: z.boolean().optional(),
      maxParallelAgents: z.number().optional().describe('1 bis 8'),
    };
    tool(
      'project_setup_info',
      'Hilfsdaten für die Nachfrage vor dem Anlegen: existiert das Repository (githubRepo) im GitHub-Konto (githubAccountId), welche Rechner sind online und welche Ordner sind dort belegt.',
      { githubAccountId: z.string().optional(), githubRepo: z.string().optional() },
      (a) => this.connectorProjects.setupInfo(a),
      true,
    );
    tool('create_project', `Legt ein Projekt an. ${CREATE_PROJECT_ASK_RULE}`, { name: z.string(), key: z.string(), ...fields }, async (a) => {
      if (who.orchestrator || who.projectIds !== null) throw new ForbiddenException('Projekte anlegen darf nur der Nutzer mit Zugriff auf alle Projekte');
      return this.connectorProjects.create(a);
    });
    tool(
      'update_project',
      'Ändert Name, Projektdokument, Basis-Branch, GitHub-Konto/Repository, Rechner, Ordner, Laufort oder Pause eines Projekts. Das Kürzel bleibt.',
      { project: projectArg, name: z.string().optional(), ...fields },
      async ({ project, ...a }) => {
        const p = await this.project(who, project);
        return this.connectorProjects.update(p.key, a);
      },
    );
    tool('pause_project', 'Hält ein Projekt an (keine neuen Agenten) oder setzt es fort. Laufende Agenten laufen weiter.', { project: projectArg, paused: z.boolean() }, async (a) => {
      const p = await this.project(who, a.project);
      await this.board.updateProject(p.key, { paused: a.paused });
      if (!a.paused) await this.queue.tick();
      return { project: p.key, paused: a.paused };
    });
    tool(
      'pause_all',
      'Alle anhalten (z. B. vor einem Deploy): pausiert das Projekt und stoppt alle laufenden Agenten mit Zwischenstand (WIP-Commit auf den Ticket-Branch, Übergabe-Kommentar; Server-Läufe haben keinen Worktree und starten beim Fortsetzen neu). Sie bleiben angehalten, bis resume_all läuft.',
      { project: projectArg },
      async (a) => {
        const p = await this.project(who, a.project);
        return { project: p.key, ...(await this.control.pauseProject(p.key)) };
      },
    );
    tool(
      'resume_all',
      'Fortsetzen nach pause_all: hebt die Projekt-Pause auf und reiht die angehaltenen Läufe wieder ein (gleicher Worktree, Übergabe-Kommentar als Kontext).',
      { project: projectArg },
      async (a) => {
        const p = await this.project(who, a.project);
        return { project: p.key, ...(await this.control.resumeProject(p.key)) };
      },
    );
    tool(
      'set_parallel_agents',
      'Wie viele Agenten eines Projekts gleichzeitig arbeiten dürfen: Max (count, 1 bis 8) und optional Min (min, ≤ Max). Ohne min folgt Min dem Max, solange beide gleich sind.',
      { project: projectArg, count: z.number().int().min(1).max(8), min: z.number().int().min(1).max(8).optional() },
      async (a) => {
        const p = await this.project(who, a.project);
        const saved = await this.board.updateProject(p.key, {
          maxParallelAgents: a.count,
          ...(a.min !== undefined ? { minParallelAgents: a.min } : {}),
        });
        await this.queue.tick();
        return { project: p.key, maxParallelAgents: saved.maxParallelAgents, minParallelAgents: saved.minParallelAgents };
      },
    );
    tool(
      'set_agent_override',
      'Übersteuert die aktuelle Agentenzahl eines Projekts (zwischen Min und Max) bis zum Ende des Tages. count weglassen hebt die Übersteuerung auf.',
      { project: projectArg, count: z.number().int().min(1).max(8).optional() },
      async (a) => {
        const p = await this.project(who, a.project);
        const saved = await this.board.setAgentOverride(p.key, a.count ?? null);
        await this.queue.tick();
        return { project: p.key, effectiveAgents: saved.effectiveAgents, overridden: saved.agentsOverridden };
      },
    );
    tool(
      'update_project_settings',
      `Projekteinstellungen setzen (gleiche Prüfregeln wie die Oberfläche). settings darf enthalten: ${PROJECT_SETTING_KEYS.join(', ')}. Allgemein: name, paused, projectDoc, archiveAfterDays; Ordner/Rechner: machineId, repoPath, runLocation; Agenten: minParallelAgents, maxParallelAgents, reserveReviewSlot; Budget: dailyTokenBudget (null = aus). Wird im Verlauf vermerkt.`,
      { project: projectArg, settings: z.record(z.unknown()) },
      async (a) => {
        const p = await this.project(who, a.project);
        const unknown = Object.keys(a.settings).filter((k) => !PROJECT_SETTING_KEYS.includes(k));
        if (unknown.length) throw new BadRequestException(`Unbekannte Einstellung: ${unknown.join(', ')}`);
        const patch = parseOrThrow(UpdateProjectInputSchema, a.settings);
        const saved = await this.board.updateProject(p.key, patch);
        await this.queue.tick();
        await this.noteSettings(p.key, Object.keys(patch));
        return { project: p.key, changed: Object.keys(patch), settings: Object.fromEntries(Object.keys(patch).map((k) => [k, (saved as Record<string, unknown>)[k]])) };
      },
    );
    tool(
      'update_agent_settings',
      'Einstellungen je Agentenrolle (orchestrator, consultant, developer, reviewer, designer) setzen, auch Design: enabled, runLocation, triggerColumn, maxTurns, maxTokensPerTicket (Token-Budget pro Ticket), reservedSlots, maxSlots. Gleiche Prüfregeln wie die Oberfläche. Wird im Verlauf vermerkt.',
      { project: projectArg, roles: z.record(z.record(z.unknown())) },
      async (a) => {
        const p = await this.project(who, a.project);
        const input = parseOrThrow(UpdateAgentSettingsSchema, { roles: a.roles });
        const saved = await this.board.updateAgentSettings(p.key, input);
        await this.noteSettings(p.key, Object.keys(input.roles).map((r) => `agent.${r}`));
        return { project: p.key, ...saved };
      },
    );
    tool('create_column', 'Neue Spalte am Ende des Boards (ohne Agent).', { project: projectArg, name: z.string().trim().min(1).max(40) }, async (a) => {
      const p = await this.project(who, a.project);
      const c = await this.board.createColumn(p.key, { name: a.name });
      return { name: c.name, position: c.position };
    });
    tool(
      'update_column',
      'Spalte umbenennen, verschieben (Position ab 0), Warteschlangen-Priorität (höher = zuerst) und Agentenlimit der Spalte (1-8, null = nur Projektlimit) setzen.',
      {
        project: projectArg,
        column: z.string().min(1).max(40),
        name: z.string().trim().min(1).max(40).optional(),
        position: z.number().int().min(0).optional(),
        queuePriority: z.number().int().min(0).max(1000).optional(),
        agentLimit: z.number().int().min(1).max(8).nullable().optional(),
      },
      async (a) => {
        const p = await this.project(who, a.project);
        const col = await this.column(p.id, a.column);
        if (a.name === undefined && a.position === undefined && a.queuePriority === undefined && a.agentLimit === undefined) throw new Error('Nichts zu ändern');
        const cols = await this.board.updateColumn(col.id, {
          ...(a.name ? { name: a.name } : {}),
          ...(a.position !== undefined ? { position: a.position } : {}),
          ...(a.queuePriority !== undefined ? { queuePriority: a.queuePriority } : {}),
          ...(a.agentLimit !== undefined ? { agentLimit: a.agentLimit } : {}),
        });
        await this.queue.tick();
        return cols.map((c) => c.name);
      },
    );
    // HIVE-247: agent library. Not in ORCHESTRATOR_OPS, so agents and the orchestrator can never change agent configuration.
    const agentId = z.string().uuid().describe('Agent-ID');
    const libraryAdmin = () => {
      if (who.projectIds !== null) throw new ForbiddenException('Agenten gelten für alle Projekte; dafür braucht der Connector Zugriff auf alle Projekte');
    };
    tool(
      'create_agent',
      'Legt einen Agenten in der Bibliothek an (Grundprompt, Modell-Regel, Berechtigungen, Laufort, Plätze reserviert/höchstens).',
      CreateLibraryAgentInputSchema.shape,
      async (a) => {
        libraryAdmin();
        return this.agents.create(CreateLibraryAgentInputSchema.parse(a));
      },
    );
    tool(
      'update_agent',
      'Ändert einen Agenten der Bibliothek (nur die übergebenen Felder). Ein geänderter Grundprompt wird eine neue Version.',
      { id: agentId, ...UpdateLibraryAgentInputSchema.shape },
      async ({ id, ...patch }) => {
        libraryAdmin();
        return this.agents.update(id, UpdateLibraryAgentInputSchema.parse(patch));
      },
    );
    tool('duplicate_agent', 'Dupliziert einen Agenten (neuer Name, eigene Prompt-Historie, keine Projektverknüpfungen).', { id: agentId }, async (a) => {
      libraryAdmin();
      return this.agents.duplicate(a.id);
    });
    tool(
      'set_agent_columns',
      'Ersetzt die Spaltenzuordnung eines Agenten in einem Projekt (Spaltenname/-id plus Spaltenprompt). Der Agent muss mit dem Projekt verknüpft sein.',
      {
        project: projectArg,
        agent: agentId,
        columns: z.array(z.object({ column: z.string().min(1).max(40), prompt: z.string().optional() })),
      },
      async (a) => {
        const p = await this.project(who, a.project);
        const columns = [];
        for (const c of a.columns) columns.push({ columnId: (await this.column(p.id, c.column)).id, prompt: c.prompt ?? '' });
        const parsed = SetAgentColumnsInputSchema.parse({ columns });
        return this.agents.setColumns(p.key, a.agent, parsed.columns);
      },
    );
    tool('delete_column', 'Löscht eine leere Spalte.', { project: projectArg, column: z.string().min(1).max(40) }, async (a) => {
      const p = await this.project(who, a.project);
      await this.board.deleteColumn((await this.column(p.id, a.column)).id);
      return { deleted: a.column };
    });
    s.registerTool(
      'delete_ticket',
      {
        description: 'Löscht ein Ticket endgültig (mit Kommentaren und Anhängen). Ein laufender Agent wird gestoppt. Nur auf ausdrücklichen Wunsch.',
        inputSchema: { ticket: ticketArg },
        annotations: { destructiveHint: true },
      },
      (async (a: { ticket: string }) => {
        await this.ticket(who, a.ticket);
        await this.board.deleteTicket(a.ticket);
        return text({ deleted: a.ticket });
      }) as never,
    );
    tool('restore_ticket', 'Holt ein archiviertes Ticket zurück aufs Board.', { ticket: ticketArg }, async (a) => {
      await this.ticket(who, a.ticket);
      return brief(await this.archive.restore(a.ticket));
    });
    tool(
      'search_tickets',
      'Sucht Tickets eines Projekts nach Text (Titel, Beschreibung), auch im Archiv.',
      { project: projectArg, query: z.string().trim().min(1).max(200), scope: z.enum(['all', 'active', 'archived']).optional() },
      async (a) => {
        const p = await this.project(who, a.project);
        return (await this.archive.search(p.key, a.query, a.scope ?? 'all', 30)).map((t) => ({ ...brief(t), archived: !!t.archivedAt }));
      },
      true,
    );
    tool(
      'list_machines',
      'Verbundene Rechner: Name, online, App-Version, zuletzt gesehen. Keine Tokens.',
      {},
      async () =>
        (await this.machines.list())
          .filter((m) => !m.revokedAt)
          .map((m) => ({ name: m.name, online: m.online, appVersion: m.appVersion, lastSeenAt: m.lastSeenAt })),
      true,
    );
    tool(
      'versions',
      'Laufende Versionen: Server (installiert, neuestes Release, Update verfügbar) und App-Version jedes Rechners. Prüft das neueste Release frisch.',
      {},
      async () => {
        const s = await this.updates.check();
        const machines = (await this.machines.list()).filter((m) => !m.revokedAt);
        return {
          server: { current: s.current, latest: s.latest, updateAvailable: s.updateAvailable, checkError: s.error },
          machines: machines.map((m) => ({
            name: m.name,
            online: m.online,
            appVersion: m.appVersion,
            upToDate: m.appVersion !== null && s.latest !== null ? m.appVersion === s.latest : null,
            lastSeenAt: m.lastSeenAt,
          })),
        };
      },
      true,
    );
    tool(
      'server_settings',
      'Einstellungen des Servers (nur lesen): Version, Adressen, Update, Neo4j, Agenten-Konfiguration je Projekt. Von Tokens und Passwörtern nur, ob sie gesetzt sind.',
      {},
      async () => {
        const c = this.config;
        const update = await this.updates.status();
        const projects = (await this.board.listProjects()).filter((p) => this.allowed(who, p.id));
        return {
          version: c.version,
          env: c.env,
          publicUrl: c.publicUrl ?? null,
          cookieSecure: c.cookieSecure,
          dataDir: c.dataDir,
          update: { repo: c.updateRepo, trigger: c.updateTrigger, webhookConfigured: update.webhookConfigured },
          neo4j: c.neo4j ? { url: c.neo4j.url, user: c.neo4j.user, passwordSet: true } : { passwordSet: false },
          databaseConfigured: Boolean(c.databaseUrl),
          appSecretSet: Boolean(c.appSecret),
          claudeTokenSet: (await this.claudeToken.status()).present,
          projects: await Promise.all(
            projects.map(async (p) => ({ key: p.key, agentConfig: await this.runs.configFor(p.id) })),
          ),
        };
      },
      true,
    );
    tool(
      'machine_info',
      'Fragt einen Rechner direkt (per Name): App-Version, System, Einstellungen der App und die letzten Protokollzeilen (log.tail, log.errors). Vom Maschinen-Token nur, ob er gesetzt ist. Ist der Rechner offline oder die App abgestürzt, kommt stattdessen das auf dem Server gespeicherte Protokoll (storedLog), falls die App-Option „Protokoll an den Server senden“ an ist.',
      { machine: z.string().min(1).max(80) },
      async (a) => {
        const m = (await this.machines.list()).find((x) => x.name.toLowerCase() === a.machine.trim().toLowerCase() && !x.revokedAt);
        if (!m) throw new NotFoundException(`Rechner „${a.machine}“ gibt es nicht`);
        try {
          return { name: m.name, ...(await this.machines.info(m.id)) };
        } catch (e) {
          if (!(e instanceof MachineRpcError)) throw e;
          return { name: m.name, online: false, reason: e.message, storedLog: await this.machines.storedLog(m.id, 60) };
        }
      },
      true,
    );
    tool(
      'update_app',
      'Startet das Update der Windows-App auf einem Rechner (per Name). Nur wenn dort Auto-Update an ist und kein Agent läuft; installiert still und startet die App neu.',
      { machine: z.string().min(1).max(80) },
      async (a) => {
        const m = (await this.machines.list()).find((x) => x.name.toLowerCase() === a.machine.trim().toLowerCase() && !x.revokedAt);
        if (!m) throw new NotFoundException(`Rechner „${a.machine}“ gibt es nicht`);
        return { machine: m.name, ...(await this.machines.updateApp(m.id)) };
      },
    );
    tool(
      'set_machine_settings',
      'Setzt Einstellungen der App auf genau einem Rechner (per Name): logToServer („Protokoll an den Server senden“) und/oder autostart. Der Rechner muss online sein. Jede Änderung wird im Verlauf vermerkt. Antwort: neue Werte.',
      { machine: z.string().min(1).max(80), logToServer: z.boolean().optional(), autostart: z.boolean().optional() },
      async (a) => {
        const m = (await this.machines.list()).find((x) => x.name.toLowerCase() === a.machine.trim().toLowerCase() && !x.revokedAt);
        if (!m) throw new NotFoundException(`Rechner „${a.machine}“ gibt es nicht`);
        const { machine: _name, ...settings } = a;
        return { machine: m.name, ...(await this.machines.setSettings(m.id, settings, 'Connector')) };
      },
    );
    tool(
      'update_server',
      'Aktualisiert den Server jetzt, wenn Auto-Update an ist: sucht das neueste Release, pausiert neue Starts und löst den Update-Webhook aus, sobald kein Agent mehr läuft. Ergebnis: off, current, waiting, triggered oder failed.',
      {},
      async () => ({ outcome: await this.updates.autoTick() }),
    );
    tool('ping_machine', 'Prüft die Verbindung zu einem Rechner (per Name).', { machine: z.string().min(1).max(80) }, async (a) => {
      const m = (await this.machines.list()).find((x) => x.name.toLowerCase() === a.machine.trim().toLowerCase() && !x.revokedAt);
      if (!m) throw new NotFoundException(`Rechner „${a.machine}“ gibt es nicht`);
      return this.machines.ping(m.id);
    });
    tool(
      'list_notifications',
      'Benachrichtigungen (Rückfragen, fertige Tickets, Fehler, Limit), neueste zuerst.',
      { unreadOnly: z.boolean().optional() },
      async (a) => {
        const keys = new Set((await this.board.listProjects()).filter((p) => this.allowed(who, p.id)).map((p) => p.key));
        return (await this.notifications.list(50))
          .filter((n) => (!a.unreadOnly || !n.read) && (n.projectKey === null || keys.has(n.projectKey)))
          .map((n) => ({ id: n.id, kind: n.kind, title: n.title, ticket: n.ticketKey, at: n.createdAt, read: n.read }));
      },
      true,
    );
    tool('mark_notifications_read', 'Markiert Benachrichtigungen als gelesen (ohne ids: alle).', { ids: z.array(z.string().uuid()).max(100).optional() }, async (a) => {
      await this.notifications.markRead(a.ids ?? 'all');
      return { ok: true };
    });
    tool('search_docs', 'Sucht in der Projektdoku und den festgehaltenen Entscheidungen.', { project: projectArg, query: z.string().trim().min(1).max(300) }, async (a) => {
      const p = await this.project(who, a.project);
      return this.docs.search(p.id, a.query);
    }, true);
    tool('expand_doc', 'Details zu einem Treffer aus search_docs. Text höchstens 1500 Zeichen pro Aufruf: bei truncated=true mit offset=nextOffset weiterlesen; children listet Unterabschnitte.', { project: projectArg, id: z.string().min(1).max(200), offset: z.number().int().min(0).optional() }, async (a) => {
      const p = await this.project(who, a.project);
      const node = await this.docs.expand(p.id, a.id, { offset: a.offset });
      if (!node) throw new NotFoundException('Eintrag nicht gefunden');
      return node;
    }, true);
    tool(
      'doc_toc',
      'Inhaltsverzeichnis der Projektdoku als Themenbaum (Thema, Unterthema, Eintrag) mit Anzahl Einträge; depth 1-4 (Standard 2).',
      { project: projectArg, depth: z.number().int().min(1).max(4).optional() },
      async (a) => {
        const p = await this.project(who, a.project);
        return this.docs.toc(p.id, a.depth);
      },
      true,
    );
    tool(
      'rebuild_docs',
      'Baut die Projekt-Doku im Wissensgraph neu auf: alle Tickets in „Fertig“ und im Archiv plus Repo-Doku (liest der Rechner des Projekts; ist er offline, bleibt der Lauf wartend). Läuft schon ein Aufbau, liefert der Aufruf dessen Fortschritt.',
      { project: projectArg },
      async (a) => {
        const p = await this.project(who, a.project);
        return this.rebuilder.start(p.id);
      },
    );
    return s;
  }

  // ---------- access ----------
  private allowed(who: McpPrincipal, projectId: string): boolean {
    return who.projectIds === null || who.projectIds.includes(projectId);
  }

  private async project(who: McpPrincipal, key: string) {
    const p = await this.board.projectByKey(key.toUpperCase());
    if (!this.allowed(who, p.id)) throw new ForbiddenException(`Kein Zugriff auf ${p.key}`);
    return p;
  }

  /** HIVE-246: settings changes through the connector show up in the history (notifications). */
  private async noteSettings(key: string, fields: string[]) {
    await this.notifications.create(
      'limit',
      `Projekteinstellungen ${key} geändert: ${fields.join(', ')} (Connector,${new Date().toISOString()})`,
      null,
    );
  }

  private async ciActor(who: McpPrincipal, key: string) {
    return { role: 'orchestrator', ticketKey: null, projectId: (await this.project(who, key)).id };
  }

  private async ticket(who: McpPrincipal, key: string) {
    const found = await this.board.ticketByKey(key);
    if (!this.allowed(who, found.project.id)) throw new ForbiddenException(`Kein Zugriff auf ${found.project.key}`);
    return found;
  }

  private async column(projectId: string, name: string) {
    const cols = await this.db.select().from(boardColumns).where(eq(boardColumns.projectId, projectId));
    const col = await this.board.columnByName(projectId, name); // HIVE-22: also finds the old "Rückfrage"
    if (!col) throw new NotFoundException(`Spalte „${name}“ gibt es nicht. Vorhanden: ${cols.map((c) => c.name).join(', ')}`);
    return col;
  }

  // ---------- tools ----------
  private async listProjects(who: McpPrincipal) {
    const list = (await this.board.listProjects()).filter((p) => this.allowed(who, p.id));
    const questions = await this.openQuestions(who);
    const result = [];
    for (const p of list) {
      const b = await this.board.board(p.key);
      result.push({
        key: p.key,
        name: p.name,
        tickets: b.tickets.length + Object.values(b.hidden!).reduce((n, x) => n + x, 0),
        openQuestions: questions.filter((q) => q.project === p.key).length,
      });
    }
    return result;
  }

  private async getBoard(who: McpPrincipal, key: string, tagList: string[]) {
    const p = await this.project(who, key);
    const b = await this.board.board(p.key, tagList);
    const state = new Map((await this.runs.activeForProject(p.id)).map((r) => [r.ticketId, `${r.role}: ${r.status}`]));
    return {
      project: p.key,
      columns: b.columns.map((c) => {
        const inCol = b.tickets.filter((t) => t.columnId === c.id);
        const more = b.hidden?.[c.id] ?? 0;
        // HIVE-240: "Fertig" only as a number; the tickets come page by page via get_column
        if (isDoneColumn(c.name)) {
          return {
            name: c.name,
            agent: c.triggerRole,
            count: inCol.length + more,
            hint: `Tickets mit get_column (column "${c.name}", offset, limit) seitenweise abrufen.`,
            tickets: [],
          };
        }
        return {
          name: c.name,
          agent: c.triggerRole,
          more,
          tickets: inCol.map((t) => ({ ...brief(t), agent: state.get(t.id) ?? null, blockedBy: blockerList(t.blockedBy) })),
        };
      }),
    };
  }

  /** HIVE-240: one column page by page; one short line per ticket (max 160 characters). */
  private async getColumn(who: McpPrincipal, key: string, column: string, offset: number, limit: number) {
    const p = await this.project(who, key);
    const col = await this.board.columnByName(p.id, column);
    if (!col) throw new NotFoundException(`Spalte ${column} gibt es nicht`);
    const all = await this.db
      .select({ id: tickets.id })
      .from(tickets)
      .where(and(eq(tickets.columnId, col.id), isNull(tickets.archivedAt)));
    const page = await this.board.columnTickets(col.id, offset, limit);
    return {
      project: p.key,
      column: col.name,
      total: all.length,
      offset,
      limit,
      tickets: page.map((t) => columnLine(t)),
    };
  }

  private async getTicket(who: McpPrincipal, key: string, full: boolean) {
    await this.ticket(who, key);
    const d = await this.board.ticketDetail(key);
    const [col] = await this.db.select().from(boardColumns).where(eq(boardColumns.id, d.ticket.columnId));
    const open = await this.openQuestionOf(d.ticket.id);
    const shown = full ? d.comments : d.comments.slice(-1);
    // HIVE-195: branch, GitHub links and commit summary; GitHub trouble never breaks get_ticket
    const code = await this.code.forTicket(key);
    return {
      ...brief(d.ticket),
      branch: code.branch,
      links: code.links,
      commits: codeSummary(code),
      column: col?.name,
      blockedBy: blockerList(d.ticket.blockedBy),
      blocks: blockerList(d.ticket.blocks),
      priority: d.ticket.priority,
      description: d.ticket.description,
      commentCount: d.ticket.commentCount,
      comments: shown.map((c) => ({ by: c.authorName, role: c.authorRole, text: c.body, at: c.createdAt })),
      openQuestion: open ? { title: open.question.title, questions: open.question.questions } : null,
      attachments: d.attachments.map((a) => a.fileName),
      ...this.runUsage(await this.runs.forTicket(key)),
    };
  }

  /** HIVE-234: per run new/cache tokens, turns and weighted figure; `cacheTokens` null = unknown (old run); sum over all runs */
  private runUsage(list: { role: string; status: string; inputTokens: number; outputTokens: number; cacheTokens: number; turns: number }[]) {
    const mapped = list.map((r) => {
      const neu = r.inputTokens + r.outputTokens;
      const cache = cacheOrUnknown(r.cacheTokens, r.turns, neu);
      return {
        role: r.role,
        status: r.status,
        tokens: neu,
        neueTokens: neu,
        cacheTokens: cache,
        turns: r.turns,
        gewichtet: Math.round((neu + (cache ?? 0) * CACHE_WEIGHT) * 10) / 10,
      };
    });
    const sum = (f: (r: (typeof mapped)[number]) => number) => mapped.reduce((s, r) => s + f(r), 0);
    return {
      runs: mapped.slice(0, 5),
      usage: {
        runs: mapped.length,
        neueTokens: sum((r) => r.neueTokens),
        cacheTokens: sum((r) => r.cacheTokens ?? 0),
        turns: sum((r) => r.turns),
        gewichtet: Math.round(sum((r) => r.gewichtet) * 10) / 10,
        unknownCacheRuns: mapped.filter((r) => r.cacheTokens === null).length,
      },
    };
  }

  /** HIVE-234: consumption of a period (UTC days), optionally one project; only projects the principal may see */
  private async consumption(who: McpPrincipal, a: { from?: string; to?: string; project?: string; top?: number }) {
    const project = a.project ? await this.project(who, a.project) : null;
    const to = a.to ? new Date(`${a.to}T23:59:59.999Z`) : new Date();
    const from = a.from ? new Date(`${a.from}T00:00:00.000Z`) : new Date(to.getTime() - CONSUMPTION_DEFAULT_DAYS * 86_400_000);
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from > to) throw new BadRequestException('Zeitraum ungültig: from und to als YYYY-MM-DD, from vor to');
    const list = await this.db
      .select({
        projectId: agentRuns.projectId,
        projectKey: projects.key,
        number: tickets.number,
        title: tickets.title,
        points: tickets.storyPoints,
        role: agentRuns.role,
        at: agentRuns.createdAt,
        input: agentRuns.inputTokens,
        output: agentRuns.outputTokens,
        cache: agentRuns.cacheTokens,
        turns: agentRuns.turns,
      })
      .from(agentRuns)
      .innerJoin(projects, eq(projects.id, agentRuns.projectId))
      .leftJoin(tickets, eq(tickets.id, agentRuns.ticketId))
      .where(and(gte(agentRuns.createdAt, from), lte(agentRuns.createdAt, to), project ? eq(agentRuns.projectId, project.id) : undefined));
    const rows: ConsumptionRow[] = list
      .filter((r) => this.allowed(who, r.projectId))
      .map((r) => ({
        ticketKey: r.number === null ? null : `${r.projectKey}-${r.number}`,
        title: r.title ?? '',
        points: r.points ?? null,
        role: r.role,
        day: r.at.toISOString().slice(0, 10),
        input: r.input,
        output: r.output,
        cache: cacheOrUnknown(r.cache, r.turns, r.input + r.output),
        turns: r.turns,
      }));
    return { project: project?.key ?? null, ...consumptionReport(rows, { from: from.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10), top: a.top }) };
  }

  private async createTicket(
    who: McpPrincipal,
    a: {
      project: string;
      title: string;
      description?: string;
      column?: string;
      priority?: number;
      storyPoints?: number;
      type?: TicketType;
    },
  ) {
    const p = await this.project(who, a.project);
    const columnId = a.column ? (await this.column(p.id, a.column)).id : undefined;
    const t = await this.board.createTicket(p.key, {
      title: a.title,
      description: a.description ?? '',
      columnId,
      type: a.type ?? 'story',
      priority: a.priority ?? 2,
      storyPoints: (a.storyPoints ?? null) as Ticket['storyPoints'],
    });
    return brief(t);
  }

  private async openQuestions(who: McpPrincipal, projectKey?: string) {
    const scope = projectKey ? [(await this.project(who, projectKey)).id] : who.projectIds;
    if (scope && scope.length === 0) return [];
    const rows = await this.db
      .select({ c: comments, number: tickets.number, title: tickets.title, key: projects.key })
      .from(comments)
      .innerJoin(tickets, eq(tickets.id, comments.ticketId))
      .innerJoin(projects, eq(projects.id, tickets.projectId))
      .where(
        and(
          isNotNull(comments.question),
          isNull(comments.answers),
          isNull(tickets.archivedAt),
          scope ? inArray(projects.id, scope) : undefined,
        ),
      )
      .orderBy(asc(comments.createdAt));
    return rows.map((r) => {
      const q = r.c.question as StoredQuestion;
      return {
        project: r.key,
        ticket: `${r.key}-${r.number}`,
        ticketTitle: r.title,
        askedBy: r.c.authorName,
        askedAt: r.c.createdAt.toISOString(),
        title: q.title,
        questions: q.questions,
      };
    });
  }

  private async answer(who: Who, key: string, answers: z.infer<typeof AnswersSchema>) {
    const { ticket } = await this.ticket(who, key);
    const open = await this.openQuestionOf(ticket.id);
    if (!open) throw new NotFoundException(`${key} hat keine offene Rückfrage`);
    // HIVE-148: approvals (shell commands) and budget decisions are the user's; the orchestrator never gives them
    if (who.orchestrator && (open.question.permission || open.question.questions[0]?.id === BUDGET_QUESTION_ID))
      throw new ForbiddenException('Freigaben und Budget-Entscheidungen trifft nur der Nutzer, nicht der Orchestrator');
    await this.board.answerQuestion(key, open.id, who.userId, answers, who.orchestrator ? 'Orchestrator' : undefined);
    return { answered: true };
  }

  private async openQuestionOf(ticketId: string) {
    const [row] = await this.db
      .select({ id: comments.id, question: comments.question })
      .from(comments)
      .where(and(eq(comments.ticketId, ticketId), isNotNull(comments.question), isNull(comments.answers)))
      .orderBy(desc(comments.createdAt))
      .limit(1);
    return row ? { id: row.id, question: row.question as StoredQuestion } : null;
  }
}

/** HIVE-181: predecessors/dependents as key, title, column (and done flag) */
function blockerList(list: Ticket['blockedBy']) {
  // board.withBlockers always fills both lists for tickets from board/ticketDetail
  return list!.map((b) => ({ key: b.key, title: b.title, column: b.column, done: b.done }));
}

export const COLUMN_LINE_MAX = 160;
export function columnLine(t: Pick<Ticket, 'key' | 'title' | 'storyPoints'>): string {
  const pts = t.storyPoints ? ` (${t.storyPoints} SP)` : '';
  const head = `${t.key}${pts}: `;
  const room = COLUMN_LINE_MAX - head.length;
  const title = t.title.replace(/\s+/g, ' ');
  return head + (title.length > room ? `${title.slice(0, room - 1)}…` : title);
}

function brief(t: Ticket) {
  return { key: t.key, title: t.title, type: t.type, points: t.storyPoints, tags: t.tags, systemTags: t.systemTags };
}
