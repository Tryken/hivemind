import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { Board, BoardEvent, Comment, Ticket, TicketBlocker, TicketDetail } from '@ab/shared';
import { DB, type Db } from '../db/db';
import { projects, tickets } from '../db/schema';
import { createTestApp, sessionCookie } from '../test-utils';
import { EventsService } from '../events/events.service';

describe('ticket dependencies (HIVE-31)', () => {
  let app: NestFastifyApplication;
  let cookies: Record<string, string>;
  let events: BoardEvent[];
  let db: Db;

  const call = (method: 'GET' | 'POST' | 'DELETE', url: string, body?: unknown) =>
    app.inject({ method, url: `/api${url}`, payload: body as object, cookies });
  const json = async <T>(method: 'GET' | 'POST' | 'DELETE', url: string, body?: unknown): Promise<T> => {
    const res = await call(method, url, body);
    expect(res.statusCode, res.body).toBeLessThan(300);
    return res.json() as T;
  };
  const make = (title: string, project = 'COZY') => json<Ticket>('POST', `/projects/${project}/tickets`, { title });
  const detail = (key: string) => json<TicketDetail>('GET', `/tickets/${key}`);
  const done = async (key: string) => {
    const b = await json<Board>('GET', '/projects/COZY/board');
    await json('POST', `/tickets/${key}/move`, { columnId: b.columns.find((c) => c.name === 'Fertig')!.id, position: 0 });
  };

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
    db = app.get<Db>(DB);
    await json('POST', '/projects', { name: 'Cozy Business', key: 'cozy' });
  });
  afterEach(() => app.close());

  it('sets, lists and removes a predecessor, idempotently, and shows it on the board', async () => {
    const a = await make('A');
    const b = await make('B');
    const set = await json<Ticket>('POST', `/tickets/${b.key}/dependencies`, { blockedBy: a.key });
    expect(set.blockedBy).toEqual([{ id: a.id, key: a.key, title: 'A', done: false, type: 'story', column: 'Neu' }]);
    await json('POST', `/tickets/${b.key}/dependencies`, { blockedBy: a.key });
    expect((await json<TicketBlocker[]>('GET', `/tickets/${b.key}/dependencies`)).length).toBe(1);
    expect((await detail(b.key)).ticket.blockedBy?.length).toBe(1);
    const board = await json<Board>('GET', '/projects/COZY/board');
    expect(board.tickets.find((t) => t.id === b.id)?.blockedBy?.[0]?.key).toBe(a.key);
    expect(events.some((e) => e.name === 'ticket.upserted' && e.data.id === b.id && e.data.blockedBy?.length === 1)).toBe(true);
    const removed = await json<Ticket>('DELETE', `/tickets/${b.key}/dependencies/${a.key}`);
    expect(removed.blockedBy).toEqual([]);
  });

  it('refuses self reference, other projects and cycles with 422', async () => {
    const a = await make('A');
    const b = await make('B');
    const c = await make('C');
    await json('POST', '/projects', { name: 'Other', key: 'oth' });
    const other = await make('X', 'OTH');
    const self = await call('POST', `/tickets/${a.key}/dependencies`, { blockedBy: a.key });
    expect(self.statusCode).toBe(422);
    expect((await call('POST', `/tickets/${a.key}/dependencies`, { blockedBy: other.key })).statusCode).toBe(422);
    await json('POST', `/tickets/${b.key}/dependencies`, { blockedBy: a.key }); // B waits for A
    await json('POST', `/tickets/${c.key}/dependencies`, { blockedBy: b.key }); // C waits for B
    const direct = await call('POST', `/tickets/${a.key}/dependencies`, { blockedBy: b.key });
    expect(direct.statusCode).toBe(422);
    expect(direct.json().message).toMatch(/Zyklus/);
    expect((await call('POST', `/tickets/${a.key}/dependencies`, { blockedBy: c.key })).statusCode).toBe(422);
    expect((await call('POST', `/tickets/${a.key}/dependencies`, { blockedBy: 'COZY-999' })).statusCode).toBe(404);
  });

  it('a predecessor counts as done in "Fertig" and stops blocking when deleted; dependents get a live update', async () => {
    const a = await make('A');
    const b = await make('B');
    const c = await make('C');
    await json('POST', `/tickets/${c.key}/dependencies`, { blockedBy: a.key });
    await json('POST', `/tickets/${c.key}/dependencies`, { blockedBy: b.key });
    events.length = 0;
    await done(a.key);
    expect((await detail(c.key)).ticket.blockedBy?.map((x) => [x.key, x.done])).toEqual([
      [a.key, true],
      [b.key, false],
    ]);
    expect(events.some((e) => e.name === 'ticket.upserted' && e.data.id === c.id)).toBe(true);
    expect((await call('DELETE', `/tickets/${b.key}`)).statusCode).toBe(204);
    expect((await detail(c.key)).ticket.blockedBy?.map((x) => x.key)).toEqual([a.key]);
  });

  it('"Trotzdem starten" overrides once, is logged with user and time, and does nothing without open predecessors', async () => {
    const a = await make('A');
    const b = await make('B');
    const forceOf = async () => (await db.select().from(tickets).where(eq(tickets.id, b.id)))[0]!.forceStart;
    await json('POST', `/tickets/${b.key}/runs`, { role: 'developer', force: true });
    expect(await forceOf()).toBe(false);
    expect((await detail(b.key)).comments.length).toBe(0);
    await json('POST', `/tickets/${b.key}/dependencies`, { blockedBy: a.key });
    await json('POST', `/tickets/${b.key}/runs`, { role: 'developer' });
    expect(await forceOf()).toBe(false);
    await json('POST', `/tickets/${b.key}/runs`, { role: 'developer', force: true });
    expect(await forceOf()).toBe(true);
    const comments: Comment[] = (await detail(b.key)).comments;
    expect(comments[0]!.authorName).toBe('sven');
    expect(comments[0]!.body).toMatch(/Sperre übersteuert \(.+\).*COZY-1/);
  });

  it('HIVE-90: the wait reason says "blockiert durch" while a predecessor is open, not when done or forced', async () => {
    await db.update(projects).set({ runLocation: 'server' });
    const a = await make('A');
    const b = await make('B');
    await json('POST', `/tickets/${b.key}/dependencies`, { blockedBy: a.key });
    await json('POST', `/tickets/${b.key}/runs`, { role: 'consultant' });
    const reason = async () =>
      (await json<Array<{ ticketKey: string | null; waitReason: string | null }>>('GET', '/runs/active')).find(
        (r) => r.ticketKey === b.key,
      )?.waitReason;
    expect(await reason()).toBe(`blockiert durch ${a.key}`);
    await done(a.key);
    expect(await reason() ?? '').not.toMatch(/blockiert durch/);
    const c = await make('C');
    const d = await make('D');
    await json('POST', `/tickets/${d.key}/dependencies`, { blockedBy: c.key });
    await json('POST', `/tickets/${d.key}/runs`, { role: 'consultant', force: true });
    const forced = (await json<Array<{ ticketKey: string | null; waitReason: string | null }>>('GET', '/runs/active')).find(
      (r) => r.ticketKey === d.key,
    );
    expect(forced?.waitReason ?? '').not.toMatch(/blockiert durch/);
  });
});
