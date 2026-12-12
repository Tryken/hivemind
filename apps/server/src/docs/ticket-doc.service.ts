import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { isDoneColumn, type BoardEvent } from '@ab/shared';
import { BoardService } from '../board/board.service';
import { EventsService } from '../events/events.service';
import { DocsService } from './docs.service';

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
  async rebuild(projectId: string, onProgress?: (done: number, total: number) => void): Promise<number> {
    const ids = await this.board.finishedTicketIds(projectId);
    let done = 0;
    for (const id of ids) {
      if (await this.syncTicket(id).catch(() => false)) done++;
      onProgress?.(done, ids.length);
      // give the event loop air: the embedder is synchronous
      await new Promise((r) => setImmediate(r));
    }
    return done;
  }
}
