import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { epicProgress, isDoneColumn, type Epic, type EpicWithProgress } from '@ab/shared';
import { DB, type Db } from '../db/db';
import { boardColumns, epics, tickets } from '../db/schema';
import { BoardService } from './board.service';

type EpicRow = typeof epics.$inferSelect;

const toEpic = (e: EpicRow): Epic => ({
  id: e.id,
  projectId: e.projectId,
  name: e.name,
  createdAt: e.createdAt.toISOString(),
});

/** HIVE-185: epic CRUD, ticket assignment and progress. Progress is always computed from the tickets, never stored. */
@Injectable()
export class EpicsService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly board: BoardService,
  ) {}

  private async epicById(id: string): Promise<EpicRow> {
    const [e] = await this.db.select().from(epics).where(eq(epics.id, id));
    if (!e) throw new NotFoundException('Epic nicht gefunden');
    return e;
  }

  /** Done/total tickets and points per epic id, read in one query (a consistent snapshot of the ticket states). */
  private async progressOf(epicIds: string[]): Promise<Map<string, ReturnType<typeof epicProgress>>> {
    const out = new Map<string, ReturnType<typeof epicProgress>>();
    if (!epicIds.length) return out;
    const rows = await this.db
      .select({ epicId: tickets.epicId, points: tickets.storyPoints, column: boardColumns.name })
      .from(tickets)
      .innerJoin(boardColumns, eq(boardColumns.id, tickets.columnId))
      .where(inArray(tickets.epicId, epicIds));
    for (const id of epicIds)
      out.set(
        id,
        epicProgress(
          rows.filter((r) => r.epicId === id).map((r) => ({ storyPoints: r.points, done: isDoneColumn(r.column) })),
        ),
      );
    return out;
  }

  async list(projectKey: string): Promise<EpicWithProgress[]> {
    const p = await this.board.projectByKey(projectKey);
    const rows = await this.db.select().from(epics).where(eq(epics.projectId, p.id)).orderBy(asc(epics.createdAt));
    const progress = await this.progressOf(rows.map((r) => r.id));
    return rows.map((r) => ({ ...toEpic(r), progress: progress.get(r.id)! }));
  }

  async get(id: string): Promise<EpicWithProgress> {
    const e = await this.epicById(id);
    return { ...toEpic(e), progress: (await this.progressOf([id])).get(id)! };
  }

  async create(projectKey: string, name: string): Promise<EpicWithProgress> {
    const p = await this.board.projectByKey(projectKey);
    const [e] = await this.db.insert(epics).values({ projectId: p.id, name }).returning();
    return this.get(e!.id);
  }

  async rename(id: string, name: string): Promise<EpicWithProgress> {
    await this.epicById(id);
    await this.db.update(epics).set({ name }).where(eq(epics.id, id));
    return this.get(id);
  }

  /** Deletes only the epic; its tickets stay and lose the assignment (FK set null). */
  async remove(id: string): Promise<{ ok: true }> {
    await this.epicById(id);
    const members = await this.db.select({ id: tickets.id }).from(tickets).where(eq(tickets.epicId, id));
    await this.db.delete(epics).where(eq(epics.id, id));
    await this.board.emitTicketsById(members.map((m) => m.id));
    return { ok: true };
  }

  /** `epicId` null removes the assignment. The epic must belong to the project of the ticket. */
  async assign(ticketKey: string, epicId: string | null): Promise<{ ok: true }> {
    const { ticket } = await this.board.ticketByKey(ticketKey);
    if (epicId) {
      const e = await this.epicById(epicId);
      if (e.projectId !== ticket.projectId) throw new BadRequestException('Das Epic gehört zu einem anderen Projekt');
    }
    await this.db
      .update(tickets)
      .set({ epicId, updatedAt: new Date() })
      .where(and(eq(tickets.id, ticket.id)));
    await this.board.emitTicketsById([ticket.id]);
    return { ok: true };
  }
}
