import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { DB, type Db } from '../db/db';
import { agentRuns } from '../db/schema';
import { createTestApp, signIn } from '../test-utils';
import { BoardService } from '../board/board.service';
import { RunsService } from './runs.service';

describe('queue order (HIVE-41)', () => {
  let app: NestFastifyApplication;
  beforeEach(async () => {
    app = await createTestApp();
    const cookies = await signIn(app);
    await app.inject({ method: 'POST', url: '/api/projects', payload: { name: 'Hive', key: 'hm' }, cookies });
  });
  afterEach(() => app.close());

  it('starts the orchestrator first, then by ticket priority, oldest first within a priority', async () => {
    const board = app.get(BoardService);
    const db = app.get<Db>(DB);
    const p = await board.projectByKey('HM');
    const ticket = async (title: string, priority: number) => (await board.ticketByKey((await board.createTicket('HM', { title, priority })).key)).ticket;
    const old = await ticket('alt, niedrig', 4);
    const mid1 = await ticket('normal 1', 3);
    const urgent = await ticket('dringend', 1);
    const mid2 = await ticket('normal 2', 3);
    // the board already queued consultant runs for these; order is what counts
    await db.delete(agentRuns);
    const at = (n: number) => new Date(Date.UTC(2026, 0, 1, 0, n));
    const run = (ticketId: string | null, n: number, role: 'consultant' | 'orchestrator' = 'consultant') => ({
      ticketId,
      projectId: p.id,
      role,
      model: 'haiku',
      status: 'queued' as const,
      createdAt: at(n),
    });
    await db
      .insert(agentRuns)
      .values([run(old.id, 1), run(mid1.id, 2), run(urgent.id, 3), run(mid2.id, 4), run(null, 5, 'orchestrator')]);
    const order = (await app.get(RunsService).queued()).map((r) => r.ticketId);
    expect(order).toEqual([null, urgent.id, mid1.id, mid2.id, old.id]);
  });
});
