import { describe, expect, it, vi } from 'vitest';
import { QueueService } from './queue.service';

/** Edge cases the end-to-end test cannot provoke reliably (races, odd errors). */
function make(call: () => Promise<unknown>, claim: unknown = { id: 'r' }) {
  const runs = { claim: vi.fn(async () => claim), setStatus: vi.fn(async () => ({})) };
  const notifications = { create: vi.fn(async () => ({})) };
  const machines = { hub: { call: vi.fn(call) } };
  const q = new QueueService(
    {} as never,
    () => 0,
    runs as never,
    machines as never,
    {} as never,
    { emit: vi.fn(), subscribe: vi.fn() } as never,
    notifications as never,
    {} as never,
  );
  (q as unknown as { payload: () => Promise<object> }).payload = async () => ({});
  const dispatch = (q as unknown as { dispatch: (r: object, p: object) => Promise<boolean> }).dispatch.bind(q);
  return { q, runs, notifications, dispatch };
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

  it('hands over nothing for runs without a ticket', async () => {
    const { q } = make(async () => ({}));
    await expect(q.handOver({ ticketId: null } as never)).resolves.toBeUndefined();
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
