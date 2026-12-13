import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MachinesService, TOUCH_INTERVAL_MS } from './machines.service';

function makeService() {
  const returning = vi.fn().mockResolvedValue([]);
  const update = vi.fn(() => ({ set: () => ({ where: () => ({ returning }) }) }));
  const svc = new MachinesService({ update } as never, { emit: vi.fn() } as never, { onChange: vi.fn() } as never);
  return { svc, update };
}

describe('MachinesService.touchThrottled (HIVE-83)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T10:00:00Z'));
  });
  afterEach(() => vi.useRealTimers());

  it('writes at most once per interval and again afterwards', async () => {
    const { svc, update } = makeService();
    await svc.touchThrottled('m1');
    await svc.touchThrottled('m1');
    vi.advanceTimersByTime(TOUCH_INTERVAL_MS - 1);
    await svc.touchThrottled('m1');
    expect(update).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    await svc.touchThrottled('m1');
    expect(update).toHaveBeenCalledTimes(2);
  });

  it('throttles per machine and after an explicit touch', async () => {
    const { svc, update } = makeService();
    await svc.touch('m1');
    await svc.touchThrottled('m1');
    expect(update).toHaveBeenCalledTimes(1);
    await svc.touchThrottled('m2');
    expect(update).toHaveBeenCalledTimes(2);
  });
});
