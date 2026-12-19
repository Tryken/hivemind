import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { Inject } from '@nestjs/common';
import { CONFIG, type AppConfig } from '../config';
import { NotificationsService } from '../notifications/notifications.service';
import { BoardService } from '../board/board.service';
import { RunRetryService } from './run-retry.service';
import { RunControlService, type StalledTicket } from './run-control.service';

const CHECK_MS = 30_000;

/** HIVE-180: tells the inbox once per stall when a ticket in an agent column has no run and no wait reason. */
@Injectable()
export class StallAlarmService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('StallAlarm');
  private timer: NodeJS.Timeout | null = null;
  /** ticket key -> stall start; a key stays here until the stall is over, so there is one message per stall. */
  private readonly alarmed = new Map<string, string>();

  constructor(
    @Inject(CONFIG) private readonly config: AppConfig,
    private readonly control: RunControlService,
    private readonly board: BoardService,
    private readonly notifications: NotificationsService,
    private readonly retry: RunRetryService,
  ) {}

  onModuleInit(): void {
    if (this.config.env === 'test') return;
    this.timer = setInterval(() => void this.check().catch((e) => this.log.warn(String(e))), CHECK_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** One pass; returns the keys newly reported. */
  async check(): Promise<string[]> {
    const stalled = await this.control.stalled();
    const keys = new Set(stalled.map((s) => s.ticket));
    for (const k of this.alarmed.keys())
      if (!keys.has(k)) {
        this.alarmed.delete(k);
        this.retry.clearEscalation(k);
      }
    const fresh: string[] = [];
    for (const s of stalled) {
      if (this.alarmed.has(s.ticket)) continue;
      this.alarmed.set(s.ticket, s.since);
      const { ticket } = await this.board.ticketByKey(s.ticket);
      await this.notifications.create('failed', stallMessage(s), ticket.id);
      fresh.push(s.ticket);
      // HIVE-269: the orchestrator looks at it first (once per stall; skipped if the retry service already told it)
      if (!this.retry.wasEscalated(s.ticket)) await this.retry.escalate(s.ticket, null, 0).catch((e) => this.log.warn(String(e)));
    }
    return fresh;
  }
}

export function stallMessage(s: StalledTicket): string {
  const at = (iso: string) => new Date(iso).toLocaleString('de-DE', { timeZone: 'Europe/Berlin' });
  const run = s.lastRun ? `${s.lastRun.role} ${s.lastRun.status} (${at(s.lastRun.at)})` : 'noch keiner';
  const comment = s.lastComment ? `${s.lastComment.by}: ${s.lastComment.text}` : 'keiner';
  return `Stillstand: ${s.ticket} liegt seit ${at(s.since)} (${s.minutes} Min) in „${s.column}“ ohne Lauf. Letzter Lauf: ${run}. Letzter Kommentar: ${comment}`;
}
