import { describe, expect, it, vi } from 'vitest';
import { pollForNewVersion } from './server-update';

function deps(health: () => Promise<{ version: string }>, timeoutMs = 1000) {
  let t = 0;
  return { health, sleep: async (ms: number) => void (t += ms), now: () => t, intervalMs: 100, timeoutMs };
}

describe('pollForNewVersion', () => {
  it('ignores the old version and unreachable answers until a new one shows up', async () => {
    const health = vi
      .fn()
      .mockResolvedValueOnce({ version: '1.0.0' })
      .mockRejectedValueOnce(new Error('502'))
      .mockResolvedValueOnce({ version: '1.1.0' });
    await expect(pollForNewVersion('1.0.0', deps(health))).resolves.toBe('1.1.0');
    expect(health).toHaveBeenCalledTimes(3);
  });

  it('gives up after the timeout', async () => {
    await expect(pollForNewVersion('1.0.0', deps(async () => ({ version: '1.0.0' })))).resolves.toBeNull();
  });

  it('stops when aborted', async () => {
    const ctl = new AbortController();
    ctl.abort();
    await expect(pollForNewVersion('1', { ...deps(async () => ({ version: '2' })), signal: ctl.signal })).resolves.toBeNull();
  });
});
