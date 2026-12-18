import { describe, expect, it } from 'vitest';
import { computeWaitReason, type WaitReasonInput } from './wait-reason';

const NOW = Date.parse('2026-12-15T12:00:00Z');
const min = (m: number) => NOW - m * 60_000;
const base: WaitReasonInput = {
  now: NOW,
  columnName: 'Backlog',
  triggerRole: null,
  isDoneColumn: false,
  openBlockers: [],
  forced: false,
  activeRun: null,
  lastRun: null,
  idleSince: min(1),
};
type Active = NonNullable<WaitReasonInput['activeRun']>;
const queued = (state: Active['state'], rank: number | null = 3): Active => ({ status: 'queued', state, rank });

describe('computeWaitReason', () => {
  it('has nothing to say for done columns and running agents', () => {
    expect(computeWaitReason({ ...base, isDoneColumn: true, openBlockers: ['HIVE-1'] })).toBeNull();
    expect(computeWaitReason({ ...base, activeRun: { status: 'running', state: null, rank: null } })).toBeNull();
    expect(computeWaitReason({ ...base, activeRun: { status: 'waiting', state: null, rank: null } })).toBeNull();
  });

  it('dependency links the first open blocker, force start lifts it', () => {
    const r = computeWaitReason({ ...base, openBlockers: ['HIVE-12', 'HIVE-13'] });
    expect(r).toMatchObject({ type: 'dependency', text: 'wartet auf HIVE-12, HIVE-13', ticketKey: 'HIVE-12' });
    expect(computeWaitReason({ ...base, openBlockers: ['HIVE-12'], forced: true })).toBeNull();
  });

  it('HIVE-226: same files wait for the other ticket, force start lifts it', () => {
    const r = computeWaitReason({ ...base, fileLocks: ['HIVE-7'], activeRun: queued(null) });
    expect(r).toMatchObject({ type: 'file_overlap', text: 'wartet auf HIVE-7 (gleiche Dateien)', ticketKey: 'HIVE-7' });
    expect(computeWaitReason({ ...base, fileLocks: ['HIVE-7'], forced: true })).toBeNull();
  });

  it('dependency beats the queue', () => {
    const r = computeWaitReason({ ...base, openBlockers: ['HIVE-12'], activeRun: queued(null) });
    expect(r?.type).toBe('dependency');
  });

  it('queued: rank when the run starts soon, with and without rank', () => {
    const soon = { type: 'queued', text: 'startet gleich', until: null } as const;
    expect(computeWaitReason({ ...base, activeRun: queued(soon, 3) })).toMatchObject({ type: 'queued', text: 'Warteschlange, Platz 3', rank: 3 });
    expect(computeWaitReason({ ...base, activeRun: queued(null, null) })).toMatchObject({ type: 'queued', text: 'Warteschlange' });
  });

  it('queued: limit, budget, machine and agent limit keep their type and time', () => {
    const until = '2026-12-15T16:30:00.000Z';
    expect(computeWaitReason({ ...base, activeRun: queued({ type: 'limit_5h', text: '5h-Limit, weiter um 17:30', until }) })).toMatchObject({ type: 'limit_5h', until, rank: 3 });
    expect(computeWaitReason({ ...base, activeRun: queued({ type: 'budget_daily', text: 'Tagesbudget erreicht, weiter ab 00:00', until }) })?.type).toBe('budget_daily');
    expect(computeWaitReason({ ...base, activeRun: queued({ type: 'machine_offline', text: 'Rechner offline', until: null }) })?.type).toBe('machine_offline');
    expect(computeWaitReason({ ...base, activeRun: queued({ type: 'queued', text: 'Limit 2/2 erreicht', until: null }) })).toMatchObject({ type: 'queued', text: 'Limit 2/2 erreicht' });
  });

  it('stuck: agent column or "In Arbeit" without run for 15 minutes', () => {
    const r = computeWaitReason({ ...base, columnName: 'Entwicklung', triggerRole: 'developer', idleSince: min(42) });
    expect(r).toMatchObject({ type: 'stuck', text: 'hängt seit 42 Min, kein Lauf' });
    expect(computeWaitReason({ ...base, columnName: 'In Arbeit', triggerRole: 'developer', idleSince: min(15) })?.type).toBe('stuck');
    expect(computeWaitReason({ ...base, columnName: 'Entwicklung', triggerRole: 'developer', idleSince: min(14) })).toBeNull();
  });

  it('stuck counts from the end of the last run', () => {
    const r = computeWaitReason({
      ...base,
      columnName: 'In Arbeit',
      triggerRole: 'developer',
      idleSince: min(60),
      lastRun: { role: 'developer', status: 'failed', at: min(5) },
    });
    expect(r).toBeNull();
  });

  it('no_agent: "In Arbeit" without agent, then stuck', () => {
    expect(computeWaitReason({ ...base, columnName: 'In Arbeit' })).toMatchObject({ type: 'no_agent' });
    expect(computeWaitReason({ ...base, columnName: 'In Arbeit', idleSince: min(30) })?.type).toBe('stuck');
  });

  it('handoff_pending: developer is done, ticket waits for the test', () => {
    const lastRun = { role: 'developer', status: 'done', at: min(3) };
    expect(computeWaitReason({ ...base, columnName: 'Bereit zum Testen', lastRun })?.type).toBe('handoff_pending');
    expect(computeWaitReason({ ...base, columnName: 'Bereit zum Testen', lastRun: { ...lastRun, role: 'reviewer' } })).toBeNull();
    expect(computeWaitReason(base)).toBeNull();
  });
});
