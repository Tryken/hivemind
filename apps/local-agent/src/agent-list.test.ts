import { describe, expect, it, vi } from 'vitest';
import { agentActions, agentRows, EMPTY_TEXT, formatDuration, ticketUrl } from './agent-list';

const run = { runId: 'r1', ticketKey: 'HIVE-200', role: 'developer', step: 'Liest runner.ts', startedAt: 1_000 };

describe('agent list', () => {
  it('shows ticket, role, step and duration', () => {
    const [row] = agentRows([run], 1_000 + 303_000, 'https://hive.example.com');
    expect(row).toMatchObject({ runId: 'r1', ticket: 'HIVE-200', role: 'Entwickler', step: 'Liest runner.ts', duration: '5 min 03 s' });
  });

  it('formats durations', () => {
    expect(formatDuration(42_000)).toBe('42 s');
    expect(formatDuration(3_720_000)).toBe('1 h 02 min');
    expect(formatDuration(-5)).toBe('0 s');
  });

  it('empty list gives no rows and a hint text', () => {
    expect(agentRows([], 0, '')).toEqual([]);
    expect(EMPTY_TEXT).toMatch(/Keine Läufe/);
  });

  it('builds the ticket url', () => {
    expect(ticketUrl('https://hive.example.com/', 'HIVE-200')).toBe('https://hive.example.com/p/HIVE/t/HIVE-200');
    expect(ticketUrl('http://localhost:3000', 'AB-1')).toBe('http://localhost:3000/p/AB/t/AB-1');
    expect(ticketUrl('', 'HIVE-1')).toBeNull();
    expect(ticketUrl('file:///x', 'HIVE-1')).toBeNull();
    expect(ticketUrl('nonsense', 'HIVE-1')).toBeNull();
    expect(ticketUrl('https://h.example.com', 'orchestrator')).toBeNull();
  });

  const make = () => {
    const runner = { list: vi.fn(() => [run]), stop: vi.fn(() => ({ stopped: true })) };
    const openExternal = vi.fn(async () => undefined);
    const actions = agentActions({ runner, serverUrl: () => 'https://hive.example.com', openExternal, now: () => 2_000 });
    return { runner, openExternal, actions };
  };

  it('stop sends the stop for exactly this run', () => {
    const { runner, actions } = make();
    expect(actions.stop('r1')).toEqual({ stopped: true });
    expect(runner.stop).toHaveBeenCalledWith({ runId: 'r1' });
    expect(actions.stop(42)).toEqual({ stopped: false });
    expect(runner.stop).toHaveBeenCalledTimes(1);
  });

  it('jump opens the ticket url in the default browser', async () => {
    const { openExternal, actions } = make();
    expect(await actions.openTicket('HIVE-200')).toBe(true);
    expect(openExternal).toHaveBeenCalledWith('https://hive.example.com/p/HIVE/t/HIVE-200');
    expect(await actions.openTicket('nope')).toBe(false);
    expect(openExternal).toHaveBeenCalledTimes(1);
  });

  it('list returns rows', () => {
    expect(make().actions.list()[0]?.duration).toBe('1 s');
  });
});
