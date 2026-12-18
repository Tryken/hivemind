import { describe, expect, it } from 'vitest';
import { LAGEBILD_LINE_MAX } from '@ab/shared';
import { deviationsOf, situationRow, type TicketFacts } from './situation';

const NOW = Date.UTC(2026, 11, 18, 12, 0, 0);
const min = (m: number) => NOW - m * 60_000;

const base = (o: Partial<TicketFacts> = {}): TicketFacts => ({
  key: 'HIVE-1',
  title: 'Ein Ticket',
  column: 'In Arbeit',
  triggerRole: 'developer',
  lastMovementAt: min(1),
  idleSince: min(1),
  systemTags: [],
  openQuestion: false,
  blockers: [],
  projectPaused: false,
  activeRun: null,
  lastRun: null,
  returns: 0,
  ...o,
});
const running = (o: Partial<NonNullable<TicketFacts['activeRun']>> = {}): TicketFacts['activeRun'] => ({
  role: 'developer',
  status: 'running',
  rank: null,
  lastStepAt: min(1),
  lastStep: 'Datei gelesen',
  startedAt: min(30),
  ...o,
});

describe('Lagebild deviation rules (HIVE-236b)', () => {
  it('flags an agent column without a running or queued run', () => {
    expect(deviationsOf(base({ idleSince: min(30), lastMovementAt: min(30) }), NOW)).toEqual(['agent_column_without_run']);
    expect(deviationsOf(base({ idleSince: min(5) }), NOW)).toEqual([]);
    expect(deviationsOf(base({ idleSince: min(30), lastMovementAt: min(30), activeRun: running() }), NOW)).toEqual([]);
    expect(deviationsOf(base({ idleSince: min(30), lastMovementAt: min(30), blockers: ['HIVE-2'] }), NOW)).toEqual([]);
  });

  it('flags an open question or approval', () => {
    expect(deviationsOf(base({ openQuestion: true }), NOW)).toEqual(['open_question']);
    expect(deviationsOf(base({ systemTags: ['Rückfrage'] }), NOW)).toEqual(['open_question']);
    expect(deviationsOf(base({ systemTags: ['Freigabe'] }), NOW)).toEqual(['open_approval']);
  });

  it('flags a failed last run without a new one', () => {
    expect(deviationsOf(base({ lastRun: { status: 'failed' }, idleSince: min(1) }), NOW)).toEqual(['failed_run']);
    expect(deviationsOf(base({ lastRun: { status: 'failed' }, activeRun: running() }), NOW)).toEqual([]);
    expect(deviationsOf(base({ lastRun: { status: 'done' } }), NOW)).toEqual([]);
  });

  it('flags a running run without a step for the threshold', () => {
    expect(deviationsOf(base({ activeRun: running({ lastStepAt: min(25) }) }), NOW)).toEqual(['step_stalled']);
    expect(deviationsOf(base({ activeRun: running({ lastStepAt: null, startedAt: min(25) }) }), NOW)).toEqual(['step_stalled']);
    expect(deviationsOf(base({ activeRun: running({ lastStepAt: min(5) }) }), NOW)).toEqual([]);
  });

  it('flags a ticket with many returns', () => {
    expect(deviationsOf(base({ activeRun: running(), returns: 3 }), NOW)).toEqual(['many_returns']);
    expect(deviationsOf(base({ activeRun: running(), returns: 2 }), NOW)).toEqual([]);
  });

  it('safety net: a ticket without movement for 24 h is listed', () => {
    const f = base({ triggerRole: null, column: 'Review', lastMovementAt: min(24 * 60 + 1), idleSince: min(24 * 60 + 1) });
    expect(deviationsOf(f, NOW)).toEqual(['no_movement']);
    expect(situationRow(f, NOW).line).toContain('seit 24 h ohne Bewegung');
    expect(deviationsOf({ ...f, lastMovementAt: min(23 * 60) }, NOW)).toEqual([]);
  });
});

describe('Lagebild row states', () => {
  const state = (o: Partial<TicketFacts>) => situationRow(base(o), NOW);

  it('describes running, queued, blocked, parked and idle', () => {
    expect(state({ activeRun: running() })).toMatchObject({ state: 'running' });
    expect(state({ activeRun: running() }).line).toContain('läuft: developer, Datei gelesen');
    expect(state({ activeRun: running({ status: 'queued', rank: 3 }) }).line).toContain('Warteschlange, Rang 3');
    expect(state({ blockers: ['HIVE-7'] }).line).toContain('wartet auf HIVE-7');
    expect(state({ systemTags: ['Wartet auf CI'] }).line).toContain('geparkt: Wartet auf CI');
    expect(state({ openQuestion: true }).line).toContain('geparkt: Rückfrage');
    expect(state({ systemTags: ['Freigabe'] }).line).toContain('geparkt: Freigabe');
    const idle = state({ triggerRole: null, lastMovementAt: min(5 * 60), idleSince: min(5 * 60) });
    expect(idle.state).toBe('idle');
    expect(idle.line).toContain('liegt seit 5 h ohne Lauf');
  });

  it('keeps every line within 160 characters and keeps the deviation flags', () => {
    const long = base({
      key: 'HIVE-1234',
      title: 'x'.repeat(300),
      column: 'Sehr lange Spaltenbezeichnung '.repeat(3),
      systemTags: ['Rückfrage', 'Freigabe'],
      openQuestion: true,
      returns: 9,
      lastRun: { status: 'failed' },
      lastMovementAt: min(100 * 60),
      idleSince: min(100 * 60),
    });
    const row = situationRow(long, NOW);
    expect(row.line.length).toBeLessThanOrEqual(LAGEBILD_LINE_MAX);
    expect(row.deviations.length).toBeGreaterThan(3);
    expect(row.line).toContain('Rückfrage offen');
  });
});
