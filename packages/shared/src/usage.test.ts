import { describe, expect, it } from 'vitest';
import { aggregateUsage, median, pointStats, previewUsage, type UsageRow } from './usage';

const row = (o: Partial<UsageRow>): UsageRow => ({
  ticketKey: 'A-1',
  title: 'T',
  points: 5,
  done: true,
  role: 'developer',
  model: 'm1',
  day: '2026-12-01',
  input: 100,
  output: 50,
  cache: 10,
  ...o,
});

describe('median', () => {
  it('handles empty, odd and even lists', () => {
    expect(median([])).toBeNull();
    expect(median([5, 1, 3])).toBe(3);
    expect(median([1, 2, 3, 10])).toBe(3);
  });
});

describe('pointStats', () => {
  it('needs 3 finished tickets per point value', () => {
    const t = (points: 5 | 3, tokens: number, done = true) => ({ points, tokens, done });
    const s = pointStats([t(5, 10), t(5, 30), t(5, 20), t(3, 5), t(3, 7), t(3, 9, false)]);
    expect(s).toEqual([
      { points: 3, count: 2, median: null },
      { points: 5, count: 3, median: 20 },
    ]);
  });
});

describe('aggregateUsage', () => {
  it('sums per day, ticket, role and model; counts returns', () => {
    const r = aggregateUsage(
      [
        row({}),
        row({ day: '2026-12-02', output: 150 }),
        row({ role: 'reviewer', model: 'm2' }),
        row({ ticketKey: 'A-2', points: null, role: 'developer' }),
        row({ ticketKey: null, role: 'orchestrator', title: '' }),
      ],
      { days: 7, scope: 'project' },
    );
    expect(r.totals).toEqual({ input: 500, output: 350, cache: 50, runs: 5 });
    expect(r.perDay.map((d) => d.day)).toEqual(['2026-12-01', '2026-12-02']);
    const a1 = r.tickets.find((t) => t.key === 'A-1')!;
    expect(a1).toMatchObject({ tokens: 150 + 250 + 150, runs: 3, returns: 1 });
    expect(r.tickets[0]!.key).toBe('A-1');
    expect(r.scatter).toEqual([{ key: 'A-1', points: 5, tokens: 550 }]);
    expect(r.roles.map((x) => x.role)).toContain('reviewer');
    expect(r.models.find((m) => m.name === 'm2')!.runs).toBe(1);
    expect(r.budget).toEqual({ dailyTokens: null, weeklyTokens: null });
  });
});

describe('previewUsage', () => {
  const fin = [10, 20, 30].map((tokens) => ({ points: 5 as const, tokens, done: true }));
  it('uses the median and flags exceeding the daily budget', () => {
    expect(previewUsage(5, fin, 100, 85)).toMatchObject({ median: 20, percent: 20, exceeds: true });
    expect(previewUsage(5, fin, 100, 10).exceeds).toBe(false);
  });
  it('gives no median with too little data or no points', () => {
    expect(previewUsage(5, fin.slice(0, 2), 100, 0)).toMatchObject({ median: null, sample: 2, exceeds: false });
    expect(previewUsage(null, fin, null, 0).median).toBeNull();
  });
});
