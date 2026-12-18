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

  it('reads the tickets of a version', async () => {
    const s = { ticketsOf: vi.fn().mockResolvedValueOnce({ tag: 'v1' }).mockResolvedValueOnce(null) };
    const ctl = new ReleasesController(s as unknown as ReleasesService);
    expect(await ctl.tickets('v1')).toEqual({ tag: 'v1' });
    expect(s.ticketsOf).toHaveBeenCalledWith('HIVE', 'v1');
    await expect(ctl.tickets('v2', 'ABC')).rejects.toThrow('Version v2');
    await expect(ctl.tickets()).rejects.toThrow('tag');
  });

  it('starts a dev release only with confirmation in the body', async () => {
    expect(await c.create({ confirm: true })).toEqual({ started: true });
    expect(svc.createDev).toHaveBeenCalledWith('HIVE', true);
    expect(() => c.create({})).toThrow();
  });
});
