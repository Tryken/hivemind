import { describe, expect, it, vi } from 'vitest';
import { UsageService } from './usage.service';

const today = new Date();
const dayAgo = new Date(Date.now() - 86_400_000);

function run(over: Record<string, unknown>) {
  return {
    projectKey: 'HIVE',
    number: 1,
    title: 'T',
    points: 5,
    doneAt: new Date(),
    role: 'developer',
    model: 'sonnet',
    at: today,
    input: 100,
    output: 50,
    cache: 10,
    ...over,
  };
}

function make(rows: unknown[], daily: unknown = { enabled: true, override: null, used: 10, allowance: 20 }) {
  const chain: Record<string, unknown> = {};
  for (const m of ['select', 'from', 'innerJoin', 'leftJoin', 'where']) chain[m] = () => chain;
  chain.orderBy = () => Promise.resolve(rows);
  const queue = { state: vi.fn().mockResolvedValue({ daily, weeklyBudget: 50 }) };
  const board = {
    projectByKey: vi.fn().mockResolvedValue({}),
    ticketByKey: vi.fn().mockResolvedValue({ ticket: { storyPoints: 5 } }),
  };
  const svc = new UsageService(chain as never, queue as never, board as never);
  return { svc, board };
}

describe('UsageService', () => {
  it('aggregates the whole workplace and calibrates the budget', async () => {
    const { svc, board } = make([run({}), run({ projectKey: 'OTHER', number: 2, at: dayAgo })]);
    const r = await svc.report(7);
    expect(board.projectByKey).not.toHaveBeenCalled();
    expect(r.scope).toBe('all');
    expect(r.tickets).toHaveLength(2);
    expect(r.budget.dailyTokens).toBe(300);
    expect(r.budget.weeklyTokens).toBe(750);
  });

  it('reports new and cache tokens apart in totals, per day and per ticket', async () => {
    const { svc } = make([run({ cache: 1000 }), run({ number: 2, cache: 500, input: 10, output: 5 })]);
    const r = await svc.report(7);
    expect(r.totals).toMatchObject({ input: 110, output: 55, cache: 1500 });
    expect(r.perDay[0]).toMatchObject({ input: 110, output: 55, cache: 1500 });
    expect(r.tickets.map((t) => [t.key, t.tokens, t.cache])).toEqual([
      ['HIVE-1', 150, 1000],
      ['HIVE-2', 15, 500],
    ]);
  });

  it('filters by project and has no budget without usage today', async () => {
    const { svc, board } = make([run({ at: dayAgo }), run({ projectKey: 'OTHER', number: 2, at: dayAgo })], null);
    const r = await svc.report(7, 'hive');
    expect(board.projectByKey).toHaveBeenCalledWith('hive');
    expect(r.scope).toBe('project');
    expect(r.tickets).toHaveLength(1);
    expect(r.budget.dailyTokens).toBeNull();
  });

  it('handles runs without ticket and budget switched off', async () => {
    const { svc } = make([run({ number: null, title: null, points: null, doneAt: null })], {
      enabled: true,
      override: 'off',
      used: 10,
      allowance: 20,
    });
    const r = await svc.report(0);
    expect(r.budget.dailyTokens).toBeNull();
  });

  it('previews the median for the ticket points', async () => {
    const rows = [1, 2, 3].map((n) => run({ number: n, at: dayAgo, input: 100 * n, output: 0 }));
    const { svc } = make(rows);
    const p = await svc.preview('HIVE-9');
    expect(p.points).toBe(5);
    expect(p.sample).toBe(3);
    expect(p.median).toBe(200);
  });
});
