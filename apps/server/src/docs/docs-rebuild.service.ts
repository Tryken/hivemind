import { Injectable, Logger } from '@nestjs/common';
import { TicketDocService } from './ticket-doc.service';

export interface RebuildState {
  status: 'idle' | 'running' | 'done' | 'failed';
  done: number;
  total: number;
  error?: string;
}

/** HIVE-58: runs the one-off docs backfill in the background, one run per project, progress in memory. */
@Injectable()
export class DocsRebuildService {
  private readonly log = new Logger(DocsRebuildService.name);
  private readonly states = new Map<string, RebuildState>();

  constructor(private readonly tickets: TicketDocService) {}

  state(projectId: string): RebuildState {
    return this.states.get(projectId) ?? { status: 'idle', done: 0, total: 0 };
  }

  start(projectId: string): RebuildState {
    const current = this.state(projectId);
    if (current.status === 'running') return current;
    const s: RebuildState = { status: 'running', done: 0, total: 0 };
    this.states.set(projectId, s);
    void this.tickets
      .rebuild(projectId, (done, total) => {
        s.done = done;
        s.total = total;
      })
      .then(() => {
        s.status = 'done';
      })
      .catch((e: unknown) => {
        s.status = 'failed';
        s.error = e instanceof Error ? e.message : String(e);
        this.log.error(`Doku-Neuaufbau fehlgeschlagen (Projekt ${projectId}): ${s.error}`);
      });
    return s;
  }
}
