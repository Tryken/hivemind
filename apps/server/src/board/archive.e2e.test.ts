import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { ARCHIVE_RUN_ACTIVE_MESSAGE, type Board, BoardEvent, GlobalSettings, Project, Ticket } from '@ab/shared';
import { DB, type Db } from '../db/db';
import { agentRuns, tickets } from '../db/schema';
import { createTestApp, sessionCookie } from '../test-utils';
import { EventsService } from '../events/events.service';
import { ArchiveService } from './archive.service';

const DAY = 86_400_000;

describe('ticket archive (HIVE-3)', () => {
  let app: NestFastifyApplication;
  let cookies: Record<string, string>;
  let events: BoardEvent[];
  let archive: ArchiveService;
  let db: Db;

  const call = async (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, body?: unknown) =>
    app.inject({ method, url: `/api${url}`, payload: body as object, cookies });
  const json = async <T>(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, body?: unknown): Promise<T> => {
    const res = await call(method, url, body);
    expect(res.statusCode, res.body).toBeLessThan(300);
    return res.json() as T;
  };
  const board = () => json<Board>('GET', '/projects/COZY/board');
  const ticketIn = async (column: 'Neu' | 'Fertig') => {
    const b = await board();
    const col = b.columns.find((c) => c.name === column)!;
    return json<Ticket>('POST', '/projects/COZY/tickets', { title: 'T', columnId: col.id });
  };
  const ageDone = (id: string, days: number) =>
    db
      .update(tickets)
      .set({ doneAt: new Date(Date.now() - days * DAY) })
      .where(eq(tickets.id, id));

  beforeEach(async () => {
    app = await createTestApp();
    const setup = await app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      payload: { username: 'sven', password: 'a-long-test-passphrase' },
    });
    cookies = sessionCookie(setup);
    events = [];
    app.get(EventsService).subscribe((e) => events.push(e));
    archive = app.get(ArchiveService);
    db = app.get<Db>(DB);
    await json('POST', '/projects', { name: 'Cozy Business', key: 'cozy' });
  });
  afterEach(() => app.close());

  it('sets doneAt when entering Fertig and clears it when leaving', async () => {
    const t = await ticketIn('Neu');
    expect(t.doneAt).toBeNull();
    const b = await board();
    const done = b.columns.find((c) => c.name === 'Fertig')!;
    const moved = await json<Ticket>('POST', `/tickets/${t.key}/move`, { columnId: done.id, position: 0 });
    expect(moved.doneAt).toBeTruthy();
    const again = await json<Ticket>('POST', `/tickets/${t.key}/move`, { columnId: done.id, position: 0 });
    expect(again.doneAt).toBe(moved.doneAt);
    const back = await json<Ticket>('POST', `/tickets/${t.key}/move`, { columnId: b.columns[0]!.id, position: 0 });
    expect(back.doneAt).toBeNull();
    expect((await ticketIn('Fertig')).doneAt).toBeTruthy();
  });

  it('archives after the default 14 days, hides from board, idempotent', async () => {
    const old = await ticketIn('Fertig');
    const fresh = await ticketIn('Fertig');
    await ageDone(old.id, 15);
    await ageDone(fresh.id, 13);
    const first = await archive.runOnce();
    expect(first.map((t) => t.key)).toEqual([old.key]);
    expect(await archive.runOnce()).toEqual([]);
    const b = await board();
    expect(b.tickets.map((t) => t.key)).toEqual([fresh.key]);
    expect(b.tickets[0]!.position).toBe(0);
    expect(events.some((e) => e.name === 'ticket.upserted' && e.data.key === old.key && !!e.data.archivedAt)).toBe(true);
  });

  it('project override beats the global value; global is configurable and validated', async () => {
    expect(await json<GlobalSettings>('GET', '/settings')).toEqual({ archiveAfterDays: 14 });
    const t = await ticketIn('Fertig');
    await ageDone(t.id, 5);
    expect(await archive.runOnce()).toEqual([]);
    expect(await json<GlobalSettings>('PATCH', '/settings', { archiveAfterDays: 3 })).toEqual({ archiveAfterDays: 3 });
    expect(events.some((e) => e.name === 'settings.changed')).toBe(true);
    // project override 10 days wins over global 3
    const p = await json<Project>('PATCH', '/projects/COZY', { archiveAfterDays: 10 });
    expect(p.archiveAfterDays).toBe(10);
    expect(await archive.runOnce()).toEqual([]);
    await json('PATCH', '/projects/COZY', { archiveAfterDays: null });
    expect((await archive.runOnce()).map((x) => x.key)).toEqual([t.key]);
    for (const bad of [0, -1, 1.5, 'x'])
      expect((await call('PATCH', '/settings', { archiveAfterDays: bad })).statusCode).toBe(400);
    expect((await call('PATCH', '/settings', {})).statusCode).toBe(400);
    expect((await call('PATCH', '/projects/COZY', { archiveAfterDays: 0 })).statusCode).toBe(400);
  });

  it('HIVE-152: archives by hand, restores to the exact position, refuses repeats', async () => {
    const a = await ticketIn('Neu');
    const b = await ticketIn('Neu');
    const c = await ticketIn('Neu');
    const before = (await board()).tickets.find((t) => t.key === b.key)!;
    const archived = await json<Ticket>('POST', `/tickets/${b.key}/archive`, { stopRuns: true });
    expect(archived.archivedAt).toBeTruthy();
    const mid = await board();
    expect(mid.tickets.map((t) => t.key).sort()).toEqual([a.key, c.key].sort());
    expect((await call('POST', `/tickets/${b.key}/archive`, {})).statusCode).toBe(409);
    const back = await json<Ticket>('POST', `/tickets/${b.key}/restore`, { position: before.position });
    expect(back.archivedAt).toBeNull();
    expect(back.position).toBe(before.position);
    const after = (await board()).tickets;
    expect(after.map((t) => [t.key, t.position]).sort()).toEqual(
      [a, b, c].map((t) => [t.key, (after.find((x) => x.key === t.key) ?? t).position]).sort(),
    );
    expect(new Set(after.map((t) => t.position)).size).toBe(3);
    // second restore (e.g. undo after a manual restore) is a clear conflict
    expect((await call('POST', `/tickets/${b.key}/restore`, { position: 0 })).statusCode).toBe(409);
    expect((await call('POST', `/tickets/${b.key}/restore`, { position: -1 })).statusCode).toBe(400);
  });

  it('HIVE-152: an active run needs confirmation and is stopped with it', async () => {
    const t = await ticketIn('Neu');
    await db.delete(agentRuns).where(eq(agentRuns.ticketId, t.id));
    const [run] = await db
      .insert(agentRuns)
      .values({ projectId: t.projectId, ticketId: t.id, role: 'developer', model: 'm', status: 'queued' })
      .returning();
    const refused = await call('POST', `/tickets/${t.key}/archive`, {});
    expect(refused.statusCode).toBe(409);
    expect(refused.body).toContain(ARCHIVE_RUN_ACTIVE_MESSAGE);
    expect((await board()).tickets.map((x) => x.key)).toContain(t.key);
    await json('POST', `/tickets/${t.key}/archive`, { stopRuns: true });
    const [after] = await db.select().from(agentRuns).where(eq(agentRuns.id, run!.id));
    expect(after!.status).toBe('stopped');
    expect((await board()).tickets.map((x) => x.key)).not.toContain(t.key);
  });

  it('skips tickets with an active run', async () => {
    const t = await ticketIn('Fertig');
    await ageDone(t.id, 30);
    const [run] = await db
      .insert(agentRuns)
      .values({ projectId: t.projectId, ticketId: t.id, role: 'developer', model: 'm', status: 'running' })
      .returning();
    expect(await archive.runOnce()).toEqual([]);
    await db.update(agentRuns).set({ status: 'done' }).where(eq(agentRuns.id, run!.id));
    expect(await archive.runOnce()).toHaveLength(1);
  });

  it('does not archive tickets outside Fertig', async () => {
    const t = await ticketIn('Neu');
    await ageDone(t.id, 99);
    expect(await archive.runOnce()).toEqual([]);
  });

  it('lists archived tickets, searches with scope and restores to Fertig', async () => {
    const t = await ticketIn('Fertig');
    const other = await ticketIn('Fertig');
    await ageDone(t.id, 20);
    await archive.runOnce();
    const archived = await json<Ticket[]>('GET', '/projects/COZY/tickets/search?scope=archived');
    expect(archived.map((x) => x.key)).toEqual([t.key]);
    expect(await json<Ticket[]>('GET', '/projects/COZY/tickets/search')).toHaveLength(1);
    expect(await json<Ticket[]>('GET', '/projects/COZY/tickets/search?scope=all')).toHaveLength(2);
    expect(await json<Ticket[]>('GET', `/projects/COZY/tickets/search?scope=all&q=${t.number}`)).toHaveLength(1);
    expect(await json<Ticket[]>('GET', '/projects/COZY/tickets/search?scope=archived&q=zzz')).toEqual([]);
    expect((await call('POST', `/tickets/${t.key}/move`, { columnId: t.columnId, position: 0 })).statusCode).toBe(409);

    const restored = await json<Ticket>('POST', `/tickets/${t.key}/restore`);
    expect(restored.archivedAt).toBeNull();
    expect(restored.doneAt).toBeTruthy();
    expect(restored.columnId).toBe(t.columnId);
    const b = await board();
    expect(b.tickets.sort((a, z) => a.position - z.position).map((x) => x.key)).toEqual([t.key, other.key]);
    expect((await call('POST', `/tickets/${t.key}/restore`)).statusCode).toBe(409);
    expect(await archive.runOnce()).toEqual([]);
  });
});
