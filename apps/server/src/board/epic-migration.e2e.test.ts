import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { eq } from 'drizzle-orm';
import type { EpicWithProgress, Ticket } from '@ab/shared';
import { createTestApp, sessionCookie } from '../test-utils';
import { DB, type Db } from '../db/db';
import { tickets } from '../db/schema';
import { migrateUmbrellasToEpics } from './epic-migration';

describe('umbrella → epic migration (HIVE-188)', () => {
  let app: NestFastifyApplication;
  let cookies: Record<string, string>;
  const json = async <T>(method: 'GET' | 'POST', url: string, body?: unknown): Promise<T> => {
    const res = await app.inject({ method, url: `/api${url}`, payload: body as object, cookies });
    expect(res.statusCode, res.body).toBeLessThan(300);
    return res.json() as T;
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

  it('creates an epic per umbrella, assigns all sub-tickets and is idempotent', async () => {
    const db = app.get<Db>(DB);
    const umbrella = await json<Ticket>('POST', '/projects/COZY/tickets', { title: 'Sammel' });
    const a = await json<Ticket>('POST', '/projects/COZY/tickets', { title: 'a' });
    const b = await json<Ticket>('POST', '/projects/COZY/tickets', { title: 'b' });
    for (const t of [a, b]) await db.update(tickets).set({ parentId: umbrella.id }).where(eq(tickets.id, t.id));

    const first = await migrateUmbrellasToEpics(db, 'COZY', [umbrella.number, 9999]);
    expect(first).toEqual([{ umbrella: umbrella.number, epic: `COZY-${umbrella.number}: Sammel`, assigned: 2, total: 2 }]);
    const list = await json<EpicWithProgress[]>('GET', '/projects/COZY/epics');
    expect(list).toHaveLength(1);
    expect(list[0]!.progress.totalTickets).toBe(2);

    const again = await migrateUmbrellasToEpics(db, 'COZY', [umbrella.number]);
    expect(again[0]!.assigned).toBe(0);
    expect(await json<EpicWithProgress[]>('GET', '/projects/COZY/epics')).toHaveLength(1);
  });

  it('fails for an unknown project', async () => {
    await expect(migrateUmbrellasToEpics(app.get<Db>(DB), 'NOPE')).rejects.toThrow('nicht gefunden');
  });
});
