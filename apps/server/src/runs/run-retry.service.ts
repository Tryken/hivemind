import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { desc, eq } from 'drizzle-orm';
import { isDoneColumn, type RunnableRole } from '@ab/shared';
import { DB, type Db } from '../db/db';
import { boardColumns, comments, projects, tickets } from '../db/schema';
import { BoardService } from '../board/board.service';
import { ChatService } from './chat.service';
import { QueueService } from './queue.service';
import { RunsService, type RunRow } from './runs.service';

/** HIVE-269: a failed run is planned again at most this often, after these delays (minutes). */
export const RETRY_DELAYS_MIN = [2, 10] as const;

/**
 * HIVE-269: failed runs of tickets in agent columns are retried automatically (2 and 10 min later). If the last
 * retry fails too, or the stall alarm reports a ticket without run, the orchestrator gets exactly one chat message.
 * The counter is derived from the run history (consecutive failed runs of the same role), so it survives restarts.
 */
@Injectable()
export class RunRetryService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('RunRetry');
  private readonly timers = new Map<string, NodeJS.Timeout>();
  /** ticket key -> column id the orchestrator was told about; one message per stall. */
  private readonly escalated = new Map<string, string>();

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly runs: RunsService,
    private readonly queue: QueueService,
    private readonly board: BoardService,
    private readonly chat: ChatService,
  ) {}

  onModuleInit(): void {
    this.runs.onFailed((run) => void this.handleFailed(run).catch((e) => this.log.warn(String(e))));
  }

  onModuleDestroy(): void {
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
  }

  wasEscalated(ticketKey: string): boolean {
    return this.escalated.has(ticketKey);
  }

  /** Forgets the "orchestrator told" mark (stall is over). */
  clearEscalation(ticketKey: string): void {
    this.escalated.delete(ticketKey);
  }

  /** Consecutive failed runs of the ticket by the same role, newest first. */
  async failureCount(ticketId: string, role: string): Promise<number> {
    let n = 0;
    for (const r of await this.runs.recentForTicket(ticketId, 10)) {
      if (r.status !== 'failed' || r.role !== role) break;
      n++;
    }
    return n;
  }

  /** Why a retry must not happen now (null = fine). */
  private async blocker(run: RunRow): Promise<string | null> {
    if (!run.ticketId) return 'kein Ticket';
    const [t] = await this.db.select().from(tickets).where(eq(tickets.id, run.ticketId));
    if (!t || t.archivedAt) return 'Ticket weg';
    if (t.loopReason) return 'Schleifenbremse';
    const [p] = await this.db.select().from(projects).where(eq(projects.id, t.projectId));
    if (!p) return 'Projekt weg';
    if (p.paused) return 'Projekt pausiert';
    const [col] = await this.db.select().from(boardColumns).where(eq(boardColumns.id, t.columnId));
    if (!col || isDoneColumn(col.name) || col.triggerRole !== run.role) return 'keine Agenten-Spalte dieser Rolle';
    const state = this.queue.waitState({ ...run, status: 'queued' }, p, 0);
    if (state && state.type !== 'queued') return state.text; // 5h limit, budget, machine offline
    return null;
  }

  async handleFailed(run: RunRow): Promise<void> {
    if (!run.ticketId || run.role === 'orchestrator') return;
    const [t] = await this.db.select().from(tickets).where(eq(tickets.id, run.ticketId));
    if (!t) return;
    const [p] = await this.db.select().from(projects).where(eq(projects.id, t.projectId));
    if (!p) return;
    const key = `${p.key}-${t.number}`;
    const failures = await this.failureCount(run.ticketId, run.role);
    if (failures <= 1) this.escalated.delete(key);
    if (await this.blocker(run)) return;
    const attempt = failures; // 1 -> first retry
    if (attempt <= RETRY_DELAYS_MIN.length) {
      const total = RETRY_DELAYS_MIN.length;
      await this.board.addComment(
        key,
        { role: run.role as RunnableRole, name: 'Hivemind' },
        `Lauf gescheitert: ${run.error ?? 'unbekannter Fehler'}. Neuer Versuch ${attempt}/${total}`,
      );
      this.schedule(key, run, RETRY_DELAYS_MIN[attempt - 1]! * 60_000);
      return;
    }
    await this.escalate(key, run, failures);
  }

  private schedule(key: string, run: RunRow, ms: number): void {
    const old = this.timers.get(key);
    if (old) clearTimeout(old);
    const timer = setTimeout(() => {
      this.timers.delete(key);
      void this.fire(run).catch((e) => this.log.warn(String(e)));
    }, ms);
    timer.unref?.();
    this.timers.set(key, timer);
  }

  private async fire(run: RunRow): Promise<void> {
    if (await this.blocker(run)) return; // the stall alarm will pick the ticket up if it stays idle
    await this.runs.enqueue(run.ticketId!, run.role as RunnableRole);
    await this.queue.tick();
  }

  /** One chat message to the orchestrator of the project per stall. */
  async escalate(key: string, run: RunRow | null, failures: number): Promise<boolean> {
    const { ticket, project } = await this.board.ticketByKey(key);
    if (this.escalated.has(key)) return false;
    this.escalated.set(key, ticket.columnId);
    const [col] = await this.db.select().from(boardColumns).where(eq(boardColumns.id, ticket.columnId));
    const [c] = await this.db
      .select({ by: comments.authorName, body: comments.body })
      .from(comments)
      .where(eq(comments.ticketId, ticket.id))
      .orderBy(desc(comments.createdAt))
      .limit(1);
    await this.chat.send(
      escalationMessage({
        key,
        column: col?.name ?? '?',
        error: run?.error ?? null,
        lastComment: c ? `${c.by}: ${c.body.slice(0, 300)}` : null,
        runs: failures,
      }),
      project.key,
    );
    return true;
  }
}

export function escalationMessage(i: {
  key: string;
  column: string;
  error: string | null;
  lastComment: string | null;
  runs: number;
}): string {
  return [
    `Das Ticket ${i.key} steckt fest und braucht deinen Blick.`,
    `Spalte: ${i.column}`,
    i.runs > 0 ? `Gescheiterte Läufe in Folge: ${i.runs} (inklusive der automatischen Wiederholungen)` : 'Es gibt keinen Lauf für das Ticket.',
    `Letzter Fehler: ${i.error ?? 'keiner bekannt'}`,
    `Letzter Kommentar: ${i.lastComment ?? 'keiner'}`,
    'Bitte finde die Ursache und löse sie im eigenen Projekt, zum Beispiel mit einem Hinweis im Ticket oder einem neuen Start. Erteile nur Freigaben, die dir erlaubt sind (HIVE-253). Wenn du es nicht lösen kannst, schreibe Sven mit einer Begründung in den Posteingang.',
  ].join('\n');
}
