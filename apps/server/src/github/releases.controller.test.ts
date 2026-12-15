import { describe, expect, it, vi } from 'vitest';
import { ReleasesController } from './releases.controller';
import type { ReleasesService } from './releases.service';

describe('ReleasesController', () => {
  const svc = { overview: vi.fn().mockResolvedValue('o'), createDev: vi.fn().mockResolvedValue({ started: true }) };
  const c = new ReleasesController(svc as unknown as ReleasesService);

  it('reads the overview, defaulting to HIVE', async () => {
    expect(await c.overview()).toBe('o');
    expect(svc.overview).toHaveBeenCalledWith('HIVE');
    await c.overview('ABC');
    expect(svc.overview).toHaveBeenCalledWith('ABC');
  });

  it('starts a dev release only with confirmation in the body', async () => {
    expect(await c.create({ confirm: true })).toEqual({ started: true });
    expect(svc.createDev).toHaveBeenCalledWith('HIVE', true);
    expect(() => c.create({})).toThrow();
  });
});
