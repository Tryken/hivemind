import { afterEach, describe, expect, it, vi } from 'vitest';
import { MachinesService, OFFLINE_ALERT_MS } from './machines.service';

afterEach(() => vi.useRealTimers());

function setup(row: Record<string, unknown> = {}) {
  const r = { id: 'm1', name: 'sciesla-rechner', revokedAt: null, lastSeenAt: new Date(), createdAt: new Date(), ...row };
  const rows = [r];
  const db = {
    select: () => ({ from: () => Object.assign(Promise.resolve(rows), { where: async () => rows }) }),
  };
  const create = vi.fn(async () => ({}));
  const svc = new MachinesService(db as never, { emit: vi.fn() } as never, { onChange: vi.fn() } as never, { create } as never);
  return { svc, create };
}

const link = { send: vi.fn(), close: vi.fn() };

describe('Rechner offline nach Update (HIVE-190)', () => {
  it('names the threshold: 10 minutes', () => {
    expect(OFFLINE_ALERT_MS).toBe(10 * 60_000);
  });

  it('creates one inbox entry when the machine stays offline for 10 minutes after an update', async () => {
    vi.useFakeTimers();
    const { svc, create } = setup();
    svc.hub.attach('m1', link);
    vi.spyOn(svc.hub, 'call').mockResolvedValue({ result: 'installing', version: '1.2.3' });
    await svc.updateApp('m1');
    svc.hub.detach('m1', link);
    svc.onDisconnected('m1');
    await vi.advanceTimersByTimeAsync(OFFLINE_ALERT_MS);
    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith('offline', 'sciesla-rechner ist nach dem Update seit 10 Minuten offline', null, 'failed');
  });

  it('stays quiet when the machine is back in time', async () => {
    vi.useFakeTimers();
    const { svc, create } = setup();
    svc.hub.attach('m1', link);
    vi.spyOn(svc.hub, 'call').mockResolvedValue({ result: 'installing' });
    await svc.updateApp('m1');
    svc.hub.detach('m1', link);
    svc.onDisconnected('m1');
    await vi.advanceTimersByTimeAsync(OFFLINE_ALERT_MS - 1000);
    svc.hub.attach('m1', link);
    svc.onConnected('m1');
    await vi.advanceTimersByTimeAsync(OFFLINE_ALERT_MS);
    expect(create).not.toHaveBeenCalled();
  });

  it('ignores disconnects that are not part of an update', async () => {
    vi.useFakeTimers();
    const { svc, create } = setup();
    svc.onDisconnected('m1');
    await vi.advanceTimersByTimeAsync(OFFLINE_ALERT_MS * 2);
    expect(create).not.toHaveBeenCalled();
  });

  it('watches machines that were seen shortly before a server restart', async () => {
    vi.useFakeTimers();
    const { svc, create } = setup();
    await svc.watchAfterRestart();
    await vi.advanceTimersByTimeAsync(OFFLINE_ALERT_MS);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('skips revoked, long-gone and online machines after a restart', async () => {
    vi.useFakeTimers();
    for (const row of [{ revokedAt: new Date() }, { lastSeenAt: new Date(Date.now() - 3 * 3600_000) }, { lastSeenAt: null }]) {
      const { svc, create } = setup(row);
      await svc.watchAfterRestart();
      await vi.advanceTimersByTimeAsync(OFFLINE_ALERT_MS);
      expect(create).not.toHaveBeenCalled();
    }
    const on = setup();
    on.svc.hub.attach('m1', link);
    await on.svc.watchAfterRestart();
    await vi.advanceTimersByTimeAsync(OFFLINE_ALERT_MS);
    expect(on.create).not.toHaveBeenCalled();
  });

  it('does not report a machine that was deleted meanwhile', async () => {
    const create = vi.fn(async () => ({}));
    const db = { select: () => ({ from: () => ({ where: async () => [] }) }) };
    const svc = new MachinesService(db as never, { emit: vi.fn() } as never, { onChange: vi.fn() } as never, { create } as never);
    await svc.reportOffline('gone');
    expect(create).not.toHaveBeenCalled();
  });

  it('arms the watch on application bootstrap and survives a failing lookup', async () => {
    const { svc } = setup();
    const spy = vi.spyOn(svc, 'watchAfterRestart').mockRejectedValueOnce(new Error('db'));
    svc.onApplicationBootstrap();
    await Promise.resolve();
    expect(spy).toHaveBeenCalled();
  });

  it('works without a notification service and starts no watch for other update results', async () => {
    vi.useFakeTimers();
    const row = { id: 'm1', name: 'PC', revokedAt: null };
    const db = { select: () => ({ from: () => ({ where: async () => [row] }) }) };
    const svc = new MachinesService(db as never, { emit: vi.fn() } as never, { onChange: vi.fn() } as never);
    await expect(svc.reportOffline('m1')).resolves.toBeUndefined();
    svc.hub.attach('m1', link);
    vi.spyOn(svc.hub, 'call').mockResolvedValue({ result: 'current' });
    await svc.updateApp('m1');
    svc.onDisconnected('m1');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not report a machine that is online when the check runs', async () => {
    const { svc, create } = setup();
    svc.hub.attach('m1', link);
    await svc.reportOffline('m1');
    expect(create).not.toHaveBeenCalled();
  });

  it('survives a failing inbox write', async () => {
    const { svc, create } = setup();
    create.mockRejectedValueOnce(new Error('db'));
    await expect(svc.reportOffline('m1')).resolves.toBeUndefined();
  });

  it('does not report a machine revoked meanwhile', async () => {
    const { svc, create } = setup({ revokedAt: new Date() });
    await svc.reportOffline('m1');
    expect(create).not.toHaveBeenCalled();
  });
});
