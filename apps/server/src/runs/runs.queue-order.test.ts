import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { DB, type Db } from '../db/db';
import { eq } from 'drizzle-orm';
import { agentRuns, tickets } from '../db/schema';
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

  it('ranks by column first (review before ready before new), even against a higher ticket priority (HIVE-76)', async () => {
    const board = app.get(BoardService);
    const db = app.get<Db>(DB);
    const p = await board.projectByKey('HM');
    const cols = (await board.board('HM')).columns;
    const col = (name: string) => cols.find((c) => c.name === name)!;
    const ticket = async (title: string, priority: number, column: string) => {
      const t = (await board.ticketByKey((await board.createTicket('HM', { title, priority })).key)).ticket;
      await db.update(tickets).set({ columnId: col(column).id }).where(eq(tickets.id, t.id));
      return t;
    };
    const consultant = await ticket('neu dringend', 1, 'Neu');
    const dev = await ticket('bereit dringend', 1, 'Bereit');
    const reviewLow = await ticket('review niedrig alt', 4, 'Review');
    const reviewHigh = await ticket('review dringend neu', 1, 'Review');
    await db.delete(agentRuns);
    const at = (n: number) => new Date(Date.UTC(2026, 0, 1, 0, n));
    const run = (ticketId: string, n: number, role: 'consultant' | 'developer' | 'reviewer') => ({
      ticketId,
      projectId: p.id,
      role,
      model: 'sonnet',
      status: 'queued' as const,
      createdAt: at(n),
    });
    await db
      .insert(agentRuns)
      .values([
        run(consultant.id, 1, 'consultant'),
        run(dev.id, 2, 'developer'),
        run(reviewHigh.id, 4, 'reviewer'),
        run(reviewLow.id, 3, 'reviewer'),
      ]);
    expect((await app.get(RunsService).queued()).map((r) => r.ticketId)).toEqual([
      reviewHigh.id,
      reviewLow.id,
      dev.id,
      consultant.id,
    ]);
    // the column rank is changeable: moving "Neu" above "Review" puts the consultant first
    await board.updateColumn(col('Neu').id, { queuePriority: 100 });
    expect((await app.get(RunsService).queued())[0]!.ticketId).toBe(consultant.id);
  });

  it('HIVE-77: sums today\'s tokens incl. live numbers of running attempts, ignoring older runs', async () => {
    const db = app.get<Db>(DB);
    const p = await app.get(BoardService).projectByKey('HM');
    await db.delete(agentRuns);
    const base = { projectId: p.id, role: 'developer' as const, model: 'haiku', status: 'done' as const };
    const live = { inputTokens: 5, outputTokens: 7, cacheTokens: 0, turns: 1, step: null, at: new Date().toISOString() };
    await db.insert(agentRuns).values([
      { ...base, inputTokens: 100, outputTokens: 50, createdAt: new Date(Date.UTC(2026, 0, 2)) },
      { ...base, status: 'running', inputTokens: 10, outputTokens: 20, live, createdAt: new Date(Date.UTC(2026, 0, 3)) },
      { ...base, inputTokens: 1000, outputTokens: 1000, createdAt: new Date(Date.UTC(2025, 0, 1)) },
    ]);
    const runs = app.get(RunsService);
    expect(await runs.tokensSince(p.id, new Date(Date.UTC(2026, 0, 1)))).toBe(192);
    expect(await runs.tokensSince(p.id, new Date(Date.UTC(2027, 0, 1)))).toBe(0);
  });
});
