import { afterEach, describe, expect, it, vi } from 'vitest';
import { restartForUpdate } from './update';

afterEach(() => vi.useRealTimers());

const deps = (reapAll: () => Promise<unknown>) => ({
  writeMarker: vi.fn(),
  stopTunnel: vi.fn(),
  reapAll,
  quitAndInstall: vi.fn(),
  note: vi.fn(),
  timeoutMs: 1000,
});

describe('restartForUpdate (HIVE-190)', () => {
  it('writes the marker, stops the tunnel and then installs and relaunches', async () => {
    const d = deps(() => Promise.resolve());
    await restartForUpdate(d);
    expect(d.writeMarker).toHaveBeenCalled();
    expect(d.stopTunnel).toHaveBeenCalled();
    expect(d.quitAndInstall).toHaveBeenCalledTimes(1);
  });

  it('still installs when cleaning up fails', async () => {
    const d = deps(() => Promise.reject(new Error('kaputt')));
    await restartForUpdate(d);
    expect(d.quitAndInstall).toHaveBeenCalledTimes(1);
  });

  it('still installs when cleaning up hangs', async () => {
    vi.useFakeTimers();
    const d = deps(() => new Promise(() => undefined));
    const p = restartForUpdate(d);
    await vi.advanceTimersByTimeAsync(1000);
    await p;
    expect(d.quitAndInstall).toHaveBeenCalledTimes(1);
    expect(d.note).toHaveBeenCalledWith(expect.stringContaining('dauert zu lange'));
  });
});
