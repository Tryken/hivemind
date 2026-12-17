import { describe, expect, it, vi } from 'vitest';
import { ConnectionMonitor, lastConnectedText, offlineReason } from './connection';

describe('offlineReason', () => {
  it('derives the four reasons', () => {
    expect(offlineReason({ state: 'offline', networkOnline: false, updating: false })).toBe('no-network');
    expect(offlineReason({ state: 'offline', networkOnline: true, updating: false })).toBe('server-unreachable');
    expect(offlineReason({ state: 'unauthorized', networkOnline: true, updating: false })).toBe('token-invalid');
    expect(offlineReason({ state: 'offline', networkOnline: true, updating: true })).toBe('updating');
  });
  it('is null when not offline', () => {
    for (const state of ['online', 'connecting', 'unconfigured'] as const)
      expect(offlineReason({ state, networkOnline: false, updating: true })).toBeNull();
  });
});

function make(over: Partial<ConstructorParameters<typeof ConnectionMonitor>[0]> = {}) {
  const save = vi.fn();
  const reconnect = vi.fn();
  const m = new ConnectionMonitor({
    load: () => null,
    save,
    networkOnline: () => true,
    updating: () => false,
    reconnect,
    now: () => new Date('2026-01-02T03:04:05.000Z'),
    ...over,
  });
  return { m, save, reconnect };
}

describe('ConnectionMonitor', () => {
  it('reconnect calls the connection logic', () => {
    const { m, reconnect } = make();
    m.reconnect();
    expect(reconnect).toHaveBeenCalledOnce();
  });

  it('stores and shows the last connected time', () => {
    const { m, save } = make();
    expect(m.snapshot().lastConnectedText).toBe('Noch nie verbunden');
    m.setState('online');
    m.setState('offline');
    expect(save).toHaveBeenCalledWith('2026-01-02T03:04:05.000Z');
    const s = m.snapshot();
    expect(s.lastConnected).toBe('2026-01-02T03:04:05.000Z');
    expect(s.lastConnectedText).toContain('Zuletzt verbunden');
    expect(s.reasonText).toBe('Server nicht erreichbar');
  });

  it('loads a stored time', () => {
    const { m } = make({ load: () => '2025-05-05T10:00:00.000Z' });
    expect(m.snapshot().lastConnected).toBe('2025-05-05T10:00:00.000Z');
  });

  it('does not stamp while connecting', () => {
    const { m, save } = make();
    m.setState('connecting');
    expect(save).not.toHaveBeenCalled();
    expect(m.snapshot().reason).toBeNull();
  });

  it('handles invalid stored values', () => {
    expect(lastConnectedText('nope')).toBe('Noch nie verbunden');
  });
});
