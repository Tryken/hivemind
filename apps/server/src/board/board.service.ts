import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
  type OnModuleInit,
} from '@nestjs/common';
import type { z } from 'zod';
import { EXPIRED_KEY, expiredQuestionText, isExpiredAnswer, type ExpiryReason } from './question-expiry';
import { and, asc, count, desc, eq, gt, gte, inArray, isNull, lt, ne, or, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { alias } from 'drizzle-orm/pg-core';
import { buildInbox, type OpenQuestionRow } from './inbox.logic';
import {
  INBOX_REVIEW_COLUMN_NAME,
  LOOP_TAG,
  type Inbox,
  SPLIT_MAX,
  SPLIT_MIN,
  splitDependencyError,
  type SplitTicketItem,
  BOARD_PAGE_SIZE,
  COMMENT_PAGE_SIZE,
  answersAsText,
  BUDGET_QUESTION_ID,
  budgetDecision,
  commandPrefix,
  isPersistentGrantable,
  narrowLegacyCommands,
  DEFAULT_AGENT_CONFIG,
  configSources,
  mergeAgentConfig,
  resolveAgentConfig,
  StoredAgentsFileSchema,
  SETTINGS_ROLES,
  slotReservationError,
  roleRunsOnServer,
  type AgentSettings,
  type SettingsRole,
  type UpdateAgentSettings,
  type AgentsFileState,
  type AgentRole,
  type Answers,
  type StoredQuestion,
  DEFAULT_COLUMNS,
  readyBlocker,
  applyBugTemplate,
  bugDescription,
  parseCriteria,
  type ReportBugInput,
  type ReportBugResult,
  type SetAcceptanceInput,
  LEGACY_WAIT_COLUMN_NAME,
  WAIT_COLUMN_NAME,
  isWaitColumnName,
  type SystemTag,
  isDoneColumn,
  openBlockers,
  parseTicketFiles,
  fileListsOverlap,
  parseTicketKey,
  type TicketBlocker,
  type TicketUsage,
  ticketKey,
  ticketBranch,
  ticketTokenBudget,
  type Board,
  type Column,
  type Comment,
  type CreateColumnInput,
  type CreateCommentInput,
  type CreateProjectInput,
  type CreateTicketInput,
  type MoveTicketInput,
  type Project,
  type Ticket,
  type TicketDetail,
  type UpdateColumnInput,
  type UpdateProjectInput,
  type ProjectSettings,
  type UpdateTicketInput,
  type Attachment,
  type ModelSettings,
  type ModelSettingsSchema,
  COMMENT_DELETE_DENIAL_TEXT,
  COMMENT_UNDO_MS,
  CONNECTOR_AUTHOR,
  commentDeleteDenial,
  type TargetAgents,
  targetAgentCount,
} from '@ab/shared';
import { DB, type Db } from '../db/db';
import {
  agentRuns,
  attachments,
  boardColumns,
  comments,
  epics,
  machines,
  projects,
  serverSettings,
  ticketDependencies,
  tickets,
  users,
} from '../db/schema';
import { EventsService } from '../events/events.service';

type ProjectRow = typeof projects.$inferSelect;
type ColumnRow = typeof boardColumns.$inferSelect;
type TicketRow = typeof tickets.$inferSelect;
type CommentRow = typeof comments.$inferSelect;

/** HIVE-77: day boundary = server local date */
export const dayKey = (at: Date = new Date()): string =>
  `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`;

/** HIVE-77: current agent count of a project (override of today, else automatic; without budget data = max). */
export function projectAgentTarget(p: ProjectRow, at: Date = new Date()): TargetAgents {
  const override = p.overrideParallelAgents !== null && p.overrideDay === dayKey(at) ? p.overrideParallelAgents : null;
  const min = p.minParallelAgents ?? p.maxParallelAgents;
  const base = targetAgentCount({ min, max: p.maxParallelAgents, override });
  const s = p.dailyTokenBudget ? agentState.get(p.id) : undefined;
  if (base.overridden || !s || s.day !== dayKey(at)) return base;
  const count = Math.min(p.maxParallelAgents, Math.max(min, s.count));
  return { count, overridden: false, throttleReason: count < p.maxParallelAgents ? s.reason : null };
}

/** HIVE-77: the count only changes once per step window (hysteresis; the scheduler pass runs every 10 s). */
export const AGENT_STEP_MS = 15 * 60_000;
const agentState = new Map<string, { count: number; reason: string | null; at: number; day: string }>();

/**
 * HIVE-77: one automatic adjustment: today's token use against the daily budget vs. the elapsed part of the day,
 * at most one step per window. Without a budget (or with an override) nothing is stored and the count is max/override.
 */
export function adjustAgentTarget(p: ProjectRow, at: Date, usedTokens: number, waiting: number): TargetAgents {
  const cur = projectAgentTarget(p, at);
  if (cur.overridden || !p.dailyTokenBudget) {
    agentState.delete(p.id);
    return cur;
  }
  const s = agentState.get(p.id);
  const day = dayKey(at);
  const fresh = s !== undefined && s.day === day;
  if (fresh && at.getTime() - s.at < AGENT_STEP_MS) return cur;
  const midnight = new Date(at);
  midnight.setHours(0, 0, 0, 0);
  const t = targetAgentCount({
    min: p.minParallelAgents ?? p.maxParallelAgents,
    max: p.maxParallelAgents,
    current: fresh ? cur.count : null,
    usage: { used: usedTokens / p.dailyTokenBudget, elapsed: (at.getTime() - midnight.getTime()) / 86_400_000 },
    waiting,
  });
  agentState.set(p.id, { count: t.count, reason: t.throttleReason, at: at.getTime(), day });
  return t;
}

/** tests */
export const resetAgentState = (): void => agentState.clear();

export const toProject = (p: ProjectRow): Project => ({
  id: p.id,
  key: p.key,
  name: p.name,
  paused: p.paused,
  pausedAt: p.pausedAt ? p.pausedAt.toISOString() : null,
  machineId: p.machineId,
  repoPath: p.repoPath,
  maxParallelAgents: p.maxParallelAgents,
  minParallelAgents: p.minParallelAgents,
  dailyTokenBudget: p.dailyTokenBudget,
  effectiveAgents: projectAgentTarget(p).count,
  agentsOverridden: projectAgentTarget(p).overridden,
  throttleReason: projectAgentTarget(p).throttleReason,
  runLocation: p.runLocation === 'server' ? 'server' : 'local',
  reserveReviewSlot: p.reserveReviewSlot,
  orchestratorApproval: p.orchestratorApproval,
  archiveAfterDays: p.archiveAfterDays,
  githubAccountId: p.githubAccountId,
  githubRepo: p.githubRepo,
  githubBaseBranch: p.githubBaseBranch,
  createdAt: p.createdAt.toISOString(),
});
const toColumn = (c: ColumnRow): Column => ({
  id: c.id,
  projectId: c.projectId,
  name: c.name,
  position: c.position,
  triggerRole: c.triggerRole,
  queuePriority: c.queuePriority,
  agentLimit: c.agentLimit,
  kind: c.kind === 'backlog' ? 'backlog' : 'normal',
});
export const toTicket = (t: TicketRow, projectKey: string, commentCount: number): Ticket => ({
  id: t.id,
  projectId: t.projectId,
  key: ticketKey(projectKey, t.number),
  number: t.number,
  columnId: t.columnId,
  position: t.position,
  title: t.title,
  description: t.description,
  type: t.type,
  priority: t.priority,
  storyPoints: t.storyPoints as Ticket['storyPoints'],
  assignedRole: t.assignedRole,
  commentCount,
  tags: t.tags,
  systemTags: t.systemTags,
  loopReason: t.loopReason ?? null,
  loopSha: t.loopSha ?? null,
  loopSince: t.loopSince?.toISOString() ?? null,
  createdAt: t.createdAt.toISOString(),
  updatedAt: t.updatedAt.toISOString(),
  doneAt: t.doneAt?.toISOString() ?? null,
  archivedAt: t.archivedAt?.toISOString() ?? null,
  parentId: t.parentId ?? null,
  epicId: t.epicId ?? null,
  acceptance: t.acceptance ?? {},
});
export const toComment = (c: CommentRow): Comment => ({
  id: c.id,
  ticketId: c.ticketId,
  authorRole: c.authorRole,
  authorName: c.authorName,
  // HIVE-153: removed comments never leave the server with their text
  body: c.deletedAt ? '' : c.body,
  summary: c.deletedAt ? null : c.summary,
  question: c.deletedAt ? null : ((c.question as StoredQuestion | null) ?? null),
  answers: c.deletedAt ? null : ((c.answers as Answers | null) ?? null),
  deletedAt: c.deletedAt?.toISOString() ?? null,
  deletedBy: c.deletedAt ? c.deletedBy : null,
  createdAt: c.createdAt.toISOString(),
});

export const toAttachment = (a: typeof attachments.$inferSelect): Attachment => ({
  id: a.id,
  ticketId: a.ticketId,
  fileName: a.fileName,
  mimeType: a.mimeType,
  sizeBytes: a.sizeBytes,
  hasThumbnail: a.thumbPath != null,
  createdAt: a.createdAt.toISOString(),
});

// Qualified by hand: drizzle drops table prefixes in single-table selects, which would bind `id` to the subquery.
const commentCount = sql<number>`(select count(*)::int from comments c where c.ticket_id = "tickets"."id")`;

/** F-01, F-03, F-04: projects, dynamic columns, tickets with positions, human comments. Emits live events. */
@Injectable()
export class BoardService implements OnModuleInit {
  private readonly log = new Logger(BoardService.name);

  async onModuleInit(): Promise<void> {
    await this.narrowLegacyApprovals().catch((err: unknown) =>
      this.log.error(`Freigaben konnten nicht eingeengt werden: ${err instanceof Error ? err.message : String(err)}`),
    );
  }

  /** HIVE-63: one-word approvals ("pnpm") shrink to the command that was requested, or are removed (logged). */
  async narrowLegacyApprovals(): Promise<void> {
    const rows = await this.db.select({ id: projects.id, key: projects.key, agentConfig: projects.agentConfig }).from(projects);
    for (const p of rows) {
      const stored = (p.agentConfig ?? null) as Record<string, { commands?: string[] }> | null;
      if (!stored) continue;
      let changed = false;
      let requested: string[] | null = null;
      const next: Record<string, unknown> = { ...stored };
      for (const role of ['developer', 'reviewer', 'designer'] as const) {
        const cmds = stored[role]?.commands;
        if (!cmds?.some((c) => !c.trim().includes(' '))) continue;
        requested ??= await this.approvedCommands(p.id);
        const r = narrowLegacyCommands(cmds, requested);
        next[role] = { ...stored[role], commands: r.commands };
        changed = true;
        for (const [from, to] of Object.entries(r.narrowed))
          this.log.warn(`Projekt ${p.key}: Freigabe „${from}“ (${role}) eingeengt auf ${to.map((t) => `„${t}“`).join(', ')}`);
        for (const from of r.removed) this.log.warn(`Projekt ${p.key}: Freigabe „${from}“ (${role}) entfernt, ursprünglicher Befehl unbekannt`);
      }
      if (changed) await this.db.update(projects).set({ agentConfig: next }).where(eq(projects.id, p.id));
    }
  }

  /** Commands the human once approved with the old "Erlauben" in this project. */
  private async approvedCommands(projectId: string): Promise<string[]> {
    const rows = await this.db
      .select({ question: comments.question, answers: comments.answers })
      .from(comments)
      .innerJoin(tickets, eq(tickets.id, comments.ticketId))
      .where(and(eq(tickets.projectId, projectId), sql`${comments.question} is not null`));
    return rows
      .filter((r) => (r.answers as Answers | null)?.decision === 'allow')
      .map((r) => (r.question as StoredQuestion).permission?.command)
      .filter((c): c is string => !!c);
  }

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly events: EventsService,
  ) {}

  /** HIVE-116: all open inbox entries of all projects (3 queries, no per-project loop). */
  async inbox(): Promise<Inbox> {
    const [questions, reviews, columns, held] = await Promise.all([
      this.db
        .select({
          commentId: comments.id,
          question: comments.question,
          answers: comments.answers,
          createdAt: comments.createdAt,
          projectId: projects.id,
          projectKey: projects.key,
          projectName: projects.name,
          number: tickets.number,
          ticketTitle: tickets.title,
        })
        .from(comments)
        .innerJoin(tickets, eq(tickets.id, comments.ticketId))
        .innerJoin(projects, eq(projects.id, tickets.projectId))
        .where(and(sql`${comments.question} is not null`, isNull(comments.answers), isNull(tickets.archivedAt))),
      this.db
        .select({
          createdAt: tickets.updatedAt,
          columnId: boardColumns.id,
          columnName: boardColumns.name,
          projectId: projects.id,
          projectKey: projects.key,
          projectName: projects.name,
          number: tickets.number,
          ticketTitle: tickets.title,
        })
        .from(tickets)
        .innerJoin(boardColumns, eq(boardColumns.id, tickets.columnId))
        .innerJoin(projects, eq(projects.id, tickets.projectId))
        .where(and(sql`lower(${boardColumns.name}) = lower(${INBOX_REVIEW_COLUMN_NAME})`, isNull(tickets.archivedAt))),
      this.db.select({ id: boardColumns.id, projectId: boardColumns.projectId, name: boardColumns.name }).from(boardColumns),
      // HIVE-159: tickets held by the loop brake
      this.db
        .select({
          createdAt: tickets.loopSince,
          reason: tickets.loopReason,
          projectId: projects.id,
          projectKey: projects.key,
          number: tickets.number,
          ticketTitle: tickets.title,
        })
        .from(tickets)
        .innerJoin(projects, eq(projects.id, tickets.projectId))
        .where(and(sql`${tickets.loopReason} is not null`, isNull(tickets.archivedAt))),
    ]);
    const withKey = <T extends { projectKey: string; number: number }>(r: T) => ({
      ...r,
      ticketKey: ticketKey(r.projectKey, r.number),
    });
    return {
      items: buildInbox(
        questions.map((r) => withKey(r) as OpenQuestionRow),
        reviews.map((r) => withKey(r)),
        columns,
        held.map((r) => withKey({ ...r, createdAt: r.createdAt ?? new Date(0), reason: r.reason ?? '' })),
      ),
    };
  }

  // ---------- projects ----------
  async listProjects(): Promise<Project[]> {
    return (await this.db.select().from(projects).orderBy(asc(projects.name))).map(toProject);
  }

  async createProject(input: CreateProjectInput): Promise<Project> {
    const project = await this.db.transaction(async (tx) => {
      if (input.machineId) {
        const [m] = await tx.select().from(machines).where(eq(machines.id, input.machineId));
        if (!m || m.revokedAt) throw new BadRequestException('Rechner nicht gefunden oder gesperrt');
      }
      const [taken] = await tx.select({ id: projects.id }).from(projects).where(eq(projects.key, input.key));
      if (taken) throw new ConflictException(`Das Kürzel ${input.key} ist schon vergeben`);
      const [p] = await tx
        .insert(projects)
        .values({
          name: input.name,
          key: input.key,
          machineId: input.machineId || null,
          repoPath: input.repoPath || null,
          repoUrl: input.repoUrl || null,
          ...(input.maxParallelAgents
            ? { maxParallelAgents: input.maxParallelAgents, minParallelAgents: input.maxParallelAgents }
            : {}),
        })
        .returning()
        .catch((err: unknown) => {
          // concurrent create: the unique constraint wins over the pre-check
          if ((err as { code?: string }).code === '23505') {
            throw new ConflictException(`Das Kürzel ${input.key} ist schon vergeben`);
          }
          throw err;
        });
      await tx
        .insert(boardColumns)
        .values(
          DEFAULT_COLUMNS.map((c, i) => ({ projectId: p!.id, name: c.name, triggerRole: c.triggerRole, kind: c.kind ?? 'normal', position: i, queuePriority: i })),
        );
      return p!;
    });
    const dto = toProject(project);
    this.events.emit({ name: 'project.upserted', data: dto });
    return dto;
  }

  async projectSettings(key: string): Promise<ProjectSettings> {
    const p = await this.projectByKey(key);
    const stored = StoredAgentsFileSchema.safeParse(p.agentsFile);
    const file = stored.success ? stored.data : null;
    const fileConfig = file?.status === 'ok' ? file.config : undefined;
    return {
      ...toProject(p),
      projectDoc: p.projectDoc,
      agentConfig: {
        effective: resolveAgentConfig(fileConfig, p.agentConfig),
        sources: configSources(fileConfig, p.agentConfig),
        file,
      },
    };
  }

  /** HIVE-38: remembers what the app found in agents.yaml (for the settings page) */
  async saveAgentsFile(projectId: string, state: AgentsFileState): Promise<void> {
    await this.db
      .update(projects)
      .set({ agentsFile: { ...state, readAt: new Date().toISOString() } })
      .where(eq(projects.id, projectId));
  }

  /** HIVE-29: effective default model and story point tiers per role (project settings over defaults). */
  async modelSettings(key: string): Promise<ModelSettings> {
    const p = await this.projectByKey(key);
    const c = mergeAgentConfig(DEFAULT_AGENT_CONFIG, p.agentConfig);
    const pick = (r: 'consultant' | 'developer' | 'reviewer' | 'designer') => ({
      model: c[r].model,
      modelTiers: c[r].modelTiers,
    });
    return {
      consultant: pick('consultant'),
      developer: pick('developer'),
      reviewer: pick('reviewer'),
      designer: pick('designer'),
    };
  }

  /** Writes model + tiers per role into the stored project config; other keys stay as they are. */
  async updateModelSettings(key: string, input: z.input<typeof ModelSettingsSchema>): Promise<ModelSettings> {
    const p = await this.projectByKey(key);
    const stored = (p.agentConfig ?? {}) as Record<string, Record<string, unknown>>;
    const next: Record<string, Record<string, unknown>> = { ...stored };
    for (const role of ['consultant', 'developer', 'reviewer', 'designer'] as const)
      next[role] = { ...stored[role], model: input[role].model, modelTiers: input[role].modelTiers ?? [] };
    await this.db.update(projects).set({ agentConfig: next }).where(eq(projects.id, p.id));
    return this.modelSettings(key);
  }

  /** HIVE-91: per role switch, trigger column and limits as the settings page edits them. */
  async agentSettings(key: string): Promise<AgentSettings> {
    const p = await this.projectByKey(key);
    const c = mergeAgentConfig(DEFAULT_AGENT_CONFIG, p.agentConfig);
    const cols = await this.db.select().from(boardColumns).where(eq(boardColumns.projectId, p.id)).orderBy(asc(boardColumns.position));
    const one = (role: SettingsRole) => ({
      enabled: c[role].enabled !== false,
      runLocation: roleRunsOnServer(p.runLocation, p.agentConfig, role) ? ('server' as const) : ('local' as const),
      triggerColumn: role === 'orchestrator' ? null : (cols.find((col) => col.triggerRole === role)?.name ?? null),
      maxTurns: c[role].maxTurns,
      maxTokensPerTicket: c[role].maxTokensPerTicket,
      reservedSlots: c[role].reservedSlots ?? 0,
      maxSlots: c[role].maxSlots ?? null,
    });
    return {
      columns: cols.map((col) => col.name),
      roles: {
        orchestrator: one('orchestrator'),
        consultant: one('consultant'),
        developer: one('developer'),
        reviewer: one('reviewer'),
        designer: one('designer'),
      },
    };
  }

  async updateAgentSettings(key: string, input: UpdateAgentSettings): Promise<AgentSettings> {
    const p = await this.projectByKey(key);
    const wantsServer = SETTINGS_ROLES.filter((r) => input.roles[r]?.runLocation === 'server');
    if (wantsServer.length) {
      if (wantsServer.some((r) => r !== 'orchestrator' && r !== 'consultant'))
        throw new BadRequestException('Nur Orchestrator und Consultant laufen auf dem Server');
      const [s] = await this.db.select({ enc: serverSettings.claudeTokenEnc }).from(serverSettings);
      if (!s?.enc) throw new BadRequestException('Server-Runner braucht zuerst einen hinterlegten Claude-Token');
    }
    const cols = await this.db.select().from(boardColumns).where(eq(boardColumns.projectId, p.id));
    const stored = (p.agentConfig ?? {}) as Record<string, Record<string, unknown>>;
    const next: Record<string, Record<string, unknown>> = { ...stored };
    for (const role of SETTINGS_ROLES) {
      const patch = input.roles[role];
      if (!patch) continue;
      const { triggerColumn, ...config } = patch;
      if (Object.keys(config).length) next[role] = { ...stored[role], ...config };
      if (triggerColumn === undefined) continue;
      if (role === 'orchestrator' && triggerColumn === null) continue; // HIVE-143: old clients send null
      if (role === 'orchestrator') throw new BadRequestException('Der Orchestrator startet nicht über eine Spalte');
      const target = triggerColumn === null ? null : cols.find((col) => col.name === triggerColumn);
      if (triggerColumn !== null && !target) throw new BadRequestException(`Spalte „${triggerColumn}“ gibt es nicht`);
      await this.db
        .update(boardColumns)
        .set({ triggerRole: null })
        .where(and(eq(boardColumns.projectId, p.id), eq(boardColumns.triggerRole, role)));
      if (target) await this.db.update(boardColumns).set({ triggerRole: role }).where(eq(boardColumns.id, target.id));
    }
    // HIVE-209: reservations must fit into the project maximum
    const slotError = slotReservationError(
      Object.fromEntries(
        SETTINGS_ROLES.map((r) => [r, { reserved: next[r]?.reservedSlots as number | undefined, max: next[r]?.maxSlots as number | null | undefined }]),
      ),
      p.maxParallelAgents,
    );
    if (slotError) throw new BadRequestException(slotError);
    await this.db
      .update(projects)
      .set({ agentConfig: next })
      .where(eq(projects.id, p.id));
    return this.agentSettings(key);
  }

  async updateProject(key: string, input: UpdateProjectInput): Promise<Project> {
    const p = await this.projectByKey(key);
    if (input.machineId && input.machineId !== p.machineId) {
      const [m] = await this.db.select().from(machines).where(eq(machines.id, input.machineId));
      if (!m || m.revokedAt) throw new BadRequestException('Rechner nicht gefunden oder gesperrt');
    }
    if (input.runLocation === 'server') {
      const [s] = await this.db.select({ enc: serverSettings.claudeTokenEnc }).from(serverSettings);
      if (!s?.enc) throw new BadRequestException('Server-Runner braucht zuerst einen hinterlegten Claude-Token');
    }
    // HIVE-77: min ≤ max; a fixed value (min = max) or a max below min drags min along when only max is sent
    const patch: Partial<ProjectRow> = { ...input };
    if (input.maxParallelAgents !== undefined && input.minParallelAgents === undefined) {
      if (p.minParallelAgents === p.maxParallelAgents || input.maxParallelAgents < p.minParallelAgents)
        patch.minParallelAgents = input.maxParallelAgents;
    }
    if (input.minParallelAgents !== undefined && input.minParallelAgents > (input.maxParallelAgents ?? p.maxParallelAgents))
      throw new BadRequestException('Min darf nicht größer als Max sein');
    if (input.maxParallelAgents !== undefined) {
      // HIVE-209: the new maximum must still cover the reservations
      const stored = (p.agentConfig ?? {}) as Record<string, { reservedSlots?: number; maxSlots?: number | null } | undefined>;
      const err = slotReservationError(
        Object.fromEntries(SETTINGS_ROLES.map((r) => [r, { reserved: stored[r]?.reservedSlots, max: stored[r]?.maxSlots }])),
        input.maxParallelAgents,
      );
      if (err) throw new BadRequestException(err);
    }
    const [row] = await this.db.update(projects).set(
        input.paused === undefined || input.paused === p.paused
          ? patch
          : { ...patch, pausedAt: input.paused ? new Date() : null },
      )
      .where(eq(projects.id, p.id))
      .returning();
    const dto = toProject(row!);
    this.events.emit({ name: 'project.upserted', data: dto });
    return dto;
  }

  /** HIVE-77: manual override of the current agent count until the end of today; `null` lifts it. */
  async setAgentOverride(key: string, count: number | null): Promise<Project> {
    const p = await this.projectByKey(key);
    if (count !== null && (count < p.minParallelAgents || count > p.maxParallelAgents))
      throw new BadRequestException(`Die Zahl muss zwischen ${p.minParallelAgents} und ${p.maxParallelAgents} liegen`);
    const [row] = await this.db
      .update(projects)
      .set(count === null ? { overrideParallelAgents: null, overrideDay: null } : { overrideParallelAgents: count, overrideDay: dayKey() })
      .where(eq(projects.id, p.id))
      .returning();
    const dto = toProject(row!);
    this.events.emit({ name: 'project.upserted', data: dto });
    return dto;
  }

  /** HIVE-22: ticket carries all given tags (custom or system), AND-combined, case-insensitive. */
  private tagFilter(tagList: string[]) {
    const wanted = [...new Set(tagList.map((t) => t.trim().toLowerCase()).filter(Boolean))];
    return wanted.map(
      (t) =>
        sql`exists (select 1 from jsonb_array_elements_text(${tickets.tags} || ${tickets.systemTags}) x where lower(x) = ${t})`,
    );
  }

  async board(key: string, tagList: string[] = []): Promise<Board> {
    const p = await this.projectByKey(key);
    const filter = this.tagFilter(tagList);
    // a tag filter is applied on the server over all tickets; the page cap would hide matches, so it is dropped
    const page = filter.length ? undefined : lt(tickets.position, BOARD_PAGE_SIZE);
    const cols = await this.db
      .select()
      .from(boardColumns)
      .where(eq(boardColumns.projectId, p.id))
      .orderBy(asc(boardColumns.position));
    // positions are dense per column, so "position < page" is the first page of every column
    const rows = await this.db
      .select({ t: tickets, n: commentCount })
      .from(tickets)
      .where(and(eq(tickets.projectId, p.id), isNull(tickets.archivedAt), page, ...filter))
      .orderBy(asc(tickets.position));
    const totals = await this.db
      .select({ columnId: tickets.columnId, n: count() })
      .from(tickets)
      .where(and(eq(tickets.projectId, p.id), isNull(tickets.archivedAt)))
      .groupBy(tickets.columnId);
    const hidden: Record<string, number> = {};
    for (const t of filter.length ? [] : totals) if (t.n > BOARD_PAGE_SIZE) hidden[t.columnId] = t.n - BOARD_PAGE_SIZE;
    return {
      project: toProject(p),
      columns: cols.map(toColumn),
      tickets: await this.withBlockers(rows.map((r) => toTicket(r.t, p.key, r.n))),
      hidden,
    };
  }

  /** Next page of a long column ("Mehr laden"). */
  async columnTickets(columnId: string, offset: number, limit = BOARD_PAGE_SIZE, tagList: string[] = []): Promise<Ticket[]> {
    const [col] = await this.db.select().from(boardColumns).where(eq(boardColumns.id, columnId));
    if (!col) throw new NotFoundException('Spalte nicht gefunden');
    const [p] = await this.db.select().from(projects).where(eq(projects.id, col.projectId));
    const rows = await this.db
      .select({ t: tickets, n: commentCount })
      .from(tickets)
      .where(and(eq(tickets.columnId, columnId), isNull(tickets.archivedAt), gte(tickets.position, offset), ...this.tagFilter(tagList)))
      .orderBy(asc(tickets.position))
      .limit(limit);
    return this.withBlockers(rows.map((r) => toTicket(r.t, p!.key, r.n)));
  }

  // ---------- columns ----------
  async createColumn(key: string, input: CreateColumnInput): Promise<Column> {
    const p = await this.projectByKey(key);
    const [{ n }] = (await this.db
      .select({ n: count() })
      .from(boardColumns)
      .where(eq(boardColumns.projectId, p.id))) as [{ n: number }];
    const [c] = await this.db
      .insert(boardColumns)
      .values({ projectId: p.id, name: input.name, position: Number(n), queuePriority: Number(n) })
      .returning();
    return this.emitColumn(c!);
  }

  async updateColumn(id: string, input: UpdateColumnInput): Promise<Column[]> {
    const col = await this.column(id);
    const siblings = await this.db
      .select()
      .from(boardColumns)
      .where(eq(boardColumns.projectId, col.projectId))
      .orderBy(asc(boardColumns.position));
    const order = siblings.filter((c) => c.id !== id);
    const target = Math.min(input.position ?? col.position, order.length);
    order.splice(target, 0, {
      ...col,
      name: input.name ?? col.name,
      queuePriority: input.queuePriority ?? col.queuePriority,
      agentLimit: input.agentLimit === undefined ? col.agentLimit : input.agentLimit,
    });
    const changed = await this.db.transaction(async (tx) =>
      Promise.all(
        order.map(async (c, position) => {
          const [row] = await tx
            .update(boardColumns)
            .set({ position, name: c.name, queuePriority: c.queuePriority, agentLimit: c.agentLimit })
            .where(eq(boardColumns.id, c.id))
            .returning();
          return row!;
        }),
      ),
    );
    return changed.map((c) => this.emitColumn(c));
  }

  async deleteColumn(id: string): Promise<void> {
    const col = await this.column(id);
    const [{ n }] = (await this.db.select({ n: count() }).from(tickets).where(eq(tickets.columnId, id))) as [
      { n: number },
    ];
    if (Number(n) > 0) throw new ConflictException('Die Spalte enthält noch Tickets');
    const [{ total }] = (await this.db
      .select({ total: count() })
      .from(boardColumns)
      .where(eq(boardColumns.projectId, col.projectId))) as [{ total: number }];
    if (Number(total) <= 1) throw new ConflictException('Ein Board braucht mindestens eine Spalte');
    await this.db.transaction(async (tx) => {
      await tx.delete(boardColumns).where(eq(boardColumns.id, id));
      await tx
        .update(boardColumns)
        .set({ position: sql`${boardColumns.position} - 1` })
        .where(and(eq(boardColumns.projectId, col.projectId), gt(boardColumns.position, col.position)));
    });
    this.events.emit({ name: 'column.deleted', data: { id, projectId: col.projectId } });
  }

  // ---------- tickets ----------
  async createTicket(
    key: string,
    input: Required<Pick<CreateTicketInput, 'title'>> & CreateTicketInput,
  ): Promise<Ticket> {
    const p = await this.projectByKey(key);
    const columnId = input.columnId ?? (await this.firstColumn(p.id));
    const col = await this.column(columnId);
    if (col.projectId !== p.id) throw new NotFoundException('Spalte gehört nicht zu diesem Projekt');
    const row = await this.db.transaction(async (tx) => {
      const [counter] = await tx
        .update(projects)
        .set({ ticketCounter: sql`${projects.ticketCounter} + 1` })
        .where(eq(projects.id, p.id))
        .returning({ n: projects.ticketCounter });
      const [{ n }] = (await tx
        .select({ n: count() })
        .from(tickets)
        .where(and(eq(tickets.columnId, columnId), isNull(tickets.archivedAt)))) as [{ n: number }];
      const [t] = await tx
        .insert(tickets)
        .values({
          doneAt: isDoneColumn(col.name) ? new Date() : null,
          projectId: p.id,
          number: counter!.n,
          columnId,
          position: Number(n),
          title: input.title,
          description: applyBugTemplate(input.type ?? 'story', input.description ?? ''),
          type: input.type ?? 'story',
          priority: input.priority ?? 2,
          storyPoints: input.storyPoints ?? null,
        })
        .returning();
      return t!;
    });
    const dto = await this.emitTicket(toTicket(row, p.key, 0));
    this.events.emit({ name: 'ticket.entered', data: { ticketId: row.id, projectId: p.id, columnId } });
    return dto;
  }

  async ticketDetail(key: string): Promise<TicketDetail> {
    const { ticket, project } = await this.ticketByKey(key);
    await this.purgeExpiredComments(ticket.id);
    const list = (
      await this.db
        .select()
        .from(comments)
        .where(eq(comments.ticketId, ticket.id))
        .orderBy(desc(comments.createdAt), desc(comments.id))
        .limit(COMMENT_PAGE_SIZE)
    ).reverse();
    const files = await this.db
      .select()
      .from(attachments)
      .where(eq(attachments.ticketId, ticket.id))
      .orderBy(asc(attachments.createdAt));
    const kids = await this.childrenOf(ticket.id);
    let parentKey: string | null = null;
    if (ticket.parentId) {
      const [parent] = await this.db.select().from(tickets).where(eq(tickets.id, ticket.parentId));
      if (parent) parentKey = ticketKey(project.key, parent.number);
    }
    return {
      usage: await this.usageOf(ticket, project),
      ticket: (await this.withBlockers([toTicket(ticket, project.key, await this.countComments(ticket.id))]))[0]!,
      comments: list.map(toComment),
      attachments: files.map(toAttachment),
      children: kids.map((k) => ({
        key: ticketKey(project.key, k.t.number),
        title: k.t.title,
        columnId: k.columnId,
        columnName: k.columnName,
        storyPoints: k.t.storyPoints as Ticket['storyPoints'],
      })),
      parentKey,
    };
  }

  /** HIVE-89: token use of all runs of the ticket, its budget (HIVE-25), latest agent and work branch. */
  private async usageOf(ticket: TicketRow, project: ProjectRow): Promise<TicketUsage> {
    const runs = await this.db
      .select({ role: agentRuns.role, status: agentRuns.status, inT: agentRuns.inputTokens, outT: agentRuns.outputTokens, cache: agentRuns.cacheTokens, turns: agentRuns.turns })
      .from(agentRuns)
      .where(eq(agentRuns.ticketId, ticket.id))
      .orderBy(desc(agentRuns.createdAt));
    const latest = runs[0];
    const role: string = ticket.assignedRole ?? latest?.role ?? 'developer';
    const config = mergeAgentConfig(DEFAULT_AGENT_CONFIG, project.agentConfig) as unknown as Record<
      string,
      { maxTokensPerTicket?: number } | undefined
    >;
    const maxTokens = config[role]?.maxTokensPerTicket ?? 0;
    const worked = runs.some((r) => r.role === 'developer' || r.role === 'designer');
    return {
      tokensUsed: runs.reduce((s, r) => s + r.inT + r.outT, 0),
      cacheTokens: runs.reduce((s, r) => s + r.cache, 0),
      turns: runs.reduce((s, r) => s + r.turns, 0),
      tokenBudget: ticketTokenBudget(maxTokens, ticket.storyPoints),
      agentRole: latest?.role ?? null,
      agentStatus: latest?.status ?? null,
      branch: ticket.branch ?? (worked ? ticketBranch(ticketKey(project.key, ticket.number), ticket.title) : null),
    };
  }

  /** HIVE-39: sub-tickets of an umbrella ticket with their column, in creation order. */
  private async childrenOf(parentId: string) {
    const rows = await this.db
      .select({ t: tickets, columnId: boardColumns.id, columnName: boardColumns.name })
      .from(tickets)
      .innerJoin(boardColumns, eq(boardColumns.id, tickets.columnId))
      .where(eq(tickets.parentId, parentId))
      .orderBy(asc(tickets.number));
    return rows;
  }

  /** HIVE-39: true while one of the tickets this one depends on is not in "Fertig". */
  async hasOpenDependencies(t: TicketRow): Promise<boolean> {
    if (t.dependsOn.length === 0) return false;
    const rows = await this.db
      .select({ name: boardColumns.name })
      .from(tickets)
      .innerJoin(boardColumns, eq(boardColumns.id, tickets.columnId))
      .where(inArray(tickets.id, t.dependsOn));
    return rows.some((r) => !isDoneColumn(r.name));
  }

  /** Keys of sub-ticket siblings (dependsOn) that are not done yet. */
  async openSiblingKeys(t: TicketRow): Promise<string[]> {
    if (t.dependsOn.length === 0) return [];
    const rows = await this.db
      .select({ number: tickets.number, name: boardColumns.name, key: projects.key })
      .from(tickets)
      .innerJoin(boardColumns, eq(boardColumns.id, tickets.columnId))
      .innerJoin(projects, eq(projects.id, tickets.projectId))
      .where(inArray(tickets.id, t.dependsOn));
    return rows.filter((r) => !isDoneColumn(r.name)).map((r) => ticketKey(r.key, r.number));
  }

  async hasChildren(ticketId: string): Promise<boolean> {
    const [{ n }] = (await this.db
      .select({ n: count() })
      .from(tickets)
      .where(eq(tickets.parentId, ticketId))) as [{ n: number }];
    return Number(n) > 0;
  }

  /**
   * HIVE-39: the consultant splits a ticket into sub-tickets (at least 2, dependencies by index, no cycles;
   * validated by the tool schema). The original stays as umbrella; sub-tickets start in "Bereit" (else the first column).
   */
  async splitTicket(key: string, items: SplitTicketItem[], epicName?: string): Promise<{ created: string[]; epicId: string | null }> {
    const { ticket, project } = await this.ticketByKey(key);
    if (ticket.parentId) throw new ConflictException('Ein Unter-Ticket lässt sich nicht weiter aufteilen');
    if (await this.hasChildren(ticket.id)) throw new ConflictException('Das Ticket hat schon Unter-Tickets');
    if (items.length < SPLIT_MIN || items.length > SPLIT_MAX)
      throw new BadRequestException(`Eine Aufteilung braucht ${SPLIT_MIN} bis ${SPLIT_MAX} Unter-Tickets`);
    const dependencyError = splitDependencyError(items);
    if (dependencyError) throw new BadRequestException(dependencyError);
    const col = (await this.columnByName(project.id, 'Bereit')) ?? (await this.column(await this.firstColumn(project.id)));
    const rows = await this.db.transaction(async (tx) => {
      // HIVE-185: with an epic name the umbrella and its sub-tickets share one epic (reused by name, else created);
      // without one, sub-tickets inherit the epic of the umbrella ticket
      let epicId = ticket.epicId;
      if (epicName) {
        const [existing] = await tx
          .select()
          .from(epics)
          .where(and(eq(epics.projectId, project.id), eq(epics.name, epicName)));
        epicId = existing?.id ?? (await tx.insert(epics).values({ projectId: project.id, name: epicName }).returning())[0]!.id;
        await tx.update(tickets).set({ epicId }).where(eq(tickets.id, ticket.id));
        ticket.epicId = epicId;
      }
      const [{ n }] = (await tx
        .select({ n: count() })
        .from(tickets)
        .where(and(eq(tickets.columnId, col.id), isNull(tickets.archivedAt)))) as [{ n: number }];
      const [counter] = await tx
        .update(projects)
        .set({ ticketCounter: sql`${projects.ticketCounter} + ${items.length}` })
        .where(eq(projects.id, project.id))
        .returning({ n: projects.ticketCounter });
      const first = counter!.n - items.length + 1;
      const ids = items.map(() => randomUUID());
      const inserted: TicketRow[] = [];
      for (const [i, it] of items.entries()) {
        const [t] = await tx
          .insert(tickets)
          .values({
            id: ids[i]!,
            projectId: project.id,
            number: first + i,
            columnId: col.id,
            position: Number(n) + i,
            title: it.title,
            description: it.description ?? '',
            storyPoints: it.points,
            parentId: ticket.id,
            epicId,
            dependsOn: (it.dependsOn ?? []).map((d) => ids[d]!),
            doneAt: isDoneColumn(col.name) ? new Date() : null,
          })
          .returning();
        inserted.push(t!);
      }
      return inserted;
    });
    for (const r of rows) {
      this.emitTicket(toTicket(r, project.key, 0));
      // sub-tickets waiting for another one start when that one is done (see moveTicket)
      if (!(await this.hasOpenDependencies(r)))
        this.events.emit({ name: 'ticket.entered', data: { ticketId: r.id, projectId: project.id, columnId: col.id } });
    }
    this.emitTicket(toTicket(ticket, project.key, await this.countComments(ticket.id)));
    return { created: rows.map((r) => ticketKey(project.key, r.number)), epicId: ticket.epicId };
  }

  /**
   * HIVE-39: dissolves a split. Decision: sub-tickets are kept (never deleted); they only lose the link to the
   * umbrella ticket and their dependencies, so the original ticket is a normal ticket again.
   */
  async unsplitTicket(key: string): Promise<TicketDetail> {
    const { ticket, project } = await this.ticketByKey(key);
    const kids = await this.childrenOf(ticket.id);
    if (kids.length === 0) throw new ConflictException('Das Ticket ist nicht aufgeteilt');
    const updated = await this.db
      .update(tickets)
      .set({ parentId: null, dependsOn: [], updatedAt: new Date() })
      .where(eq(tickets.parentId, ticket.id))
      .returning();
    for (const r of updated) this.emitTicket(toTicket(r, project.key, await this.countComments(r.id)));
    return this.ticketDetail(key);
  }

  /** HIVE-39: keeps the umbrella ticket in step with its sub-tickets after one of them changed column. */
  private async syncParent(child: TicketRow, projectKeyOf: string): Promise<void> {
    if (!child.parentId) return;
    const [parent] = await this.db.select().from(tickets).where(eq(tickets.id, child.parentId));
    if (!parent || parent.archivedAt) return;
    const kids = await this.childrenOf(parent.id);
    const allDone = kids.length > 0 && kids.every((k) => isDoneColumn(k.columnName));
    const [parentCol] = await this.db.select().from(boardColumns).where(eq(boardColumns.id, parent.columnId));
    const parentDone = !!parentCol && isDoneColumn(parentCol.name);
    if (allDone === parentDone) return;
    const cols = await this.columnsOf(parent.projectId);
    const target = allDone
      ? cols.find((c) => isDoneColumn(c.name))
      : ((await this.columnByName(parent.projectId, 'In Arbeit')) ?? cols.find((c) => c.kind !== 'backlog'));
    if (target) await this.moveTicket(ticketKey(projectKeyOf, parent.number), { columnId: target.id, position: 0 });
  }

  /** HIVE-39: a ticket reached "Fertig": dependents whose dependencies are all met may start now. */
  private async wakeDependents(done: TicketRow): Promise<void> {
    const rows = await this.db
      .select()
      .from(tickets)
      .where(
        and(
          eq(tickets.projectId, done.projectId),
          isNull(tickets.archivedAt),
          sql`${tickets.dependsOn} @> ${JSON.stringify([done.id])}::jsonb`,
        ),
      );
    for (const r of rows)
      if (!(await this.hasOpenDependencies(r)))
        this.events.emit({ name: 'ticket.entered', data: { ticketId: r.id, projectId: r.projectId, columnId: r.columnId } });
  }

  /** Older comments (ascending) before the comment `beforeId`; cursor is stable while new ones arrive. */
  async commentsBefore(key: string, beforeId: string, limit = COMMENT_PAGE_SIZE): Promise<Comment[]> {
    const { ticket } = await this.ticketByKey(key);
    const [cursor] = await this.db
      .select()
      .from(comments)
      .where(and(eq(comments.id, beforeId), eq(comments.ticketId, ticket.id)));
    if (!cursor) throw new NotFoundException('Kommentar nicht gefunden');
    const older = await this.db
      .select()
      .from(comments)
      .where(
        and(
          eq(comments.ticketId, ticket.id),
          or(
            lt(comments.createdAt, cursor.createdAt),
            and(eq(comments.createdAt, cursor.createdAt), lt(comments.id, cursor.id)),
          ),
        ),
      )
      .orderBy(desc(comments.createdAt), desc(comments.id))
      .limit(limit);
    return older.reverse().map(toComment);
  }

  async updateTicket(key: string, input: UpdateTicketInput): Promise<Ticket> {
    const { ticket, project } = await this.ticketByKey(key);
    const patch = { ...input };
    const nextType = input.type ?? ticket.type;
    if (nextType === 'bug' && input.description === undefined) {
      patch.description = applyBugTemplate(nextType, ticket.description);
    }
    const [row] = await this.db
      .update(tickets)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(tickets.id, ticket.id))
      .returning();
    return await this.emitTicket(toTicket(row!, project.key, await this.countComments(ticket.id)));
  }

  /** Moves a ticket to (column, position) and closes the gaps; one transaction, so positions stay dense. */
  async moveTicket(key: string, input: MoveTicketInput): Promise<Ticket> {
    const { ticket, project } = await this.ticketByKey(key);
    const target = await this.column(input.columnId);
    if (target.projectId !== project.id) throw new NotFoundException('Spalte gehört nicht zu diesem Projekt');
    if (ticket.archivedAt) throw new ConflictException('Das Ticket ist archiviert. Stelle es zuerst wieder her');
    const [fromCol] = await this.db.select().from(boardColumns).where(eq(boardColumns.id, ticket.columnId));
    if (fromCol?.kind === 'backlog' && target.triggerRole === 'developer') {
      const why = readyBlocker(ticket.description);
      if (why) throw new ConflictException(`${ticket.title}: ${why}. Ergänze das Ticket, bevor es nach „${target.name}“ geht`);
    }
    const wasDone = !!fromCol && isDoneColumn(fromCol.name);
    const toDone = isDoneColumn(target.name);
    if (toDone && !wasDone && (await this.childrenOf(ticket.id)).some((k) => !isDoneColumn(k.columnName)))
      throw new ConflictException('Das Ticket hat noch offene Unter-Tickets und wird mit dem letzten fertig');
    if (toDone && !wasDone && !input.confirmOpenBugs) {
      const bugs = (await this.blockers(key)).filter((b) => b.type === 'bug' && !b.done);
      if (bugs.length)
        throw new ConflictException(
          `Offene Fehler hängen am Ticket: ${bugs.map((b) => b.key).join(', ')}. Bestätige, um es trotzdem abzuschließen`,
        );
    }
    const doneAt = toDone ? (wasDone ? (ticket.doneAt ?? new Date()) : new Date()) : null;
    const moved = await this.db.transaction(async (tx) => {
      await tx
        .update(tickets)
        .set({ position: sql`${tickets.position} - 1` })
        .where(
          and(eq(tickets.columnId, ticket.columnId), isNull(tickets.archivedAt), gt(tickets.position, ticket.position)),
        );
      const [{ n }] = (await tx
        .select({ n: count() })
        .from(tickets)
        .where(and(eq(tickets.columnId, target.id), isNull(tickets.archivedAt), ne(tickets.id, ticket.id)))) as [
        { n: number },
      ];
      const position = Math.min(input.position, Number(n));
      await tx
        .update(tickets)
        .set({ position: sql`${tickets.position} + 1` })
        .where(
          and(
            eq(tickets.columnId, target.id),
            isNull(tickets.archivedAt),
            gte(tickets.position, position),
            ne(tickets.id, ticket.id),
          ),
        );
      const [row] = await tx
        .update(tickets)
        // HIVE-22: system tags only live while the ticket sits in the shared wait column
        .set({
          columnId: target.id,
          position,
          doneAt,
          updatedAt: new Date(),
          // HIVE-159: the loop brake tag stays until "Fortsetzen"
          ...(isWaitColumnName(target.name) ? {} : { systemTags: ticket.systemTags.filter((t) => t === LOOP_TAG) }),
        })
        .where(eq(tickets.id, ticket.id))
        .returning();
      return row!;
    });
    const affected = await this.db
      .select({ id: tickets.id, columnId: tickets.columnId, position: tickets.position })
      .from(tickets)
      .where(and(eq(tickets.projectId, project.id), isNull(tickets.archivedAt), sql`${tickets.columnId} in (${ticket.columnId}, ${target.id})`));
    this.events.emit({ name: 'tickets.reordered', data: { projectId: project.id, positions: affected } });
    const dto = await this.emitTicket(toTicket(moved, project.key, await this.countComments(ticket.id)));
    if (!!ticket.doneAt !== !!moved.doneAt) await this.emitTicketsById(await this.dependentIds(ticket.id));
    if (ticket.columnId !== target.id)
      this.events.emit({
        name: 'ticket.entered',
        data: { ticketId: ticket.id, projectId: project.id, columnId: target.id },
      });
    if (ticket.columnId !== target.id) {
      if (toDone) await this.wakeDependents(moved);
      if (toDone !== wasDone) await this.syncParent(moved, project.key);
    }
    return dto;
  }

  /** Deletes ticket, comments, attachments and runs; agents still working on it are stopped first. */
  async deleteTicket(key: string): Promise<void> {
    const { ticket } = await this.ticketByKey(key);
    const running = await this.db
      .select({ id: agentRuns.id, machineId: agentRuns.machineId })
      .from(agentRuns)
      .where(and(eq(agentRuns.ticketId, ticket.id), eq(agentRuns.status, 'running')));
    const cancel = running.filter((r): r is { id: string; machineId: string } => !!r.machineId);
    if (cancel.length) this.events.emit({ name: 'runs.cancel', data: { runs: cancel } });
    const dependents = await this.dependentIds(ticket.id);
    await this.db.transaction(async (tx) => {
      await tx.delete(tickets).where(eq(tickets.id, ticket.id));
      if (!ticket.archivedAt)
        await tx
        .update(tickets)
        .set({ position: sql`${tickets.position} - 1` })
        .where(and(eq(tickets.columnId, ticket.columnId), gt(tickets.position, ticket.position)));
    });
    this.events.emit({ name: 'ticket.deleted', data: { id: ticket.id, projectId: ticket.projectId } });
    await this.emitTicketsById(dependents);
  }

  // ---------- comments ----------
  async addHumanComment(key: string, userId: string, input: CreateCommentInput): Promise<Comment> {
    const [user] = await this.db.select({ username: users.username }).from(users).where(eq(users.id, userId));
    return this.addComment(key, { role: 'human', name: user?.username ?? 'Du' }, input.body);
  }

  /** HIVE-153: wipes text of removed comments whose undo window is over (the row stays as log entry). */
  async purgeExpiredComments(ticketId?: string): Promise<void> {
    const limit = new Date(Date.now() - COMMENT_UNDO_MS);
    const where = and(
      isNull(comments.purgedAt),
      lt(comments.deletedAt, limit),
      ticketId ? eq(comments.ticketId, ticketId) : undefined,
    );
    await this.db
      .update(comments)
      .set({ body: '', summary: null, question: null, answers: null, purgedAt: new Date() })
      .where(where);
  }

  private async commentAccess(
    key: string,
    commentId: string,
    user: { userId: string; role: string },
  ): Promise<{ row: CommentRow; ticket: TicketRow; project: ProjectRow; username: string }> {
    const { ticket, project } = await this.ticketByKey(key);
    await this.purgeExpiredComments(ticket.id);
    const [row] = await this.db
      .select()
      .from(comments)
      .where(and(eq(comments.id, commentId), eq(comments.ticketId, ticket.id)));
    if (!row) throw new NotFoundException('Kommentar nicht gefunden');
    const [u] = await this.db.select({ username: users.username }).from(users).where(eq(users.id, user.userId));
    return { row, ticket, project, username: u?.username ?? '' };
  }

  private async publishComment(row: CommentRow, ticket: TicketRow, project: ProjectRow): Promise<Comment> {
    const comment = toComment(row);
    this.events.emit({ name: 'comment.updated', data: { ...comment, projectId: project.id } });
    await this.emitTicket(toTicket(ticket, project.key, await this.countComments(ticket.id)));
    return comment;
  }

  /** HIVE-153: soft delete; only the human author (or an admin); agents and open questions are refused. */
  async deleteComment(key: string, commentId: string, user: { userId: string; role: string }): Promise<Comment> {
    const { row, ticket, project, username } = await this.commentAccess(key, commentId, user);
    const denial = commentDeleteDenial(toComment(row), { username, role: user.role });
    if (denial === 'foreign') throw new ForbiddenException(COMMENT_DELETE_DENIAL_TEXT.foreign);
    if (denial === 'agent') throw new ForbiddenException(COMMENT_DELETE_DENIAL_TEXT.agent);
    if (denial) throw new ConflictException(COMMENT_DELETE_DENIAL_TEXT[denial]);
    const [updated] = await this.db
      .update(comments)
      .set({ deletedAt: new Date(), deletedBy: username || 'Du' })
      .where(eq(comments.id, row.id))
      .returning();
    const timer = setTimeout(() => void this.purgeExpiredComments(ticket.id).catch(() => undefined), COMMENT_UNDO_MS + 500);
    timer.unref?.();
    return this.publishComment(updated!, ticket, project);
  }

  /** HIVE-153: undo within the window; same authorisation as deleting. */
  async restoreComment(key: string, commentId: string, user: { userId: string; role: string }): Promise<Comment> {
    const { row, ticket, project, username } = await this.commentAccess(key, commentId, user);
    if (!row.deletedAt) throw new ConflictException('Der Kommentar ist nicht entfernt');
    if (row.purgedAt || Date.now() - row.deletedAt.getTime() > COMMENT_UNDO_MS)
      throw new ConflictException('Die Frist zum Wiederherstellen ist abgelaufen');
    if (row.authorRole !== 'human') throw new ForbiddenException(COMMENT_DELETE_DENIAL_TEXT.agent);
    if (user.role !== 'admin' && row.authorName !== username && row.authorName !== CONNECTOR_AUTHOR)
      throw new ForbiddenException(COMMENT_DELETE_DENIAL_TEXT.foreign);
    const [updated] = await this.db
      .update(comments)
      .set({ deletedAt: null, deletedBy: null })
      .where(eq(comments.id, row.id))
      .returning();
    return this.publishComment(updated!, ticket, project);
  }

  /** Comment from a person or an agent; `question` turns it into a question form (F-08). */
  async addComment(
    key: string,
    author: { role: AgentRole; name: string },
    body: string,
    question?: StoredQuestion,
    summary?: string,
  ): Promise<Comment> {
    const { ticket, project } = await this.ticketByKey(key);
    const [row] = await this.db
      .insert(comments)
      .values({
        ticketId: ticket.id,
        authorRole: author.role,
        authorName: author.name,
        body,
        summary: summary || null,
        question: question ?? null,
      })
      .returning();
    const comment = toComment(row!);
    this.events.emit({ name: 'comment.created', data: { ...comment, projectId: project.id } });
    await this.emitTicket(toTicket(ticket, project.key, await this.countComments(ticket.id)));
    return comment;
  }

  /** HIVE-251: a ticket with an unanswered, unexpired question parks until the answer comes. */
  async hasOpenQuestion(ticketId: string): Promise<boolean> {
    return !!(await this.openQuestionRole(ticketId));
  }

  /** HIVE-251: author role of the open question of the ticket (null = none). */
  async openQuestionRole(ticketId: string): Promise<string | null> {
    const rows = await this.db.select().from(comments).where(eq(comments.ticketId, ticketId));
    const open = rows.filter((c) => c.question && !c.answers && !c.deletedAt).at(-1);
    return open ? open.authorRole : null;
  }

  /**
   * HIVE-251: closes open questions as expired (never answered, no longer open). `role` + `since` limit it to the
   * questions a given run asked; without them all open questions of the ticket expire.
   */
  async expireQuestions(ticketId: string, reason: ExpiryReason, only?: { role: string; since: Date }): Promise<number> {
    const rows = await this.db.select().from(comments).where(eq(comments.ticketId, ticketId));
    let n = 0;
    for (const c of rows) {
      if (!c.question || c.answers) continue;
      if (only && (c.authorRole !== only.role || c.createdAt.getTime() < only.since.getTime())) continue;
      await this.db
        .update(comments)
        .set({ answers: { [EXPIRED_KEY]: reason } as Answers })
        .where(eq(comments.id, c.id));
      n++;
    }
    return n;
  }

  /** HIVE-90: marks the unused "Nur dieses Mal" grants of a ticket as used by this run. */
  async consumeOnceGrants(key: string, runId: string, lostRuns: ReadonlySet<string> = new Set()): Promise<void> {
    const { ticket } = await this.ticketByKey(key);
    const rows = await this.db.select().from(comments).where(eq(comments.ticketId, ticket.id));
    for (const r of rows) {
      const q = r.question as StoredQuestion | null;
      const a = r.answers as Record<string, unknown> | null;
      // HIVE-222: grants of a failed/stopped run are free again
      if (!q?.permission || !a || (a.usedBy && !lostRuns.has(String(a.usedBy)))) continue;
      if (a.decision !== 'once' && a.decision !== 'allow') continue;
      await this.db
        .update(comments)
        .set({ answers: { ...a, usedBy: runId } as Answers })
        .where(eq(comments.id, r.id));
    }
  }

  /** F-08: answers are stored on the question, echoed as a comment, and the ticket goes back to the agent. */
  async answerQuestion(key: string, commentId: string, userId: string, answers: Answers, authorName?: string, note?: string): Promise<Comment> {
    const { ticket } = await this.ticketByKey(key);
    const [row] = await this.db
      .select()
      .from(comments)
      .where(and(eq(comments.id, commentId), eq(comments.ticketId, ticket.id)));
    if (!row?.question) throw new NotFoundException('Rückfrage nicht gefunden');
    if (isExpiredAnswer(row.answers)) throw new ConflictException(expiredQuestionText(row.answers));
    if (row.answers) throw new ConflictException('Diese Rückfrage ist schon beantwortet');
    const question = row.question as StoredQuestion;
    const [updated] = await this.db.update(comments).set({ answers }).where(eq(comments.id, commentId)).returning();
    const [user] = userId ? await this.db.select({ username: users.username }).from(users).where(eq(users.id, userId)) : [];
    const permission = question.permission;
    let text = `Antworten:\n${answersAsText(question, answers)}`;
    if (permission) {
      if (answers.decision === 'always' && isPersistentGrantable(permission.command)) {
        const prefix = commandPrefix(permission.command);
        await this.allowCommand(ticket.projectId, prefix);
        text = `Freigabe erteilt: „${prefix}“ ist ab jetzt für dieses Projekt erlaubt.`;
      } else if (answers.decision === 'once' || answers.decision === 'always' || answers.decision === 'allow') {
        text = `Freigabe erteilt: „${permission.command}“ ist nur dieses Mal erlaubt.${note ? ` ${note}` : ''}`;
      } else {
        text = `Freigabe abgelehnt: „${permission.command}“ ist nicht erlaubt. Mach ohne diesen Befehl weiter.`;
      }
    }
    // HIVE-25: "Abbrechen" ends the waiting run for good: no new run, no commit, no push
    const decision = question.questions[0]?.id === BUDGET_QUESTION_ID ? budgetDecision(answers) : null;
    const aborted = !!decision && 'abort' in decision;
    if (aborted) {
      text = 'Abgebrochen: Der Lauf wird nicht fortgesetzt, es wird nichts weiter verbraucht.';
      await this.db
        .update(agentRuns)
        .set({ status: 'stopped', finishedAt: new Date() })
        .where(and(eq(agentRuns.ticketId, ticket.id), eq(agentRuns.status, 'waiting')));
    }
    await this.addComment(key, { role: 'human', name: authorName ?? user?.username ?? 'Du' }, text);
    await this.clearSystemTags(key);
    if (question.returnColumnId && !aborted) {
      const [col] = await this.db.select().from(boardColumns).where(eq(boardColumns.id, question.returnColumnId));
      if (col && col.id !== ticket.columnId) await this.moveTicket(key, { columnId: col.id, position: 0 });
    }
    // HIVE-81: a ticket that did not change column (no wait column, or the return column is the current one)
    // fires no `ticket.entered`; send it so the run continues with the answer in its context
    if (!aborted) {
      const { ticket: now } = await this.ticketByKey(key);
      if (now.columnId === ticket.columnId)
        this.events.emit({
          name: 'ticket.entered',
          data: { ticketId: ticket.id, projectId: ticket.projectId, columnId: now.columnId },
        });
    }
    return toComment(updated!);
  }

  /** Adds an approved command prefix to the developer's `commands`; the next run start sees it (RunStart.config). */
  private async allowCommand(projectId: string, prefix: string): Promise<void> {
    const project = await this.projectById(projectId);
    const stored = (project.agentConfig ?? {}) as { developer?: { commands?: string[] } };
    const current = mergeAgentConfig(DEFAULT_AGENT_CONFIG, stored).developer.commands;
    if (current.includes(prefix)) return;
    const next = { ...stored, developer: { ...stored.developer, commands: [...current, prefix] } };
    await this.db.update(projects).set({ agentConfig: next }).where(eq(projects.id, projectId));
  }

  /** Column of a project by name, case-insensitive (agents move tickets by status name). */
  /** The column whose trigger starts `role` (e.g. "Bereit" for the developer). */
  async columnForRole(projectId: string, role: string): Promise<ColumnRow | null> {
    const cols = await this.db.select().from(boardColumns).where(eq(boardColumns.projectId, projectId));
    return cols.find((c) => c.triggerRole === role) ?? null;
  }

  async columnByName(projectId: string, name: string): Promise<ColumnRow | null> {
    const cols = await this.db.select().from(boardColumns).where(eq(boardColumns.projectId, projectId));
    const wanted = name.trim().toLowerCase();
    const exact = cols.find((c) => c.name.toLowerCase() === wanted);
    if (exact) return exact;
    // HIVE-22: old agent prompts say "Rückfrage"; that means the shared column ("Freigabe" is the design column)
    if (wanted === LEGACY_WAIT_COLUMN_NAME.toLowerCase())
      return cols.find((c) => c.name.toLowerCase() === WAIT_COLUMN_NAME.toLowerCase()) ?? null;
    return null;
  }

  /** HIVE-22: sets or clears a system tag (idempotent, no duplicates) and emits the ticket. */
  async setSystemTag(key: string, tag: SystemTag, on: boolean): Promise<void> {
    const { ticket, project } = await this.ticketByKey(key);
    const has = ticket.systemTags.includes(tag);
    if (has === on) return;
    const systemTags = on ? [...ticket.systemTags, tag] : ticket.systemTags.filter((t) => t !== tag);
    const [row] = await this.db.update(tickets).set({ systemTags }).where(eq(tickets.id, ticket.id)).returning();
    this.emitTicket(toTicket(row!, project.key, await this.countComments(ticket.id)));
  }

  /** HIVE-22: the answer ends the wait, so every system tag goes (idempotent). */
  async clearSystemTags(key: string): Promise<void> {
    const { ticket, project } = await this.ticketByKey(key);
    const keep = ticket.systemTags.filter((t) => t === LOOP_TAG);
    if (ticket.systemTags.length === keep.length) return;
    const [row] = await this.db.update(tickets).set({ systemTags: keep }).where(eq(tickets.id, ticket.id)).returning();
    this.emitTicket(toTicket(row!, project.key, await this.countComments(ticket.id)));
  }

  /**
   * HIVE-159: loop brake. Called when a run of a ticket ends. Developer/designer `done` with the same branch HEAD as
   * the last return, or `threshold` identical agent errors in a row, hold the ticket (tag + reason). Returns the reason if held.
   */
  async recordRunEnd(
    ticketId: string,
    run: { role: string; status: string; error?: string; headSha?: string },
    threshold: number,
  ): Promise<string | null> {
    const [t] = await this.db.select().from(tickets).where(eq(tickets.id, ticketId));
    if (!t || t.loopReason) return null;
    const set: Partial<TicketRow> = {};
    let reason: string | null = null;
    let sha: string | null = null;
    if (run.status === 'failed') {
      const err = (run.error ?? '').trim();
      if (err) {
        const count = t.lastError === err ? t.errorCount + 1 : 1;
        set.lastError = err;
        set.errorCount = count;
        if (count >= threshold) {
          reason = `Derselbe Fehler ${count}-mal in Folge: ${err.split('\n')[0]!.slice(0, 300)}`;
        }
      }
    } else if (run.status === 'done') {
      set.lastError = null;
      set.errorCount = 0;
      if (run.headSha && (run.role === 'developer' || run.role === 'designer')) {
        if (t.lastHeadSha === run.headSha) {
          sha = run.headSha;
          reason = 'Gleiche Rückgabe ohne neuen Commit: Der Branch steht unverändert auf dem Stand der letzten Rückgabe.';
        } else set.lastHeadSha = run.headSha;
      }
    }
    if (reason) {
      set.loopReason = reason;
      set.loopSha = sha ?? run.headSha ?? null;
      set.loopSince = new Date();
      set.systemTags = t.systemTags.includes(LOOP_TAG) ? t.systemTags : [...t.systemTags, LOOP_TAG];
    }
    if (!Object.keys(set).length) return null;
    const [row] = await this.db.update(tickets).set(set).where(eq(tickets.id, t.id)).returning();
    if (reason) {
      const project = await this.projectById(t.projectId);
      this.emitTicket(toTicket(row!, project.key, await this.countComments(t.id)));
    }
    return reason;
  }

  /** HIVE-159: "Fortsetzen": lifts the hold, resets the counters and lets the column's agent start again. */
  async resumeLoop(key: string): Promise<Ticket> {
    const { ticket, project } = await this.ticketByKey(key);
    if (!ticket.loopReason) throw new ConflictException('Das Ticket ist nicht angehalten');
    const [row] = await this.db
      .update(tickets)
      .set({
        loopReason: null,
        loopSha: null,
        loopSince: null,
        lastHeadSha: null,
        lastError: null,
        errorCount: 0,
        systemTags: ticket.systemTags.filter((t) => t !== LOOP_TAG),
      })
      .where(eq(tickets.id, ticket.id))
      .returning();
    const out = toTicket(row!, project.key, await this.countComments(ticket.id));
    this.emitTicket(out);
    this.events.emit({
      name: 'ticket.entered',
      data: { ticketId: ticket.id, projectId: ticket.projectId, columnId: ticket.columnId },
    });
    return out;
  }

  /** HIVE-22: distinct custom tags used in the project (suggestions for the tag input). */
  async projectTags(key: string): Promise<string[]> {
    const p = await this.projectByKey(key);
    const rows = await this.db.select({ tags: tickets.tags }).from(tickets).where(eq(tickets.projectId, p.id));
    return [...new Set(rows.flatMap((r) => r.tags))].sort((a, b) => a.localeCompare(b, 'de'));
  }

  // ---------- helpers ----------
  async projectById(id: string): Promise<ProjectRow> {
    const [p] = await this.db.select().from(projects).where(eq(projects.id, id));
    if (!p) throw new NotFoundException('Projekt nicht gefunden');
    return p;
  }

  async projectByKey(key: string): Promise<ProjectRow> {
    const [p] = await this.db.select().from(projects).where(eq(projects.key, key.toUpperCase()));
    if (!p) throw new NotFoundException('Projekt nicht gefunden');
    return p;
  }

  private async column(id: string): Promise<ColumnRow> {
    const [c] = await this.db.select().from(boardColumns).where(eq(boardColumns.id, id));
    if (!c) throw new NotFoundException('Spalte nicht gefunden');
    return c;
  }

  private async firstColumn(projectId: string): Promise<string> {
    const [c] = await this.db
      .select({ id: boardColumns.id })
      .from(boardColumns)
      .where(and(eq(boardColumns.projectId, projectId), ne(boardColumns.kind, 'backlog'))) // HIVE-131: never the draft list
      .orderBy(asc(boardColumns.position))
      .limit(1);
    return c!.id;
  }

  async ticketByKey(key: string): Promise<{ ticket: TicketRow; project: ProjectRow }> {
    const parsed = parseTicketKey(key.toUpperCase());
    if (!parsed) throw new NotFoundException('Ticket nicht gefunden');
    const project = await this.projectByKey(parsed.projectKey);
    const [ticket] = await this.db
      .select()
      .from(tickets)
      .where(and(eq(tickets.projectId, project.id), eq(tickets.number, parsed.number)));
    if (!ticket) throw new NotFoundException('Ticket nicht gefunden');
    return { ticket, project };
  }

  async columnsOf(projectId: string): Promise<ColumnRow[]> {
    return this.db.select().from(boardColumns).where(eq(boardColumns.projectId, projectId));
  }

  /** HIVE-58: plain texts of a ticket for the doc graph (all comments, oldest first). */
  async ticketDocSource(ticketId: string): Promise<{
    projectId: string;
    key: string;
    title: string;
    description: string;
    affectedFiles: string[];
    comments: { authorRole: string; body: string }[];
  } | null> {
    const [ticket] = await this.db.select().from(tickets).where(eq(tickets.id, ticketId));
    if (!ticket) return null;
    const project = await this.projectById(ticket.projectId);
    const list = await this.db
      .select({ authorRole: comments.authorRole, body: comments.body })
      .from(comments)
      .where(eq(comments.ticketId, ticketId))
      .orderBy(asc(comments.createdAt), asc(comments.id));
    return {
      projectId: project.id,
      key: `${project.key}-${ticket.number}`,
      title: ticket.title,
      description: ticket.description,
      affectedFiles: ticket.affectedFiles,
      comments: list,
    };
  }

  /** HIVE-58: ids of all tickets in "Fertig" or archived (rebuild of the docs). */
  async finishedTicketIds(projectId: string): Promise<string[]> {
    const cols = await this.db.select().from(boardColumns).where(eq(boardColumns.projectId, projectId));
    const done = new Set(cols.filter((c) => isDoneColumn(c.name)).map((c) => c.id));
    const rows = await this.db
      .select({ id: tickets.id, columnId: tickets.columnId, archivedAt: tickets.archivedAt })
      .from(tickets)
      .where(eq(tickets.projectId, projectId));
    return rows.filter((r) => r.archivedAt || done.has(r.columnId)).map((r) => r.id);
  }

  async countComments(ticketId: string): Promise<number> {
    const [{ n }] = (await this.db
      .select({ n: count() })
      .from(comments)
      .where(and(eq(comments.ticketId, ticketId), isNull(comments.deletedAt)))) as [
      { n: number },
    ];
    return Number(n);
  }

  private emitColumn(c: ColumnRow): Column {
    const dto = toColumn(c);
    this.events.emit({ name: 'column.upserted', data: dto });
    return dto;
  }

  private async emitTicket(t: Ticket): Promise<Ticket> {
    const [full] = await this.withBlockers([t]);
    this.events.emit({ name: 'ticket.upserted', data: full! });
    return full!;
  }

  // ---------- HIVE-125: acceptance ----------

  /** Ticks or skips one criterion; only criteria that exist in the description count. */
  async setAcceptance(key: string, input: SetAcceptanceInput): Promise<Ticket> {
    const { ticket, project } = await this.ticketByKey(key);
    if (!parseCriteria(ticket.description).includes(input.criterion))
      throw new UnprocessableEntityException('Dieses Kriterium gibt es im Ticket nicht');
    const next = { ...(ticket.acceptance ?? {}) };
    if (input.state) next[input.criterion] = input.state;
    else delete next[input.criterion];
    const [row] = await this.db.update(tickets).set({ acceptance: next }).where(eq(tickets.id, ticket.id)).returning();
    const [full] = await this.withBlockers([toTicket(row!, project.key, await this.countComments(ticket.id))]);
    this.events.emit({ name: 'ticket.upserted', data: full! });
    return full!;
  }

  /**
   * "Fehler melden": a bug ticket (same project, first column) that blocks the origin, or back to "Bereit"
   * with the finding as comment. Images are attachments of the bug ticket (uploaded afterwards), never part of the text.
   */
  async reportBug(key: string, userId: string, input: ReportBugInput): Promise<ReportBugResult> {
    const { project } = await this.ticketByKey(key);
    if (input.returnToDev) {
      const cols = await this.columnsOf(project.id);
      const dev = cols.find((c) => c.name.trim().toLowerCase() === 'bereit');
      if (!dev) throw new UnprocessableEntityException('Es gibt keine Spalte „Bereit“');
      await this.addHumanComment(key, userId, {
        body: `**Fehler in der Abnahme**\n\nWas passiert: ${input.happened}\n\nWas erwartet: ${input.expected}`,
      });
      const moved = await this.moveTicket(key, { columnId: dev.id, position: 0 });
      return { ticket: moved, bug: null };
    }
    const bug = await this.createTicket(project.key, {
      title: `Fehler in ${key}: ${input.happened.split('\n')[0]!.slice(0, 120)}`,
      description: bugDescription(key, input.happened, input.expected),
      type: 'bug',
      priority: 2,
    });
    const origin = await this.addDependency(key, bug.key);
    return { ticket: origin, bug };
  }

  // ---------- HIVE-31: dependencies ("blocked by") ----------

  /** Fills `blockedBy` (all predecessors with status) for a batch of tickets in one query. */
  async withBlockers(list: Ticket[]): Promise<Ticket[]> {
    if (!list.length) return list;
    const blocker = alias(tickets, 'blocker');
    const rows = await this.db
      .select({
        ticketId: ticketDependencies.ticketId,
        id: blocker.id,
        number: blocker.number,
        title: blocker.title,
        type: blocker.type,
        doneAt: blocker.doneAt,
        projectKey: projects.key,
        column: boardColumns.name,
      })
      .from(ticketDependencies)
      .innerJoin(blocker, eq(blocker.id, ticketDependencies.blockedById))
      .innerJoin(projects, eq(projects.id, blocker.projectId))
      .innerJoin(boardColumns, eq(boardColumns.id, blocker.columnId))
      .where(
        inArray(
          ticketDependencies.ticketId,
          list.map((t) => t.id),
        ),
      )
      .orderBy(asc(ticketDependencies.createdAt), asc(blocker.number));
    const byTicket = new Map<string, TicketBlocker[]>();
    for (const r of rows) {
      const entry: TicketBlocker = {
        id: r.id,
        key: ticketKey(r.projectKey, r.number),
        title: r.title,
        done: !!r.doneAt,
        type: r.type,
        column: r.column,
      };
      byTicket.set(r.ticketId, [...(byTicket.get(r.ticketId) ?? []), entry]);
    }
    // HIVE-181: reverse direction (tickets waiting for these), also one query for the whole batch
    const waiter = alias(tickets, 'waiter');
    const back = await this.db
      .select({
        blockerId: ticketDependencies.blockedById,
        id: waiter.id,
        number: waiter.number,
        title: waiter.title,
        type: waiter.type,
        doneAt: waiter.doneAt,
        projectKey: projects.key,
        column: boardColumns.name,
      })
      .from(ticketDependencies)
      .innerJoin(waiter, eq(waiter.id, ticketDependencies.ticketId))
      .innerJoin(projects, eq(projects.id, waiter.projectId))
      .innerJoin(boardColumns, eq(boardColumns.id, waiter.columnId))
      .where(
        inArray(
          ticketDependencies.blockedById,
          list.map((t) => t.id),
        ),
      )
      .orderBy(asc(waiter.number));
    const blocksOf = new Map<string, TicketBlocker[]>();
    for (const r of back) {
      const entry: TicketBlocker = {
        id: r.id,
        key: ticketKey(r.projectKey, r.number),
        title: r.title,
        done: !!r.doneAt,
        type: r.type,
        column: r.column,
      };
      blocksOf.set(r.blockerId, [...(blocksOf.get(r.blockerId) ?? []), entry]);
    }
    return list.map((t) => ({ ...t, blockedBy: byTicket.get(t.id) ?? [], blocks: blocksOf.get(t.id) ?? [] }));
  }

  /** Keys of predecessors that are not finished and merged yet (empty = free to start). */
  async openBlockerKeys(ticketId: string): Promise<string[]> {
    const [t] = await this.db.select().from(tickets).where(eq(tickets.id, ticketId));
    if (!t) return [];
    const [p] = await this.db.select().from(projects).where(eq(projects.id, t.projectId));
    const [full] = await this.withBlockers([toTicket(t, p!.key, 0)]);
    return openBlockers(full!.blockedBy).map((b) => b.key);
  }

  /**
   * HIVE-226: keys of tickets in "In Arbeit" / "Review" of the same project whose "## Dateien" list overlaps this
   * ticket's. Tickets with a queued run do not count (they wait themselves), so two waiting tickets never lock each other.
   */
  async fileLockKeys(ticketId: string): Promise<string[]> {
    const [t] = await this.db.select().from(tickets).where(eq(tickets.id, ticketId));
    if (!t) return [];
    const mine = parseTicketFiles(t.description);
    if (!mine.length) return [];
    const [p] = await this.db.select().from(projects).where(eq(projects.id, t.projectId));
    const cols = (await this.db.select().from(boardColumns).where(eq(boardColumns.projectId, t.projectId))).filter((c) =>
      ['in arbeit', 'review'].includes(c.name.trim().toLowerCase()),
    );
    if (!cols.length) return [];
    const others = await this.db
      .select()
      .from(tickets)
      .where(
        and(
          eq(tickets.projectId, t.projectId),
          ne(tickets.id, t.id),
          isNull(tickets.archivedAt),
          inArray(tickets.columnId, cols.map((c) => c.id)),
        ),
      );
    if (!others.length) return [];
    const queued = new Set(
      (
        await this.db
          .select({ id: agentRuns.ticketId })
          .from(agentRuns)
          .where(and(inArray(agentRuns.ticketId, others.map((o) => o.id)), eq(agentRuns.status, 'queued')))
      ).map((r) => r.id),
    );
    return others
      .filter((o) => !queued.has(o.id) && fileListsOverlap(mine, parseTicketFiles(o.description)))
      .sort((a, b) => a.number - b.number)
      .map((o) => ticketKey(p!.key, o.number));
  }

  async blockers(key: string): Promise<TicketBlocker[]> {
    const { ticket, project } = await this.ticketByKey(key);
    const [full] = await this.withBlockers([toTicket(ticket, project.key, 0)]);
    return full!.blockedBy ?? [];
  }

  /**
   * Sets "ticket is blocked by blockerKey". Same project only; self reference and cycles are refused with 422.
   * The cycle check runs in a transaction under a per-project advisory lock, so two clients cannot close a cycle together.
   */
  async addDependency(key: string, blockerKey: string): Promise<Ticket> {
    const { ticket, project } = await this.ticketByKey(key);
    const { ticket: blocker } = await this.ticketByKey(blockerKey);
    if (blocker.id === ticket.id) throw new UnprocessableEntityException('Ein Ticket kann nicht auf sich selbst warten');
    if (blocker.projectId !== ticket.projectId)
      throw new UnprocessableEntityException('Das Vorgänger-Ticket muss im selben Projekt liegen');
    await this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'deps:' + project.id}))`);
      const edges = await tx
        .select({ from: ticketDependencies.ticketId, to: ticketDependencies.blockedById })
        .from(ticketDependencies)
        .innerJoin(tickets, eq(tickets.id, ticketDependencies.ticketId))
        .where(eq(tickets.projectId, project.id));
      // a cycle closes if the new blocker already waits (transitively) for this ticket
      const seen = new Set<string>();
      const stack = [blocker.id];
      while (stack.length) {
        const cur = stack.pop()!;
        if (cur === ticket.id)
          throw new UnprocessableEntityException(
            `Zyklus: ${ticketKey(project.key, blocker.number)} wartet bereits (direkt oder über andere Tickets) auf ${ticketKey(project.key, ticket.number)}`,
          );
        if (seen.has(cur)) continue;
        seen.add(cur);
        for (const e of edges) if (e.from === cur) stack.push(e.to);
      }
      await tx.insert(ticketDependencies).values({ ticketId: ticket.id, blockedById: blocker.id }).onConflictDoNothing();
    });
    return this.emitTicket(toTicket(ticket, project.key, await this.countComments(ticket.id)));
  }

  async removeDependency(key: string, blockerKey: string): Promise<Ticket> {
    const { ticket, project } = await this.ticketByKey(key);
    const { ticket: blocker } = await this.ticketByKey(blockerKey);
    await this.db
      .delete(ticketDependencies)
      .where(and(eq(ticketDependencies.ticketId, ticket.id), eq(ticketDependencies.blockedById, blocker.id)));
    return this.emitTicket(toTicket(ticket, project.key, await this.countComments(ticket.id)));
  }

  /** Tickets waiting for `ticketId`; their cards change when it moves in or out of "Fertig" or is deleted. */
  private async dependentIds(ticketId: string): Promise<string[]> {
    const rows = await this.db
      .select({ id: ticketDependencies.ticketId })
      .from(ticketDependencies)
      .where(eq(ticketDependencies.blockedById, ticketId));
    return rows.map((r) => r.id);
  }

  async emitTicketsById(ids: string[]): Promise<void> {
    if (!ids.length) return;
    const rows = await this.db
      .select({ t: tickets, p: projects.key, n: commentCount })
      .from(tickets)
      .innerJoin(projects, eq(projects.id, tickets.projectId))
      .where(inArray(tickets.id, ids));
    for (const r of await this.withBlockers(rows.map((x) => toTicket(x.t, x.p, x.n))))
      this.events.emit({ name: 'ticket.upserted', data: r });
  }

  /** One-time override of the lock: reset by the queue as soon as the next run starts. */
  async setForceStart(ticketId: string, value: boolean): Promise<void> {
    await this.db.update(tickets).set({ forceStart: value }).where(eq(tickets.id, ticketId));
  }

  async isForceStart(ticketId: string): Promise<boolean> {
    const [t] = await this.db.select({ f: tickets.forceStart }).from(tickets).where(eq(tickets.id, ticketId));
    return !!t?.f;
  }
}
