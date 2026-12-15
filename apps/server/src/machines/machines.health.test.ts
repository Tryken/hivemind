import { describe, expect, it, vi } from 'vitest';
import type { MachineHealth } from '@ab/shared';
import { MachinesService } from './machines.service';

const GB = 1024 ** 3;
const health = (free: number): MachineHealth => ({
  measuredAt: '2026-12-15T10:00:00Z',
  worktrees: { count: 1, bytes: 1 },
  caches: { generations: 1, bytes: 1, newestComplete: true },
  trash: { folders: 0, bytes: 0 },
  disk: { drive: 'C:', freeBytes: free, totalBytes: 100 * GB },
  lastCleanup: null,
  checks: [],
});

function setup(before: MachineHealth | null) {
  const row = { id: 'm1', name: 'Werkstatt-PC', health: before, createdAt: new Date() };
  const set = vi.fn(() => ({ where: () => ({ returning: async () => [{ ...row }] }) }));
  const db = {
    select: () => ({ from: () => ({ where: async () => [row] }) }),
    update: () => ({ set }),
  };
  const create = vi.fn(async () => ({}));
  const svc = new MachinesService(
    db as never,
    { emit: vi.fn() } as never,
    { onChange: vi.fn() } as never,
    { create } as never,
  );
  return { svc, create };
}

describe('MachinesService.storeHealth (HIVE-129)', () => {
  it('adds one inbox entry when free space drops below 10 GB', async () => {
    const { svc, create } = setup(health(50 * GB));
    await svc.storeHealth('m1', health(6.4 * GB));
    expect(create).toHaveBeenCalledWith('failed', 'Werkstatt-PC: nur noch 6,4 GB frei', null);
  });

  it('stays quiet while space was already low or is fine', async () => {
    const low = setup(health(5 * GB));
    await low.svc.storeHealth('m1', health(4 * GB));
    const fine = setup(null);
    await fine.svc.storeHealth('m1', health(80 * GB));
    expect(low.create).not.toHaveBeenCalled();
    expect(fine.create).not.toHaveBeenCalled();
  });

  it('accepts the report over the tunnel handler', async () => {
    const { svc } = setup(null);
    await expect(svc.handleRequest('m1', 'machine.health.report', health(80 * GB))).resolves.toEqual({ ok: true });
  });
});
