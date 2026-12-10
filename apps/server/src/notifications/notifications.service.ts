import { Inject, Injectable } from '@nestjs/common';
import { desc, eq, inArray, isNull } from 'drizzle-orm';
import { ticketKey as formatKey, type Notification, type NotificationKind } from '@ab/shared';
import { DB, type Db } from '../db/db';
import { notifications, projects, tickets } from '../db/schema';
import { EventsService } from '../events/events.service';

/** F-07: bell entries. Created by the agent runner (M4) and limit handling; read state per entry. */
@Injectable()
export class NotificationsService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly events: EventsService,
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

  async create(kind: NotificationKind, title: string, ticketId: string | null): Promise<Notification> {
    const [row] = await this.db
      .insert(notifications)
      .values({ kind, title, ticketId })
      .returning({ id: notifications.id });
    const dto = (await this.list(200)).find((n) => n.id === row!.id)!;
    this.events.emit({ name: 'notification.created', data: dto });
    return dto;
  }

  async markRead(ids: string[] | 'all'): Promise<void> {
    const now = new Date();
    if (ids === 'all') await this.db.update(notifications).set({ readAt: now }).where(isNull(notifications.readAt));
    else if (ids.length) await this.db.update(notifications).set({ readAt: now }).where(inArray(notifications.id, ids));
    this.events.emit({ name: 'notifications.read', data: { ids } });
  }
}
