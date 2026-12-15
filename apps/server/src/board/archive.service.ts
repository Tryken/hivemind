import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit, ConflictException } from '@nestjs/common';
import { and, desc, eq, gte, ilike, inArray, isNotNull, isNull, lt, or, sql } from 'drizzle-orm';
import {
  ARCHIVE_RUN_ACTIVE_MESSAGE,
  DEFAULT_ARCHIVE_AFTER_DAYS,
  ArchiveAfterDaysSchema,
  type GlobalSettings,
  type Ticket,
  type UpdateGlobalSettingsInput,
} from '@ab/shared';
import { DB, type Db } from '../db/db';
import { agentRuns, appSettings, boardColumns, projects, tickets } from '../db/schema';
import { EventsService } from '../events/events.service';
import { BoardService, toTicket } from './board.service';

const SETTING_KEY = 'archiveAfterDays';
const DAY_MS = 86_400_000;
/** The job runs hourly; archiving has day granularity. */
export const ARCHIVE_INTERVAL_MS = 60 * 60 * 1000;
export type SearchScope = 'all' | 'active' | 'archived';

/** HIVE-3: archives tickets after N days in "Fertig", restores them, holds the global setting. */
@Injectable()
export class ArchiveService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(ArchiveService.name);
  private timer: NodeJS.Timeout | null = null;

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly events: EventsService,
    private readonly board: BoardService,
  ) {}

  onModuleInit(): void {
    if (process.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => {
      this.runOnce().catch((e: unknown) => this.log.error(e instanceof Error ? e.message : 'archive job failed'));
    }, ARCHIVE_INTERVAL_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  // ---------- settings ----------
  async globalSettings(): Promise<GlobalSettings> {
    const [row] = await this.db.select().from(appSettings).where(eq(appSettings.key, SETTING_KEY));
    const parsed = ArchiveAfterDaysSchema.safeParse(row?.value);
    return { archiveAfterDays: parsed.success ? parsed.data : DEFAULT_ARCHIVE_AFTER_DAYS };
  }

  async updateGlobalSettings(input: UpdateGlobalSettingsInput): Promise<GlobalSettings> {
    if (input.archiveAfterDays !== undefined)
      await this.db
        .insert(appSettings)
        .values({ key: SETTING_KEY, value: input.archiveAfterDays })
        .onConflictDoUpdate({ target: appSettings.key, set: { value: input.archiveAfterDays } });
    const dto = await this.globalSettings();
    this.events.emit({ name: 'settings.changed', data: dto });
    return dto;
  }

  /** Project value wins over the global one. */
  effectiveDays(projectOverride: number | null | undefined, global: number): number {
    return projectOverride ?? global;
  }

  // ---------- job ----------
  /**
   * Archives every ticket that rested longer than N days in "Fertig". One conditional UPDATE per project
   * (status, doneAt and archivedAt in the WHERE), so concurrent instances never archive a ticket twice.
   * Tickets with an active run are skipped. Returns the archived tickets.
   */
  async runOnce(now: Date = new Date()): Promise<Ticket[]> {
    const global = (await this.globalSettings()).archiveAfterDays;
    const all = await this.db.select().from(projects);
    const archived: Ticket[] = [];
    for (const p of all) {
      const cutoff = new Date(now.getTime() - this.effectiveDays(p.archiveAfterDays, global) * DAY_MS);
      const doneColumns = this.db
        .select({ id: boardColumns.id })
        .from(boardColumns)
        .where(and(eq(boardColumns.projectId, p.id), sql`lower(${boardColumns.name}) = 'fertig'`));
      // qualified by hand, see commentCount in board.service
      const noActiveRun = sql`not exists (select 1 from agent_runs r where r.ticket_id = "tickets"."id" and r.status in ('queued', 'running', 'waiting'))`;
      const rows = await this.db
        .update(tickets)
        .set({ archivedAt: now })
        .where(
          and(
            eq(tickets.projectId, p.id),
            isNull(tickets.archivedAt),
            isNotNull(tickets.doneAt),
            lt(tickets.doneAt, cutoff),
            inArray(tickets.columnId, doneColumns),
            noActiveRun,
          ),
        )
        .returning();
      for (const columnId of new Set(rows.map((r) => r.columnId))) await this.densify(columnId);
      for (const r of rows) archived.push(await this.emit(r, p.key));
    }
    return archived;
  }

  private async densify(columnId: string): Promise<void> {
    await this.db.execute(sql`
      update tickets t set position = r.rn - 1
      from (select id, row_number() over (order by position, created_at) as rn
            from tickets where column_id = ${columnId} and archived_at is null) r
      where t.id = r.id and t.position <> r.rn - 1`);
    const positions = await this.db
      .select({ id: tickets.id, columnId: tickets.columnId, position: tickets.position, projectId: tickets.projectId })
      .from(tickets)
      .where(and(eq(tickets.columnId, columnId), isNull(tickets.archivedAt)));
    const projectId = positions[0]?.projectId;
    if (projectId)
      this.events.emit({
        name: 'tickets.reordered',
        data: { projectId, positions: positions.map(({ id, columnId: c, position }) => ({ id, columnId: c, position })) },
      });
  }

  private async emit(row: typeof tickets.$inferSelect, projectKey: string): Promise<Ticket> {
    const [dto] = await this.board.withBlockers([toTicket(row, projectKey, await this.board.countComments(row.id))]);
    this.events.emit({ name: 'ticket.upserted', data: dto! });
    return dto!;
  }

  // ---------- manual archive (HIVE-152) ----------
  /**
   * Archives one ticket by hand. The column stays on the ticket, so "Wiederherstellen" puts it back there.
   * An active run blocks it (409 ARCHIVE_RUN_ACTIVE_MESSAGE) unless `stopRuns` is set; then the runs are stopped
   * in the same step. The conditional UPDATE keeps a double click from archiving twice.
   */
  async archive(key: string, stopRuns = false): Promise<Ticket> {
    const { ticket, project } = await this.board.ticketByKey(key);
    if (ticket.archivedAt) throw new ConflictException('Das Ticket ist schon archiviert');
    const active = await this.db
      .select({ id: agentRuns.id, machineId: agentRuns.machineId, status: agentRuns.status })
      .from(agentRuns)
      .where(and(eq(agentRuns.ticketId, ticket.id), inArray(agentRuns.status, ['queued', 'running', 'waiting'])));
    if (active.length && !stopRuns) throw new ConflictException(ARCHIVE_RUN_ACTIVE_MESSAGE);
    const row = await this.db.transaction(async (tx) => {
      const [r] = await tx
        .update(tickets)
        .set({ archivedAt: new Date() })
        .where(and(eq(tickets.id, ticket.id), isNull(tickets.archivedAt)))
        .returning();
      if (r && active.length)
        await tx
          .update(agentRuns)
          .set({ status: 'stopped' })
          .where(inArray(agentRuns.id, active.map((a) => a.id)));
      return r;
    });
    if (!row) throw new ConflictException('Das Ticket ist schon archiviert');
    const cancel = active.filter((a): a is { id: string; machineId: string; status: typeof a.status } => a.status === 'running' && !!a.machineId);
    if (cancel.length) this.events.emit({ name: 'runs.cancel', data: { runs: cancel.map(({ id, machineId }) => ({ id, machineId })) } });
    await this.densify(ticket.columnId);
    return this.emit(row, project.key);
  }

  // ---------- restore ----------
  /**
   * Back to the top of its column, visible again. `position` (undo of a manual archive) puts it back exactly.
   * `doneAt` starts anew only for tickets that were done.
   */
  async restore(key: string, position = 0): Promise<Ticket> {
    const { ticket, project } = await this.board.ticketByKey(key);
    if (!ticket.archivedAt) throw new ConflictException('Das Ticket ist nicht archiviert');
    const now = new Date();
    const row = await this.db.transaction(async (tx) => {
      const [{ n }] = (await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(tickets)
        .where(and(eq(tickets.columnId, ticket.columnId), isNull(tickets.archivedAt)))) as [{ n: number }];
      const pos = Math.max(0, Math.min(position, n));
      await tx
        .update(tickets)
        .set({ position: sql`${tickets.position} + 1` })
        .where(and(eq(tickets.columnId, ticket.columnId), isNull(tickets.archivedAt), gte(tickets.position, pos)));
      const [r] = await tx
        .update(tickets)
        .set({ archivedAt: null, doneAt: ticket.doneAt ? now : null, position: pos, updatedAt: now })
        .where(and(eq(tickets.id, ticket.id), isNotNull(tickets.archivedAt)))
        .returning();
      return r;
    });
    if (!row) throw new ConflictException('Das Ticket ist nicht archiviert');
    const positions = await this.db
      .select({ id: tickets.id, columnId: tickets.columnId, position: tickets.position })
      .from(tickets)
      .where(and(eq(tickets.columnId, ticket.columnId), isNull(tickets.archivedAt)));
    this.events.emit({ name: 'tickets.reordered', data: { projectId: project.id, positions } });
    return this.emit(row, project.key);
  }

  // ---------- search / archive list ----------
  async search(projectKey: string, q: string, scope: SearchScope, limit = 100): Promise<Ticket[]> {
    const p = await this.board.projectByKey(projectKey);
    const term = q.trim();
    const like = `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const keyNumber = /^(?:[a-z][a-z0-9]{1,9}-)?(\d+)$/i.exec(term)?.[1];
    const conds = [
      eq(tickets.projectId, p.id),
      scope === 'archived' ? isNotNull(tickets.archivedAt) : scope === 'active' ? isNull(tickets.archivedAt) : undefined,
      term
        ? or(
            ilike(tickets.title, like),
            ilike(tickets.description, like),
            keyNumber ? eq(tickets.number, Number(keyNumber)) : undefined,
          )
        : undefined,
    ];
    const rows = await this.db
      .select({ t: tickets, n: sql<number>`(select count(*)::int from comments c where c.ticket_id = "tickets"."id")` })
      .from(tickets)
      .where(and(...conds))
      .orderBy(desc(sql`coalesce(${tickets.archivedAt}, ${tickets.updatedAt})`))
      .limit(limit);
    return rows.map((r) => toTicket(r.t, p.key, r.n));
  }
}
