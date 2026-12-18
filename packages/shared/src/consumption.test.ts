import { describe, expect, it } from 'vitest';
import { cacheOrUnknown, consumptionReport, type ConsumptionRow } from './usage';

const row = (o: Partial<ConsumptionRow>): ConsumptionRow => ({
  ticketKey: 'A-1',
  title: 'T',
  points: 5,
  role: 'developer',
  day: '2026-01-01',
  input: 100,
  output: 0,
  cache: 1000,
  turns: 2,
  ...o,
});

describe('consumptionReport (HIVE-234)', () => {
  it('sums new, cache and weighted; unknown runs stay out of the cache sums', () => {
    const r = consumptionReport(
      [row({}), row({ ticketKey: 'A-2', cache: null, turns: 0, day: '2026-01-02', points: null })],
      { from: '2026-01-01', to: '2026-01-02' },
    );
    expect(r.totals).toMatchObject({ neu: 200, cache: 1000, weighted: 300, runs: 2, unknownRuns: 1 });
    expect(r.unknownCacheRuns).toBe(1);
    expect(r.perRole).toHaveLength(1);
    expect(r.perDay.map((d) => d.day)).toEqual(['2026-01-01', '2026-01-02']);
  });

  it('tokens per story point: only tickets with points, the others are counted apart', () => {
    const r = consumptionReport(
      [row({ input: 500 }), row({ ticketKey: 'A-2', points: 2, input: 100 }), row({ ticketKey: 'A-3', points: null })],
      { from: 'a', to: 'b' },
    );
    expect(r.tokensPerPoint).toMatchObject({ overall: Math.round(600 / 7), ticketsWithPoints: 2, ticketsWithoutPoints: 1 });
    expect(r.tokensPerPoint.perDay).toEqual([{ day: '2026-01-01', tickets: 2, points: 7, tokensPerPoint: Math.round(600 / 7) }]);
  });

  it('has no quota without points', () => {
    const r = consumptionReport([row({ points: null })], { from: 'a', to: 'b' });
    expect(r.tokensPerPoint.overall).toBeNull();
    expect(r.tokensPerPoint.perDay).toEqual([]);
  });

  it('caps lists: top default 5, max 10, days 92', () => {
    const many = Array.from({ length: 30 }, (_, i) => row({ ticketKey: `A-${i}`, input: i + 1 }));
    expect(consumptionReport(many, { from: 'a', to: 'b' }).topTickets).toHaveLength(5);
    expect(consumptionReport(many, { from: 'a', to: 'b', top: 99 }).topTickets).toHaveLength(10);
    expect(consumptionReport(many, { from: 'a', to: 'b', top: 3 }).topTickets[0]!.ticket).toBe('A-29');
    const days = Array.from({ length: 120 }, (_, i) => row({ day: `d${String(i).padStart(3, '0')}` }));
    expect(consumptionReport(days, { from: 'a', to: 'b' }).perDay).toHaveLength(92);
  });

  it('cacheOrUnknown marks only old runs', () => {
    expect(cacheOrUnknown(0, 0, 50)).toBeNull();
    expect(cacheOrUnknown(0, 0, 0)).toBe(0);
    expect(cacheOrUnknown(0, 3, 50)).toBe(0);
    expect(cacheOrUnknown(10, 0, 50)).toBe(10);
  });
});
