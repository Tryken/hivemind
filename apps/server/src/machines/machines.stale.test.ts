import { describe, expect, it, vi } from 'vitest';
import { MachinesService, staleThresholdMs } from './machines.service';

const NOW = Date.UTC(2026, 11, 18, 10, 0, 0);

function setup(lastSeenMinAgo: number | null, extra: Record<string, unknown> = {}) {
  const row = {
    id: 'm1',
    name: 'sciesla-rechner',
    revokedAt: null,
    lastSeenAt: lastSeenMinAgo === null ? null : new Date(NOW - lastSeenMinAgo * 60_000),
    createdAt: new Date(),
    ...extra,
  };
  const db = { select: () => ({ from: async () => [row] }) };
  const create = vi.fn(async () => ({}));
  const svc = new MachinesService(db as never, { emit: vi.fn() } as never, { onChange: vi.fn() } as never, { create } as never);
  return { svc, create };
}

describe('Rechner ohne Heartbeat (HIVE-232)', () => {
  it('uses 15 minutes by default and the env value when set', () => {
    expect(staleThresholdMs(undefined)).toBe(15 * 60_000);
    expect(staleThresholdMs('30')).toBe(30 * 60_000);
    expect(staleThresholdMs('abc')).toBe(15 * 60_000);
  });

  it('reports a machine whose lastSeen is older than 15 minutes, once', async () => {
    const { svc, create } = setup(20);
    expect(await svc.checkStale(NOW)).toBe(1);
    expect(await svc.checkStale(NOW + 60_000)).toBe(0);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('stays quiet for a fresh heartbeat, an online, revoked or long-gone machine', async () => {
    expect(await setup(5).svc.checkStale(NOW)).toBe(0);
    expect(await setup(20, { revokedAt: new Date() }).svc.checkStale(NOW)).toBe(0);
    expect(await setup(60 * 24).svc.checkStale(NOW)).toBe(0);
    expect(await setup(null).svc.checkStale(NOW)).toBe(0);
    const on = setup(20);
    on.svc.hub.attach('m1', { send: vi.fn(), close: vi.fn() });
    expect(await on.svc.checkStale(NOW)).toBe(0);
  });
});
