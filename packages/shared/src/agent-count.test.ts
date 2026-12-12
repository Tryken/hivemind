import { describe, expect, it } from 'vitest';
import { agentCountLabel, targetAgentCount } from './agents';

describe('HIVE-77 targetAgentCount', () => {
  it('without budget data the count is max', () => {
    expect(targetAgentCount({ min: 1, max: 4 })).toEqual({ count: 4, overridden: false, throttleReason: null });
  });

  it('min = max is a fixed value', () => {
    const r = targetAgentCount({ min: 3, max: 3, usage: { used: 0.9, elapsed: 0.1 } });
    expect(r.count).toBe(3);
  });

  it('steps down one at a time when usage runs ahead of plan, never below min', () => {
    const usage = { used: 0.7, elapsed: 0.3 };
    const a = targetAgentCount({ min: 2, max: 4, current: 4, usage });
    expect(a.count).toBe(3);
    expect(a.throttleReason).toBe('gedrosselt: Tagesbudget zu 70 % verbraucht');
    expect(targetAgentCount({ min: 2, max: 4, current: 2, usage }).count).toBe(2);
  });

  it('steps up one at a time with budget left and waiting runs, never above max', () => {
    const usage = { used: 0.1, elapsed: 0.6 };
    expect(targetAgentCount({ min: 1, max: 4, current: 2, usage, waiting: 3 }).count).toBe(3);
    expect(targetAgentCount({ min: 1, max: 4, current: 4, usage, waiting: 3 }).count).toBe(4);
  });

  it('holds the count without waiting runs or inside the margin', () => {
    expect(targetAgentCount({ min: 1, max: 4, current: 2, usage: { used: 0.1, elapsed: 0.6 }, waiting: 0 }).count).toBe(2);
    expect(targetAgentCount({ min: 1, max: 4, current: 2, usage: { used: 0.5, elapsed: 0.45 }, waiting: 2 }).count).toBe(2);
  });

  it('override wins and is clamped to min..max', () => {
    expect(targetAgentCount({ min: 1, max: 4, override: 2, usage: { used: 1, elapsed: 0 } })).toEqual({
      count: 2,
      overridden: true,
      throttleReason: null,
    });
    expect(targetAgentCount({ min: 2, max: 4, override: 9 }).count).toBe(4);
    expect(targetAgentCount({ min: 2, max: 4, override: 1 }).count).toBe(2);
  });

  it('normalises an inverted or oversized range', () => {
    expect(targetAgentCount({ min: 5, max: 3 }).count).toBe(5);
    expect(targetAgentCount({ min: 1, max: 20 }).count).toBe(8);
    expect(targetAgentCount({ min: 1, max: 4, usage: { used: 2, elapsed: 0 }, current: 4 }).throttleReason).toContain('100 %');
    expect(targetAgentCount({ min: 1, max: 4, usage: { used: -1, elapsed: 0 }, current: 1 }).throttleReason).toContain('0 %');
  });
});

describe('HIVE-77 agentCountLabel', () => {
  const base = { effective: 3, min: 1, max: 8, overridden: false, throttleReason: null };
  it('formats the range, throttle and override', () => {
    expect(agentCountLabel(base)).toBe('3 von 1–8');
    expect(agentCountLabel({ ...base, min: 8, effective: 8 })).toBe('8 von 8');
    expect(agentCountLabel({ ...base, throttleReason: 'gedrosselt: Tagesbudget zu 70 % verbraucht' })).toBe(
      '3 von 1–8, gedrosselt: Tagesbudget zu 70 % verbraucht',
    );
    expect(agentCountLabel({ ...base, overridden: true })).toBe('3 von 1–8, übersteuert');
  });
});
