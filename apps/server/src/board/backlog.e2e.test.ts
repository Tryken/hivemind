import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { readyBlocker, type Board, type BoardEvent, type Ticket } from '@ab/shared';
import { createTestApp, sessionCookie } from '../test-utils';
import { EventsService } from '../events/events.service';

describe('backlog column (HIVE-131)', () => {
  let app: NestFastifyApplication;
  let cookies: Record<string, string>;
  let events: BoardEvent[];

  const call = (method: 'GET' | 'POST' | 'PATCH', url: string, body?: unknown) =>
    app.inject({ method, url: `/api${url}`, payload: body as object, cookies });
  const json = async <T>(method: 'GET' | 'POST' | 'PATCH', url: string, body?: unknown): Promise<T> => {
    const res = await call(method, url, body);
    expect(res.statusCode, res.body).toBeLessThan(300);
    return res.json() as T;
  };
  const board = () => json<Board>('GET', '/projects/COZY/board');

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
    await json('POST', '/projects', { name: 'Cozy Business', key: 'cozy' });
  });
  afterEach(() => app.close());

  it('puts a backlog column without agent left of "Neu"', async () => {
    const b = await board();
    expect(b.columns[0]).toMatchObject({ name: 'Backlog', kind: 'backlog', triggerRole: null });
    expect(b.columns[1]!.name).toBe('Neu');
  });

  it('create without a column lands in "Neu", never in the backlog', async () => {
    const b = await board();
    const t = await json<Ticket>('POST', '/projects/COZY/tickets', { title: 'Idee' });
    expect(t.columnId).toBe(b.columns.find((c) => c.name === 'Neu')!.id);
  });

  const draft = async () => {
    const b = await board();
    const t = await json<Ticket>('POST', '/projects/COZY/tickets', { title: 'Entwurf', columnId: b.columns[0]!.id });
    await new Promise((r) => setTimeout(r, 50));
    return t;
  };

  it('a backlog ticket starts no agent run', async () => {
    const t = await draft();
    const runs = await json<unknown[]>('GET', `/tickets/${t.key}/runs`).catch(() => []);
    expect(runs).toEqual([]);
  });

  it('a backlog ticket is not taken into the queue', async () => {
    await draft();
    const q = await json<{ queued: number; running: number }>('GET', '/queue');
    expect(q.queued).toBe(0);
    expect(q.running).toBe(0);
  });

  it('a backlog ticket is not in the inbox', async () => {
    const t = await draft();
    const inbox = await json<{ items: { ticketKey: string }[] }>('GET', '/inbox');
    expect(inbox.items.some((i) => i.ticketKey === t.key)).toBe(false);
  });

  it('a backlog ticket creates no notification', async () => {
    await draft();
    expect(events.some((e) => e.name === 'notification.created')).toBe(false);
    const list = await json<unknown[]>('GET', '/notifications');
    expect(list).toEqual([]);
  });

  it('refuses "Bereit" from the backlog without description and criteria, allows "Neu"', async () => {
    const b = await board();
    const t = await json<Ticket>('POST', '/projects/COZY/tickets', { title: 'Entwurf', columnId: b.columns[0]!.id });
    const ready = b.columns.find((c) => c.name === 'Bereit')!;
    const neu = b.columns.find((c) => c.name === 'Neu')!;
    expect((await call('POST', `/tickets/${t.key}/move`, { columnId: ready.id, position: 0 })).statusCode).toBe(409);
    await json('PATCH', `/tickets/${t.key}`, { description: 'Text\n\n- [ ] Kriterium' });
    await json('POST', `/tickets/${t.key}/move`, { columnId: ready.id, position: 0 });
    const u = await json<Ticket>('POST', '/projects/COZY/tickets', { title: 'Zweiter', columnId: b.columns[0]!.id });
    await json('POST', `/tickets/${u.key}/move`, { columnId: neu.id, position: 0 });
  });

  it('readyBlocker names what is missing', () => {
    expect(readyBlocker('')).toBe('Beschreibung fehlt');
    expect(readyBlocker('Text')).toBe('Akzeptanzkriterien fehlen');
    expect(readyBlocker('Text\n- [x] ok')).toBeNull();
  });
});
