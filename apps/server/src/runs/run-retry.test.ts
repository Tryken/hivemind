import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { boardColumns, comments, projects, tickets } from '../db/schema';
import { RunRetryService, escalationMessage } from './run-retry.service';

type Any = Record<string, unknown>;

function setup(over: { project?: Any; ticket?: Any; column?: Any; waitState?: unknown; history?: Any[] } = {}) {
  const rows = new Map<unknown, Any[]>([
    [tickets, [{ id: 't1', projectId: 'p1', number: 9, columnId: 'c1', loopReason: null, archivedAt: null, ...over.ticket }]],
    [projects, [{ id: 'p1', key: 'HIVE', paused: false, ...over.project }]],
    [boardColumns, [{ id: 'c1', name: 'In Arbeit', triggerRole: 'developer', ...over.column }]],
    [comments, [{ by: 'Developer', body: 'Übergabe offen' }]],
  ]);
  const chain = (t: unknown): unknown => {
    const c: Any = {};
    for (const m of ['where', 'orderBy', 'limit']) c[m] = () => c;
    c.then = (res: (v: unknown) => unknown) => res(rows.get(t));
    return c;
  };
  const db = { select: () => ({ from: chain }) };
  let history: Any[] = over.history ?? [];
  const runs = {
    onFailed: vi.fn(),
    recentForTicket: () => Promise.resolve(history),
    enqueue: vi.fn().mockResolvedValue({}),
  };
  const queue = { waitState: vi.fn().mockReturnValue(over.waitState ?? null), tick: vi.fn().mockResolvedValue(undefined) };
  const board = {
    addComment: vi.fn().mockResolvedValue({}),
    ticketByKey: () => Promise.resolve({ ticket: (rows.get(tickets) as Any[])[0], project: { key: 'HIVE' } }),
  };
  const chat = { send: vi.fn().mockResolvedValue({}) };
  const svc = new RunRetryService(db as never, runs as never, queue as never, board as never, chat as never);
  const fail = (n: number, error = 'Boom'): Any => {
    history = Array.from({ length: n }, () => ({ status: 'failed', role: 'developer' }));
    return { id: `r${n}`, ticketId: 't1', role: 'developer', status: 'failed', error };
  };
  return { svc, runs, queue, board, chat, fail };
}

describe('RunRetryService (HIVE-269)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('retries a failed run twice (2 min, then 10 min), commenting each attempt, then tells the orchestrator once', async () => {
    const s = setup();
    await s.svc.handleFailed(s.fail(1) as never);
    expect(s.board.addComment.mock.calls[0]![2]).toBe('Lauf gescheitert: Boom. Neuer Versuch 1/2');
    await vi.advanceTimersByTimeAsync(2 * 60_000 - 1);
    expect(s.runs.enqueue).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(s.runs.enqueue).toHaveBeenCalledTimes(1);

    await s.svc.handleFailed(s.fail(2) as never);
    expect(s.board.addComment.mock.calls[1]![2]).toBe('Lauf gescheitert: Boom. Neuer Versuch 2/2');
    await vi.advanceTimersByTimeAsync(10 * 60_000 - 1);
    expect(s.runs.enqueue).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(s.runs.enqueue).toHaveBeenCalledTimes(2);

    expect(s.chat.send).not.toHaveBeenCalled();
    await s.svc.handleFailed(s.fail(3) as never);
    await s.svc.handleFailed(s.fail(4) as never);
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(s.runs.enqueue).toHaveBeenCalledTimes(2);
    expect(s.chat.send).toHaveBeenCalledTimes(1);
    const [text, project] = s.chat.send.mock.calls[0]!;
    expect(project).toBe('HIVE');
    for (const part of ['HIVE-9', 'In Arbeit', 'Boom', 'Übergabe offen', '3']) expect(text).toContain(part);
  });

  it.each([
    ['paused project', { project: { paused: true } }],
    ['loop brake', { ticket: { loopReason: 'Schleife' } }],
    ['budget or limit', { waitState: { type: 'budget_daily', text: 'Tagesbudget erreicht' } }],
    ['machine offline', { waitState: { type: 'machine_offline', text: 'Rechner offline' } }],
    ['column without that agent', { column: { triggerRole: 'reviewer' } }],
  ])('no retry and no message: %s', async (_n, over) => {
    const s = setup(over as never);
    await s.svc.handleFailed(s.fail(1) as never);
    await s.svc.handleFailed(s.fail(3) as never);
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(s.runs.enqueue).not.toHaveBeenCalled();
    expect(s.board.addComment).not.toHaveBeenCalled();
    expect(s.chat.send).not.toHaveBeenCalled();
  });

  it('does not enqueue if the project got paused while waiting', async () => {
    const s = setup();
    await s.svc.handleFailed(s.fail(1) as never);
    s.queue.waitState.mockReturnValue({ type: 'limit_5h', text: 'x' });
    await vi.advanceTimersByTimeAsync(2 * 60_000);
    expect(s.runs.enqueue).not.toHaveBeenCalled();
  });

  it('counter is per role: a run of another role starts again at 0', async () => {
    const s = setup();
    expect(await s.svc.failureCount('t1', 'developer')).toBe(0);
    const run = s.fail(2);
    expect(await s.svc.failureCount('t1', 'developer')).toBe(2);
    expect(await s.svc.failureCount('t1', 'reviewer')).toBe(0);
    expect(run).toBeTruthy();
  });

  it('stall without run: exactly one message per stall until cleared', async () => {
    const s = setup();
    expect(await s.svc.escalate('HIVE-9', null, 0)).toBe(true);
    expect(await s.svc.escalate('HIVE-9', null, 0)).toBe(false);
    expect(s.chat.send).toHaveBeenCalledTimes(1);
    expect(s.svc.wasEscalated('HIVE-9')).toBe(true);
    s.svc.clearEscalation('HIVE-9');
    expect(await s.svc.escalate('HIVE-9', null, 0)).toBe(true);
  });

  it('ignores orchestrator runs, hooks into RunsService and cleans up timers', async () => {
    const s = setup();
    s.svc.onModuleInit();
    expect(s.runs.onFailed).toHaveBeenCalled();
    await s.svc.handleFailed({ ticketId: null, role: 'developer' } as never);
    await s.svc.handleFailed({ ticketId: 't1', role: 'orchestrator' } as never);
    await s.svc.handleFailed(s.fail(1) as never);
    s.svc.onModuleDestroy();
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(s.runs.enqueue).not.toHaveBeenCalled();
  });

  it('message is readable and gives no extra permissions', () => {
    const m = escalationMessage({ key: 'HIVE-9', column: 'In Arbeit', error: null, lastComment: null, runs: 0 });
    expect(m).toContain('Es gibt keinen Lauf');
    expect(m).toContain('HIVE-253');
    expect(m).toContain('Posteingang');
  });
});
