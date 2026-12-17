import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { Board, EpicWithProgress, Ticket } from '@ab/shared';
import { createTestApp, sessionCookie } from '../test-utils';
import { BoardService } from './board.service';

describe('epics (HIVE-185)', () => {
  let app: NestFastifyApplication;
  let cookies: Record<string, string>;

  const call = (method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, body?: unknown) =>
    app.inject({ method, url: `/api${url}`, payload: body as object, cookies });
  const json = async <T>(method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, body?: unknown): Promise<T> => {
    const res = await call(method, url, body);
    expect(res.statusCode, res.body).toBeLessThan(300);
    return res.json() as T;
  };
  const ticket = (title: string, points?: number) =>
    json<Ticket>('POST', '/projects/COZY/tickets', { title, storyPoints: points });
  const epic = (id: string) => json<EpicWithProgress[]>('GET', '/projects/COZY/epics').then((l) => l.find((e) => e.id === id)!);
  const moveToDone = async (key: string) => {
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
    await json('POST', '/projects', { name: 'Cozy Business', key: 'cozy' });
  });
  afterEach(() => app.close());

  it('creates, renames and lists epics; an empty epic has zero progress', async () => {
    const e = await json<EpicWithProgress>('POST', '/projects/COZY/epics', { name: 'Login' });
    expect(e.progress).toEqual({ doneTickets: 0, totalTickets: 0, donePoints: 0, totalPoints: 0 });
    const renamed = await json<EpicWithProgress>('PATCH', `/epics/${e.id}`, { name: 'Anmeldung' });
    expect(renamed.name).toBe('Anmeldung');
    expect(await json<EpicWithProgress[]>('GET', '/projects/COZY/epics')).toHaveLength(1);
  });

  it('computes partial and full progress from the ticket columns', async () => {
    const e = await json<EpicWithProgress>('POST', '/projects/COZY/epics', { name: 'Login' });
    const a = await ticket('A', 3);
    const b = await ticket('B', 5);
    await json('PUT', `/tickets/${a.key}/epic`, { epicId: e.id });
    await json('PUT', `/tickets/${b.key}/epic`, { epicId: e.id });
    expect((await epic(e.id)).progress).toEqual({ doneTickets: 0, totalTickets: 2, donePoints: 0, totalPoints: 8 });
    await moveToDone(a.key);
    expect((await epic(e.id)).progress).toEqual({ doneTickets: 1, totalTickets: 2, donePoints: 3, totalPoints: 8 });
    await moveToDone(b.key);
    expect((await epic(e.id)).progress).toEqual({ doneTickets: 2, totalTickets: 2, donePoints: 8, totalPoints: 8 });
  });

  it('removes a ticket from an epic and deleting the epic keeps its tickets', async () => {
    const e = await json<EpicWithProgress>('POST', '/projects/COZY/epics', { name: 'Login' });
    const a = await ticket('A');
    const b = await ticket('B');
    await json('PUT', `/tickets/${a.key}/epic`, { epicId: e.id });
    await json('PUT', `/tickets/${b.key}/epic`, { epicId: e.id });
    await json('DELETE', `/tickets/${a.key}/epic`);
    expect((await epic(e.id)).progress.totalTickets).toBe(1);
    await json('DELETE', `/epics/${e.id}`);
    const board = await json<Board>('GET', '/projects/COZY/board');
    const kept = board.tickets.find((t) => t.key === b.key)!;
    expect(kept.epicId).toBeNull();
    expect(board.tickets.some((t) => t.key === a.key)).toBe(true);
  });

  it('answers invalid input with defined errors', async () => {
    const unknown = '00000000-0000-4000-8000-000000000000';
    const a = await ticket('A');
    expect((await call('PUT', `/tickets/${a.key}/epic`, { epicId: unknown })).statusCode).toBe(404);
    expect((await call('PUT', '/tickets/COZY-999/epic', { epicId: unknown })).statusCode).toBe(404);
    expect((await call('PUT', `/tickets/${a.key}/epic`, {})).statusCode).toBe(400);
    expect((await call('PATCH', `/epics/${unknown}`, { name: 'x' })).statusCode).toBe(404);
    expect((await call('PATCH', '/epics/kein-uuid', { name: 'x' })).statusCode).toBe(400);
    expect((await call('DELETE', `/epics/${unknown}`)).statusCode).toBe(404);
    expect((await call('POST', '/projects/COZY/epics', { name: '  ' })).statusCode).toBe(400);
    expect((await call('GET', '/projects/NOPE/epics')).statusCode).toBe(404);
  });

  it('rejects an epic of another project', async () => {
    await json('POST', '/projects', { name: 'Other', key: 'oth' });
    const other = await json<EpicWithProgress>('POST', '/projects/OTH/epics', { name: 'Fremd' });
    const a = await ticket('A');
    expect((await call('PUT', `/tickets/${a.key}/epic`, { epicId: other.id })).statusCode).toBe(400);
  });

  it('consultant split with an epic name creates the epic with umbrella and sub-tickets', async () => {
    const a = await ticket('Gross', 8);
    const board = app.get(BoardService);
    const items = [
      { title: 'Teil 1', points: 3 },
      { title: 'Teil 2', points: 5 },
    ];
    const { created, epicId } = await board.splitTicket(a.key, items, 'Grosses Ding');
    expect(created).toHaveLength(2);
    const e = await epic(epicId!);
    expect(e.name).toBe('Grosses Ding');
    expect(e.progress.totalTickets).toBe(3);
    // a second split reusing the name would find the same epic
    const t = await board.ticketByKey(created[0]!);
    expect(t.ticket.epicId).toBe(epicId);
  });

  it('split without epic name inherits the epic of the umbrella ticket', async () => {
    const e = await json<EpicWithProgress>('POST', '/projects/COZY/epics', { name: 'Login' });
    const a = await ticket('Gross', 8);
    await json('PUT', `/tickets/${a.key}/epic`, { epicId: e.id });
    const { created, epicId } = await app.get(BoardService).splitTicket(a.key, [
      { title: 'Teil 1', points: 3 },
      { title: 'Teil 2', points: 5 },
    ]);
    expect(epicId).toBe(e.id);
    expect((await epic(e.id)).progress.totalTickets).toBe(1 + created.length);
  });

  it('split without epic leaves tickets without epic', async () => {
    const a = await ticket('Gross', 8);
    const { epicId } = await app.get(BoardService).splitTicket(a.key, [
      { title: 'Teil 1', points: 3 },
      { title: 'Teil 2', points: 5 },
    ]);
    expect(epicId).toBeNull();
    expect(await json<EpicWithProgress[]>('GET', '/projects/COZY/epics')).toEqual([]);
  });
});
