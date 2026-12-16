import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { Board, StuckItem, Ticket, WaitReasons } from '@ab/shared';
import { DB, type Db } from '../db/db';
import { agentRuns, tickets } from '../db/schema';
import { createTestApp, sessionCookie } from '../test-utils';
import { BoardService } from '../board/board.service';

describe('wait reasons and stuck tickets (HIVE-124)', () => {
  let app: NestFastifyApplication;
  let cookies: Record<string, string>;
  let db: Db;
  let board: Board;

  const call = async <T>(method: 'GET' | 'POST', url: string, body?: unknown): Promise<T> => {
    const res = await app.inject({ method, url: `/api${url}`, payload: body as object, cookies });
    expect(res.statusCode, res.body).toBeLessThan(300);
    return res.json() as T;
  };
  const move = (key: string, column: string) =>
    call('POST', `/tickets/${key}/move`, { columnId: board.columns.find((c) => c.name === column)!.id, position: 0 });
  const backdate = (id: string, minutes: number) =>
    db.update(tickets).set({ updatedAt: new Date(Date.now() - minutes * 60_000) }).where(eq(tickets.id, id));

  beforeEach(async () => {
    app = await createTestApp();
    const setup = await app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      payload: { username: 'sven', password: 'a-long-test-passphrase' },
    });
    cookies = sessionCookie(setup);
    db = app.get<Db>(DB);
    await call('POST', '/projects', { name: 'Cozy Business', key: 'cozy' });
    board = await call<Board>('GET', '/projects/COZY/board');
  });
  afterEach(() => app.close());

  it('reports a dependency with the blocking ticket and offers it per ticket', async () => {
    const a = await call<Ticket>('POST', '/projects/COZY/tickets', { title: 'A' });
    const b = await call<Ticket>('POST', '/projects/COZY/tickets', { title: 'B' });
    await call('POST', `/tickets/${b.key}/dependencies`, { blockedBy: a.key });
    const all = await call<WaitReasons>('GET', '/projects/COZY/wait-reasons');
    expect(all[b.key]).toMatchObject({ type: 'dependency', ticketKey: a.key });
    const one = await call<{ reason: { type: string } | null }>('GET', `/tickets/${b.key}/wait-reason`);
    expect(one.reason?.type).toBe('dependency');
  });

  it('leaves done tickets and unknown projects out', async () => {
    const a = await call<Ticket>('POST', '/projects/COZY/tickets', { title: 'A' });
    await move(a.key, 'Fertig');
    expect(await call<WaitReasons>('GET', '/projects/COZY/wait-reasons')).toEqual({});
    expect(await call<WaitReasons>('GET', '/projects/NOPE/wait-reasons')).toEqual({});
    expect((await call<{ reason: unknown }>('GET', `/tickets/${a.key}/wait-reason`)).reason).toBeNull();
  });

  it('marks a ticket in "In Arbeit" without a run as stuck only after 15 minutes', async () => {
    const a = await call<Ticket>('POST', '/projects/COZY/tickets', { title: 'A' });
    await move(a.key, 'In Arbeit');
    // the move queued a run (no machine here): drop it to simulate "no run"
    await db.delete(agentRuns).where(eq(agentRuns.ticketId, a.id));
    expect((await call<StuckItem[]>('GET', '/inbox/stuck')).length).toBe(0);
    await backdate(a.id, 14);
    expect((await call<StuckItem[]>('GET', '/inbox/stuck')).length).toBe(0);
    await backdate(a.id, 20);
    const stuck = await call<StuckItem[]>('GET', '/inbox/stuck');
    expect(stuck).toHaveLength(1);
    expect(stuck[0]).toMatchObject({ ticketKey: a.key, projectKey: 'COZY', title: 'A', reason: { type: 'stuck' } });
    const one = await call<{ reason: { type: string } | null }>('GET', `/tickets/${a.key}/wait-reason`);
    expect(one.reason?.type).toBe('stuck');
  });
  it('shows sub-tickets waiting for a sibling and never marks the umbrella ticket as stuck', async () => {
    const parent = await call<Ticket>('POST', '/projects/COZY/tickets', { title: 'Klammer' });
    const { created } = await app.get(BoardService).splitTicket(parent.key, [
      { title: 'Schema', points: 2 },
      { title: 'Server', points: 3, dependsOn: [0] },
    ]);
    const rows = await db.select().from(tickets);
    for (const r of rows) await backdate(r.id, 60);
    await db.delete(agentRuns);
    const all = await call<WaitReasons>('GET', '/projects/COZY/wait-reasons');
    expect(all[created[1]!]).toMatchObject({ type: 'dependency', ticketKey: created[0] });
    expect(all[parent.key]).toBeUndefined();
    expect((await call<StuckItem[]>('GET', '/inbox/stuck')).map((x) => x.ticketKey)).not.toContain(parent.key);
    // a manual start says what it waits for instead of "already running"
    const start = await call<{ queued: boolean; message?: string }>('POST', `/tickets/${created[1]}/runs`, { role: 'developer' });
    expect(start).toEqual({ queued: false, message: expect.stringContaining(created[0]!) });
    await call('POST', `/tickets/${created[0]}/runs`, { role: 'developer' });
    const again = await call<{ queued: boolean; message?: string }>('POST', `/tickets/${created[0]}/runs`, { role: 'developer' });
    expect(again.message).toMatch(/läuft schon/);
  });
});
