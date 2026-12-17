import { Inject, Injectable, Optional } from '@nestjs/common';
import { desc, eq, inArray, isNull } from 'drizzle-orm';
import { ticketKey as formatKey, type Notification, type NotificationKind, type PushType } from '@ab/shared';
import { PushService } from '../push/push.service';
import { DB, type Db } from '../db/db';
import { notifications, projects, tickets } from '../db/schema';
import { EventsService } from '../events/events.service';

const PUSH_TITLES: Record<PushType, string> = {
  question: 'Neue Rückfrage',
  approval: 'Neue Freigabe',
  ready: 'Bereit zum Testen',
  failed: 'Fehler',
  limit: 'Limit erreicht',
};

/** F-07: bell entries. Created by the agent runner (M4) and limit handling; read state per entry. HIVE-104: also sent as push. */
@Injectable()
export class NotificationsService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly events: EventsService,
    @Optional() private readonly push?: PushService,
  ) {}

  async list(limit = 50): Promise<Notification[]> {
    const rows = await this.db
      .select({ n: notifications, number: tickets.number, key: projects.key })
      .from(notifications)
      .leftJoin(tickets, eq(tickets.id, notifications.ticketId))
      .leftJoin(projects, eq(projects.id, tickets.projectId))
      .orderBy(desc(notifications.createdAt))
      .limit(limit);
    return rows.map((r) => ({
      id: r.n.id,
      kind: r.n.kind as NotificationKind,
      title: r.n.title,
      ticketKey: r.key && r.number != null ? formatKey(r.key, r.number) : null,
      projectKey: r.key ?? null,
      read: r.n.readAt !== null,
      createdAt: r.n.createdAt.toISOString(),
    }));
  }

  /** `pushType` overrides the push category (an approval is a `question` entry in the bell but its own push type). */
  async create(
    kind: NotificationKind,
    title: string,
    ticketId: string | null,
    pushType?: PushType,
  ): Promise<Notification> {
    const [row] = await this.db
      .insert(notifications)
      .values({ kind, title, ticketId })
      .returning({ id: notifications.id });
    const dto = (await this.list(200)).find((n) => n.id === row!.id)!;
    this.events.emit({ name: 'notification.created', data: dto });
    const type = pushType ?? (kind === 'reply' || kind === 'offline' || kind === 'screenshot' ? null : kind);
    if (type && this.push)
      void this.push.notify(type, {
        title: PUSH_TITLES[type],
        body: dto.title,
        url: dto.projectKey && dto.ticketKey ? `/p/${dto.projectKey}/t/${dto.ticketKey}` : '/',
        tag: `${type}-${dto.ticketKey ?? dto.id}`,
      });
    return dto;
  }

  async markRead(ids: string[] | 'all'): Promise<void> {
    const now = new Date();
    if (ids === 'all') await this.db.update(notifications).set({ readAt: now }).where(isNull(notifications.readAt));
    else if (ids.length) await this.db.update(notifications).set({ readAt: now }).where(inArray(notifications.id, ids));
    this.events.emit({ name: 'notifications.read', data: { ids } });
  }
}
