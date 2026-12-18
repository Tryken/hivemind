import { describe, expect, it, vi } from 'vitest';
import { QueueService } from './queue.service';

/** HIVE-31: the scheduling pass holds back tickets with open predecessors (critical path: queue). */
function make(opts: { open: string[]; files?: string[]; force?: boolean; role?: string; ticketId?: string | null }) {
  const project = { id: 'p', machineId: 'm', repoPath: '/r', runLocation: 'local', paused: false, maxParallelAgents: 2 };
  const run = { id: 'r', projectId: 'p', role: opts.role ?? 'developer', ticketId: opts.ticketId === undefined ? 't' : opts.ticketId };
  const db = {
    select: () => ({
      from: () => Object.assign(Promise.resolve([{ v: null }]), { where: async () => [project] }),
    }),
  };
  const runs = { queued: async () => [run], countRunning: async () => 0 };
  const machines = { hub: { isOnline: () => true } };
  const board = {
    isForceStart: vi.fn(async () => !!opts.force),
    openBlockerKeys: vi.fn(async () => opts.open),
    fileLockKeys: vi.fn(async () => opts.files ?? []),
    setForceStart: vi.fn(async () => undefined),
  };
  const events = { emit: vi.fn(), subscribe: vi.fn() };
  const q = new QueueService(
    db as never,
    () => 0,
    runs as never,
    machines as never,
    board as never,
    events as never,
    {} as never,
    {} as never,
    {} as never,
  );
  const dispatch = vi.fn(async () => true);
  (q as unknown as { dispatch: typeof dispatch }).dispatch = dispatch;
  const pass = () => (q as unknown as { pass: () => Promise<void> }).pass();
  const onEvent = (e: object) => (q as unknown as { onEvent: (e: object) => Promise<void> }).onEvent(e);
  return { q, pass, onEvent, dispatch, board };
}

describe('queue dependency gating (HIVE-31)', () => {
  it('does not dispatch a run whose ticket has open predecessors', async () => {
    const { pass, dispatch, board } = make({ open: ['HM-1'] });
    await pass();
    expect(dispatch).not.toHaveBeenCalled();
    expect(board.setForceStart).not.toHaveBeenCalled();
  });

  it('dispatches once all predecessors are done', async () => {
    const { pass, dispatch, board } = make({ open: [] });
    await pass();
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(board.setForceStart).not.toHaveBeenCalled();
  });

  it('a one-time override dispatches despite open predecessors and resets itself', async () => {
    const { pass, dispatch, board } = make({ open: ['HM-1'], force: true });
    await pass();
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(board.openBlockerKeys).not.toHaveBeenCalled();
    expect(board.setForceStart).toHaveBeenCalledWith('t', false);
  });

  it('keeps the override when the dispatch did not happen', async () => {
    const { pass, dispatch, board } = make({ open: ['HM-1'], force: true });
    dispatch.mockResolvedValueOnce(false);
    await pass();
    expect(board.setForceStart).not.toHaveBeenCalled();
  });

  it('HIVE-226: holds the run back while a ticket with the same files is in work/review', async () => {
    const { pass, dispatch } = make({ open: [], files: ['HM-2'] });
    await pass();
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('HIVE-226: disjoint file lists start in parallel', async () => {
    const { pass, dispatch } = make({ open: [], files: [] });
    await pass();
    expect(dispatch).toHaveBeenCalledTimes(1);
  });

  it('HIVE-226: the one-time override beats the file lock', async () => {
    const { pass, dispatch, board } = make({ open: [], files: ['HM-2'], force: true });
    await pass();
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(board.fileLockKeys).not.toHaveBeenCalled();
    expect(board.setForceStart).toHaveBeenCalledWith('t', false);
  });

  it('runs without a ticket (chat) are never gated', async () => {
    const { pass, dispatch, board } = make({ open: ['HM-1'], role: 'consultant', ticketId: null });
    await pass();
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(board.isForceStart).not.toHaveBeenCalled();
  });

  it('re-evaluates when a predecessor is finished or deleted, not on other ticket updates', async () => {
    const { q, onEvent } = make({ open: [] });
    const tick = vi.spyOn(q, 'tick').mockResolvedValue(undefined);
    await onEvent({ name: 'ticket.upserted', data: { id: 'x', doneAt: null } });
    expect(tick).not.toHaveBeenCalled();
    await onEvent({ name: 'ticket.upserted', data: { id: 'x', doneAt: '2026-01-01T00:00:00.000Z' } });
    await onEvent({ name: 'ticket.deleted', data: { id: 'x', projectId: 'p' } });
    expect(tick).toHaveBeenCalledTimes(2);
  });
});
