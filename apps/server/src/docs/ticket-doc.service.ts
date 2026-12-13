import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { isDoneColumn, type BoardEvent } from '@ab/shared';
import { BoardService } from '../board/board.service';
import { EventsService } from '../events/events.service';
import { DocsService } from './docs.service';

export const STEP_TIMEOUT_MS = 2 * 60_000;

/** HIVE-92: a hanging step (model, graph) must fail the rebuild with a reason instead of running forever. */
export function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: NodeJS.Timeout;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Zeitüberschreitung (${Math.round(ms / 1000)} s): ${what}`)), ms);
  });
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
}

/**
 * HIVE-58: a ticket entering "Fertig" gets its doc node (id = ticket key, so repeated moves update it).
 * The merge run of the reviewer only refreshes the repo docs (local app), never the ticket node.
 */
@Injectable()
export class TicketDocService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(TicketDocService.name);
  private unsubscribe?: () => void;

  constructor(
    private readonly events: EventsService,
    private readonly board: BoardService,
    private readonly docs: DocsService,
  ) {}

  onModuleInit(): void {
    this.unsubscribe = this.events.subscribe((e) => void this.onEvent(e));
  }

  onModuleDestroy(): void {
    this.unsubscribe?.();
  }

  async onEvent(e: BoardEvent): Promise<void> {
    if (e.name !== 'ticket.entered') return;
    try {
      const cols = await this.board.columnsOf(e.data.projectId);
      const col = cols.find((c) => c.id === e.data.columnId);
      if (!col || !isDoneColumn(col.name)) return;
      await this.syncTicket(e.data.ticketId);
    } catch (err) {
      this.log.warn(`Ticket-Doku nicht aktualisiert: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /** Builds and stores the doc node of one ticket. Returns false if the ticket no longer exists. */
  async syncTicket(ticketId: string): Promise<boolean> {
    const src = await this.board.ticketDocSource(ticketId);
    if (!src) return false;
    await this.docs.ensureReady();
    await this.docs.upsertTicketDoc(src.projectId, src);
    return true;
  }

  /** Rebuild: all tickets in "Fertig" and the archive. `onProgress` is called after each ticket. */
  async rebuild(
    projectId: string,
    onProgress?: (done: number, total: number) => void,
    stepTimeoutMs = STEP_TIMEOUT_MS,
  ): Promise<number> {
    const ids = await withTimeout(this.board.finishedTicketIds(projectId), stepTimeoutMs, 'Ticketliste lesen');
    let done = 0;
    onProgress?.(0, ids.length);
    for (const id of ids) {
      const ok = await withTimeout(
        this.syncTicket(id).catch((err: unknown) => {
          this.log.warn(`Ticket ${id} nicht indexiert: ${err instanceof Error ? err.message : String(err)}`);
          return false;
        }),
        stepTimeoutMs,
        `Ticket ${id} indexieren`,
      );
      if (ok) done++;
      onProgress?.(done, ids.length);
      // give the event loop air: the embedder is synchronous
      await new Promise((r) => setImmediate(r));
    }
    return done;
  }
}
