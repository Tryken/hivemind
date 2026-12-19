import { beforeEach, describe, expect, it, vi } from 'vitest';
import { computeWaitReason, type WaitReasonInput } from './wait-reason';
import { StallAlarmService, stallMessage } from './stall-alarm.service';
import type { StalledTicket } from './run-control.service';

const NOW = Date.parse('2026-12-15T12:00:00Z');
const min = (m: number) => NOW - m * 60_000;
const base: WaitReasonInput = {
  now: NOW,
  columnName: 'In Arbeit',
  triggerRole: 'developer',
  isDoneColumn: false,
  openBlockers: [],
  forced: false,
  activeRun: null,
  lastRun: null,
  idleSince: min(1),
};

describe('stall detection (HIVE-180)', () => {
  it('reports after 15 min, not at 14, with an artificial clock', () => {
    expect(computeWaitReason({ ...base, idleSince: min(14) })).toBeNull();
    expect(computeWaitReason({ ...base, idleSince: min(16) })?.type).toBe('stuck');
  });

  it.each([
    ['open dependency', { openBlockers: ['HIVE-1'] }],
    ['queue', { activeRun: { status: 'queued' as const, state: null, rank: 2 } }],
    ['machine offline', { activeRun: { status: 'queued' as const, state: { type: 'machine_offline' as const, text: 'x', until: null }, rank: 1 } }],
    ['5h limit', { activeRun: { status: 'queued' as const, state: { type: 'limit_5h' as const, text: 'x', until: null }, rank: 1 } }],
    ['daily budget', { activeRun: { status: 'queued' as const, state: { type: 'budget_daily' as const, text: 'x', until: null }, rank: 1 } }],
    ['running', { activeRun: { status: 'running' as const, state: null, rank: null } }],
    ['open question / waiting on CI / paused project', { parked: true }],
    ['ready to test', { columnName: 'Bereit zum Testen', triggerRole: null }],
  ])('parked: %s is not stuck', (_n, patch) => {
    expect(computeWaitReason({ ...base, idleSince: min(60), ...patch })?.type).not.toBe('stuck');
  });
});

const stalled: StalledTicket = {
  ticket: 'HIVE-9',
  projectKey: 'HIVE',
  title: 'T',
  column: 'In Arbeit',
  since: new Date(min(16)).toISOString(),
  minutes: 16,
  lastRun: { role: 'developer', status: 'failed', at: new Date(min(20)).toISOString() },
  lastComment: { by: 'Developer', text: 'Übergabe offen' },
};

describe('StallAlarmService', () => {
  const retry = { wasEscalated: vi.fn().mockReturnValue(false), escalate: vi.fn().mockResolvedValue(true), clearEscalation: vi.fn() };
  beforeEach(() => retry.escalate.mockClear());

  it('message has key, column, time, last run and last comment', () => {
    const m = stallMessage(stalled);
    expect(m).toContain('HIVE-9');
    expect(m).toContain('In Arbeit');
    expect(m).toContain('developer failed');
    expect(m).toContain('Übergabe offen');
    expect(stallMessage({ ...stalled, lastRun: null, lastComment: null })).toContain('noch keiner');
  });

  it('creates no message for a paused project (16 min without run)', async () => {
    // A paused project marks its tickets as parked, so stalled() yields nothing.
    expect(computeWaitReason({ ...base, idleSince: min(16), parked: true })?.type).not.toBe('stuck');
    const create = vi.fn();
    const svc = new StallAlarmService(
      { env: 'test' } as never,
      { stalled: () => Promise.resolve([]) } as never,
      { ticketByKey: () => Promise.resolve({ ticket: { id: 't1' } }) } as never,
      { create } as never,
      retry as never,
    );
    expect(await svc.check()).toEqual([]);
    expect(create).not.toHaveBeenCalled();
  });

  it('creates exactly one message per stall and again after it was resolved', async () => {
    let list = [stalled];
    const create = vi.fn().mockResolvedValue({});
    const svc = new StallAlarmService(
      { env: 'test' } as never,
      { stalled: () => Promise.resolve(list) } as never,
      { ticketByKey: () => Promise.resolve({ ticket: { id: 't1' } }) } as never,
      { create } as never,
      retry as never,
    );
    expect(await svc.check()).toEqual(['HIVE-9']);
    expect(await svc.check()).toEqual([]);
    expect(create).toHaveBeenCalledTimes(1);
    expect(retry.escalate).toHaveBeenCalledTimes(1); // HIVE-269: one orchestrator message per stall
    list = [];
    await svc.check();
    list = [stalled];
    expect(await svc.check()).toEqual(['HIVE-9']);
    expect(create).toHaveBeenCalledTimes(2);
    expect(retry.escalate).toHaveBeenCalledTimes(2);
    svc.onModuleInit();
    svc.onModuleDestroy();
  });
});
