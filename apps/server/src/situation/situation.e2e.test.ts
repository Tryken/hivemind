import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { LAGEBILD_LINE_MAX, SituationSchema, type Board, type Situation, type Ticket } from '@ab/shared';
import { DB, type Db } from '../db/db';
import { agentRuns, tickets } from '../db/schema';
import { createTestApp, sessionCookie } from '../test-utils';

describe('GET /situation (HIVE-236b)', () => {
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

  it('lists every open ticket (none missing), counts done and backlog, and fills the frame', async () => {
    const created: Ticket[] = [];
    for (const title of ['A', 'B', 'C', 'D', 'E']) created.push(await call<Ticket>('POST', '/projects/COZY/tickets', { title }));
    const [a, b, c, d, e] = created as [Ticket, Ticket, Ticket, Ticket, Ticket];
    await move(a.key, 'Fertig');
    await move(b.key, 'In Arbeit');
    await move(c.key, 'Review');
    await call('POST', `/tickets/${e.key}/dependencies`, { blockedBy: d.key });
    // safety net: d has not moved for two days
    await db.update(tickets).set({ updatedAt: new Date(Date.now() - 48 * 3_600_000) }).where(eq(tickets.id, d.id));
    await db.delete(agentRuns);

    const res = SituationSchema.parse(await call<Situation>('GET', '/situation'));
    const keys = res.tickets.map((t) => t.key).sort();
    expect(keys).toEqual([b.key, c.key, d.key, e.key].sort());
    expect(res.counts.done).toBe(1);
    expect(res.tickets.every((t) => t.line.length <= LAGEBILD_LINE_MAX)).toBe(true);
    expect(res.tickets.find((t) => t.key === d.key)?.deviations).toContain('no_movement');
    expect(res.tickets.find((t) => t.key === e.key)?.line).toContain(`wartet auf ${d.key}`);
    expect(res.deviationCount).toBeGreaterThanOrEqual(1);
    expect(res.frame.runs).toEqual({ running: expect.any(Number), queued: expect.any(Number) });
    expect(res.frame.pause.paused).toBe(false);
    expect(res.frame.versions.server).toEqual(expect.any(String));
    expect(res.frame.machines).toEqual([]);
  });
});
