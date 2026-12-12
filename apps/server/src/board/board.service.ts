import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, count, desc, eq, gt, gte, isNull, lt, ne, or, sql } from 'drizzle-orm';
import {
  BOARD_PAGE_SIZE,
  COMMENT_PAGE_SIZE,
  answersAsText,
  DEFAULT_AGENT_CONFIG,
  mergeAgentConfig,
  type AgentRole,
  type Answers,
  type StoredQuestion,
  DEFAULT_COLUMNS,
  LEGACY_WAIT_COLUMN_NAME,
  WAIT_COLUMN_NAME,
  isWaitColumnName,
  type SystemTag,
  isDoneColumn,
  parseTicketKey,
  ticketKey,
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
} from '@ab/shared';
import { DB, type Db } from '../db/db';
import { agentRuns, attachments, boardColumns, comments, machines, projects, serverSettings, tickets, users } from '../db/schema';
import { EventsService } from '../events/events.service';

type ProjectRow = typeof projects.$inferSelect;
type ColumnRow = typeof boardColumns.$inferSelect;
type TicketRow = typeof tickets.$inferSelect;
type CommentRow = typeof comments.$inferSelect;

export const toProject = (p: ProjectRow): Project => ({
  id: p.id,
  key: p.key,
  name: p.name,
  paused: p.paused,
  machineId: p.machineId,
  repoPath: p.repoPath,
  maxParallelAgents: p.maxParallelAgents,
  runLocation: p.runLocation === 'server' ? 'server' : 'local',
  archiveAfterDays: p.archiveAfterDays,
  createdAt: p.createdAt.toISOString(),
});
const toColumn = (c: ColumnRow): Column => ({
  id: c.id,
  projectId: c.projectId,
  name: c.name,
  position: c.position,
  triggerRole: c.triggerRole,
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
  priority: t.priority,
  storyPoints: t.storyPoints as Ticket['storyPoints'],
  assignedRole: t.assignedRole,
  commentCount,
  tags: t.tags,
  systemTags: t.systemTags,
  createdAt: t.createdAt.toISOString(),
  updatedAt: t.updatedAt.toISOString(),
  doneAt: t.doneAt?.toISOString() ?? null,
  archivedAt: t.archivedAt?.toISOString() ?? null,
});
export const toComment = (c: CommentRow): Comment => ({
  id: c.id,
  ticketId: c.ticketId,
  authorRole: c.authorRole,
  authorName: c.authorName,
  body: c.body,
  summary: c.summary,
  question: (c.question as StoredQuestion | null) ?? null,
  answers: (c.answers as Answers | null) ?? null,
  createdAt: c.createdAt.toISOString(),
});

export const toAttachment = (a: typeof attachments.$inferSelect): Attachment => ({
  id: a.id,
  ticketId: a.ticketId,
  fileName: a.fileName,
  mimeType: a.mimeType,
  sizeBytes: a.sizeBytes,
  createdAt: a.createdAt.toISOString(),
});

// Qualified by hand: drizzle drops table prefixes in single-table selects, which would bind `id` to the subquery.
const commentCount = sql<number>`(select count(*)::int from comments c where c.ticket_id = "tickets"."id")`;

