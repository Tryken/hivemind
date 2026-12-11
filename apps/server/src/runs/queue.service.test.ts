import { describe, expect, it, vi } from 'vitest';
import { QueueService } from './queue.service';

/** Edge cases the end-to-end test cannot provoke reliably (races, odd errors). */
function make(call: () => Promise<unknown>, claim: unknown = { id: 'r' }) {
  const runs = { claim: vi.fn(async () => claim), setStatus: vi.fn(async () => ({})) };
  const notifications = { create: vi.fn(async () => ({})) };
  const machines = { hub: { call: vi.fn(call) } };
  const serverRunner = { workDir: '/srv/runs', start: vi.fn(async () => undefined), stop: vi.fn() };
  const q = new QueueService(
    {} as never,
    () => 0,
    runs as never,
    machines as never,
    {} as never,
    { emit: vi.fn(), subscribe: vi.fn() } as never,
    notifications as never,
    {} as never,
    serverRunner as never,
  );
  (q as unknown as { payload: () => Promise<object> }).payload = async () => ({});
  const dispatch = (
    q as unknown as { dispatch: (r: object, p: object, onServer?: boolean) => Promise<boolean> }
  ).dispatch.bind(q);
  return { q, runs, notifications, dispatch, serverRunner };
}
const run = { id: 'r', ticketId: 't' };
const project = { machineId: 'm' };

describe('QueueService edge cases', () => {
  it('skips a run another pass already claimed', async () => {
    const { dispatch, runs } = make(async () => ({}), null);
    expect(await dispatch(run, project)).toBe(false);
    expect(runs.setStatus).not.toHaveBeenCalled();
  });

  it('fails a run on a non-RPC error, also when the error is not an Error', async () => {
    const { dispatch, runs, notifications } = make(() => Promise.reject('kaputt'));
    expect(await dispatch(run, project)).toBe(false);
    expect(runs.setStatus).toHaveBeenCalledWith('r', 'failed', 'kaputt');
    expect(notifications.create).toHaveBeenCalledWith('failed', 'Agent konnte nicht starten: kaputt', 't');
  });

  it('starts a server run in-process, claims it without a machine and fails it when the token is unusable', async () => {
    const { dispatch, runs, serverRunner, notifications } = make(async () => ({}));
    expect(await dispatch(run, project, true)).toBe(true);
    expect(runs.claim).toHaveBeenCalledWith('r', null);
    expect(serverRunner.start).toHaveBeenCalled();

    serverRunner.start.mockRejectedValueOnce(new Error('Kein Claude-Token auf dem Server hinterlegt'));
    expect(await dispatch(run, project, true)).toBe(false);
    expect(runs.setStatus).toHaveBeenCalledWith('r', 'failed', 'Kein Claude-Token auf dem Server hinterlegt');
    expect(notifications.create).toHaveBeenCalledWith(
      'failed',
      'Agent konnte nicht starten: Kein Claude-Token auf dem Server hinterlegt',
      't',
    );
  });

  it('stops server runs in-process and machine runs through the tunnel', async () => {
    const { q, serverRunner } = make(async () => ({}));
    const hubCall = (q as unknown as { machines: { hub: { call: ReturnType<typeof vi.fn> } } }).machines.hub.call;
    await (q as unknown as { onEvent: (e: object) => Promise<void> }).onEvent({
      name: 'runs.cancel',
      data: { runs: [{ id: 's1', machineId: null }, { id: 'l1', machineId: 'm' }] },
    });
    expect(serverRunner.stop).toHaveBeenCalledWith('s1');
    expect(hubCall).toHaveBeenCalledWith('m', 'run.stop', { runId: 'l1' }, 5_000);
  });

  it('skips queued runs whose project is gone', async () => {
    const { q, runs } = make(async () => ({}));
    (runs as unknown as { queued: () => Promise<object[]> }).queued = async () => [{ projectId: 'weg' }];
    (q as unknown as { db: object }).db = { select: () => ({ from: () => ({ where: async () => [] }) }) };
    await q.tick();
    expect(runs.claim).not.toHaveBeenCalled();
  });

  it('hands over nothing for runs without a ticket', async () => {
    const { q } = make(async () => ({}));
    await expect(q.handOver({ ticketId: null } as never)).resolves.toBeUndefined();
  });

  describe('ticket.entered guard', () => {
    /** Column lookup comes first, ticket lookup second. */
    function enter(col: object | undefined, ticket: object | undefined, enqueued = true) {
      const { q, runs } = make(async () => ({}));
      const enqueue = vi.fn(async () => enqueued);
      (runs as unknown as { enqueue: unknown }).enqueue = enqueue;
      const rows = [col ? [col] : [], ticket ? [ticket] : []];
      let n = 0;
      (q as unknown as { db: object }).db = { select: () => ({ from: () => ({ where: async () => rows[n++] ?? [] }) }) };
      const tick = vi.spyOn(q, 'tick').mockResolvedValue(undefined as never);
      const fire = () =>
        (q as unknown as { onEvent: (e: object) => Promise<void> }).onEvent({
          name: 'ticket.entered',
          data: { ticketId: 't', columnId: 'c1' },
        });
      return { fire, enqueue, tick };
    }
    const trigger = { triggerRole: 'developer' };

    it('enqueues when the ticket is still in the trigger column', async () => {
      const { fire, enqueue, tick } = enter(trigger, { columnId: 'c1', archivedAt: null });
      await fire();
      expect(enqueue).toHaveBeenCalledWith('t', 'developer');
      expect(tick).toHaveBeenCalled();
    });

    it('does not tick when nothing was enqueued', async () => {
      const { fire, tick } = enter(trigger, { columnId: 'c1', archivedAt: null }, false);
      await fire();
      expect(tick).not.toHaveBeenCalled();
    });

    it('ignores columns without trigger role', async () => {
      const { fire, enqueue } = enter({ triggerRole: null }, { columnId: 'c1', archivedAt: null });
      await fire();
      expect(enqueue).not.toHaveBeenCalled();
    });

    it('ignores a stale event when the ticket moved on', async () => {
      const { fire, enqueue } = enter(trigger, { columnId: 'c2', archivedAt: null });
      await fire();
      expect(enqueue).not.toHaveBeenCalled();
    });

    it('ignores an archived ticket', async () => {
      const { fire, enqueue } = enter(trigger, { columnId: 'c1', archivedAt: new Date() });
      await fire();
      expect(enqueue).not.toHaveBeenCalled();
    });

    it('ignores a deleted ticket', async () => {
      const { fire, enqueue } = enter(trigger, undefined);
      await fire();
      expect(enqueue).not.toHaveBeenCalled();
    });
  });

  it('wires and unwires its event subscription and timer', () => {
    const { q } = make(async () => ({}));
    const unsub = vi.fn();
    (q as unknown as { events: { subscribe: () => () => void } }).events.subscribe = () => unsub;
    q.onModuleInit();
    q.onModuleDestroy();
    expect(unsub).toHaveBeenCalled();
    q.onModuleDestroy(); // idempotent
  });
});