/** F-01, F-03, F-04: projects, dynamic columns, tickets with positions, human comments. Emits live events. */
@Injectable()
export class BoardService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly events: EventsService,
  ) {}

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
          ...(input.maxParallelAgents ? { maxParallelAgents: input.maxParallelAgents } : {}),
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
          DEFAULT_COLUMNS.map((c, i) => ({ projectId: p!.id, name: c.name, triggerRole: c.triggerRole, position: i })),
        );
      return p!;
    });
    const dto = toProject(project);
    this.events.emit({ name: 'project.upserted', data: dto });
    return dto;
  }

  async projectSettings(key: string): Promise<ProjectSettings> {
    const p = await this.projectByKey(key);
    return { ...toProject(p), projectDoc: p.projectDoc };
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
    const [row] = await this.db.update(projects).set(input).where(eq(projects.id, p.id)).returning();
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
      tickets: rows.map((r) => toTicket(r.t, p.key, r.n)),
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
    return rows.map((r) => toTicket(r.t, p!.key, r.n));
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
      .values({ projectId: p.id, name: input.name, position: Number(n) })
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
    order.splice(target, 0, { ...col, name: input.name ?? col.name });
    const changed = await this.db.transaction(async (tx) =>
      Promise.all(
        order.map(async (c, position) => {
          const [row] = await tx
            .update(boardColumns)
            .set({ position, name: c.name })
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
          description: input.description ?? '',
          priority: input.priority ?? 2,
          storyPoints: input.storyPoints ?? null,
        })
        .returning();
      return t!;
    });
    const dto = this.emitTicket(toTicket(row, p.key, 0));
    this.events.emit({ name: 'ticket.entered', data: { ticketId: row.id, projectId: p.id, columnId } });
    return dto;
  }

  async ticketDetail(key: string): Promise<TicketDetail> {
    const { ticket, project } = await this.ticketByKey(key);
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
    return {
      ticket: toTicket(ticket, project.key, await this.countComments(ticket.id)),
      comments: list.map(toComment),
      attachments: files.map(toAttachment),
    };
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
    const [row] = await this.db
      .update(tickets)
      .set({ ...input, updatedAt: new Date() })
      .where(eq(tickets.id, ticket.id))
      .returning();
    return this.emitTicket(toTicket(row!, project.key, await this.countComments(ticket.id)));
  }

  /** Moves a ticket to (column, position) and closes the gaps; one transaction, so positions stay dense. */
  async moveTicket(key: string, input: MoveTicketInput): Promise<Ticket> {
    const { ticket, project } = await this.ticketByKey(key);
    const target = await this.column(input.columnId);
    if (target.projectId !== project.id) throw new NotFoundException('Spalte gehört nicht zu diesem Projekt');
    if (ticket.archivedAt) throw new ConflictException('Das Ticket ist archiviert. Stelle es zuerst wieder her');
    const [fromCol] = await this.db.select().from(boardColumns).where(eq(boardColumns.id, ticket.columnId));
    const wasDone = !!fromCol && isDoneColumn(fromCol.name);
    const toDone = isDoneColumn(target.name);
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
          ...(isWaitColumnName(target.name) ? {} : { systemTags: [] }),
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
    const dto = this.emitTicket(toTicket(moved, project.key, await this.countComments(ticket.id)));
    if (ticket.columnId !== target.id)
      this.events.emit({
        name: 'ticket.entered',
        data: { ticketId: ticket.id, projectId: project.id, columnId: target.id },
      });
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
    await this.db.transaction(async (tx) => {
      await tx.delete(tickets).where(eq(tickets.id, ticket.id));
      if (!ticket.archivedAt)
        await tx
        .update(tickets)
        .set({ position: sql`${tickets.position} - 1` })
        .where(and(eq(tickets.columnId, ticket.columnId), gt(tickets.position, ticket.position)));
    });
    this.events.emit({ name: 'ticket.deleted', data: { id: ticket.id, projectId: ticket.projectId } });
  }

  // ---------- comments ----------
  async addHumanComment(key: string, userId: string, input: CreateCommentInput): Promise<Comment> {
    const [user] = await this.db.select({ username: users.username }).from(users).where(eq(users.id, userId));
    return this.addComment(key, { role: 'human', name: user?.username ?? 'Du' }, input.body);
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
    this.emitTicket(toTicket(ticket, project.key, await this.countComments(ticket.id)));
    return comment;
  }

  /** F-08: answers are stored on the question, echoed as a comment, and the ticket goes back to the agent. */
  async answerQuestion(key: string, commentId: string, userId: string, answers: Answers): Promise<Comment> {
    const { ticket } = await this.ticketByKey(key);
    const [row] = await this.db
      .select()
      .from(comments)
      .where(and(eq(comments.id, commentId), eq(comments.ticketId, ticket.id)));
    if (!row?.question) throw new NotFoundException('Rückfrage nicht gefunden');
    if (row.answers) throw new ConflictException('Diese Rückfrage ist schon beantwortet');
    const question = row.question as StoredQuestion;
    const [updated] = await this.db.update(comments).set({ answers }).where(eq(comments.id, commentId)).returning();
    const [user] = await this.db.select({ username: users.username }).from(users).where(eq(users.id, userId));
    const permission = question.permission;
    let text = `Antworten:\n${answersAsText(question, answers)}`;
    if (permission) {
      if (answers.decision === 'allow') {
        await this.allowCommand(ticket.projectId, permission.prefix);
        text = `Freigabe erteilt: „${permission.prefix}“ ist ab jetzt erlaubt.`;
      } else {
        text = `Freigabe abgelehnt: „${permission.command}“ ist nicht erlaubt. Mach ohne diesen Befehl weiter.`;
      }
    }
    await this.addComment(key, { role: 'human', name: user?.username ?? 'Du' }, text);
    await this.clearSystemTags(key);
    if (question.returnColumnId) {
      const [col] = await this.db.select().from(boardColumns).where(eq(boardColumns.id, question.returnColumnId));
      if (col) await this.moveTicket(key, { columnId: col.id, position: 0 });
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
    // HIVE-22: old agent prompts say "Rückfrage" / "Freigabe"; both mean the shared column
    if (wanted === LEGACY_WAIT_COLUMN_NAME.toLowerCase() || wanted === 'freigabe')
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
    if (!ticket.systemTags.length) return;
    const [row] = await this.db.update(tickets).set({ systemTags: [] }).where(eq(tickets.id, ticket.id)).returning();
    this.emitTicket(toTicket(row!, project.key, await this.countComments(ticket.id)));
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
      .where(eq(boardColumns.projectId, projectId))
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
    const [{ n }] = (await this.db.select({ n: count() }).from(comments).where(eq(comments.ticketId, ticketId))) as [
      { n: number },
    ];
    return Number(n);
  }

  private emitColumn(c: ColumnRow): Column {
    const dto = toColumn(c);
    this.events.emit({ name: 'column.upserted', data: dto });
    return dto;
  }

  private emitTicket(t: Ticket): Ticket {
    this.events.emit({ name: 'ticket.upserted', data: t });
    return t;
  }
}
