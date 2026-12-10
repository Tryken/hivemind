import { afterEach, describe, expect, it, vi } from 'vitest';
import { TUNNEL_CLOSE } from '@ab/shared';
import { MachineHub, MachineRpcError, type MachineLink } from './machine-hub';

const link = () => {
  const sent: { id: string; payload: { method: string } }[] = [];
  const l: MachineLink & { sent: typeof sent; closed?: number } = {
    sent,
    send: (d) => sent.push(JSON.parse(d)),
    close: (code) => {
      l.closed = code;
    },
  };
  return l;
};

afterEach(() => vi.useRealTimers());

describe('MachineHub', () => {
  it('rejects calls to offline machines', async () => {
    await expect(new MachineHub().call('m1', 'ping')).rejects.toMatchObject({ code: 'machine_offline' });
  });

  it('correlates responses by id and machine', async () => {
    const hub = new MachineHub();
    const a = link();
    hub.attach('m1', a);
    expect(hub.isOnline('m1')).toBe(true);
    const p = hub.call('m1', 'ping', { x: 1 });
    const id = a.sent[0]!.id;
    expect(a.sent[0]!.payload.method).toBe('ping');
    hub.handleResponse('m2', id, { ok: true, result: 'wrong machine' }); // ignored
    hub.handleResponse('m1', 'unknown', { ok: true }); // ignored
    hub.handleResponse('m1', id, { ok: true, result: 'pong' });
    await expect(p).resolves.toBe('pong');
  });

  it('turns remote errors into MachineRpcError', async () => {
    const hub = new MachineHub();
    const a = link();
    hub.attach('m1', a);
    const p = hub.call('m1', 'x');
    hub.handleResponse('m1', a.sent[0]!.id, { ok: false, error: { code: 'boom', message: 'kaputt' } });
    await expect(p).rejects.toEqual(new MachineRpcError('remote_error', 'kaputt'));
  });

  it('times out', async () => {
    vi.useFakeTimers();
    const hub = new MachineHub(50);
    hub.attach('m1', link());
    const p = hub.call('m1', 'ping');
    vi.advanceTimersByTime(60);
    await expect(p).rejects.toMatchObject({ code: 'timeout' });
  });

  it('replaces an older link and fails its pending calls', async () => {
    const hub = new MachineHub();
    const a = link();
    const b = link();
    hub.attach('m1', a);
    hub.attach('m1', a); // same link again is a no-op
    expect(a.closed).toBeUndefined();
    const p = hub.call('m1', 'ping');
    hub.attach('m1', b);
    expect(a.closed).toBe(TUNNEL_CLOSE.replaced);
    await expect(p).rejects.toMatchObject({ code: 'machine_offline' });
    expect(hub.detach('m1', a)).toBe(false); // stale close does not take b offline
    expect(hub.isOnline('m1')).toBe(true);
    expect(hub.detach('m1', b)).toBe(true);
    expect(hub.isOnline('m1')).toBe(false);
  });

  it('kicks revoked machines', async () => {
    const hub = new MachineHub();
    const a = link();
    const other = link();
    hub.attach('m1', a);
    hub.attach('m2', other);
    const keep = hub.call('m2', 'ping');
    const p = hub.call('m1', 'ping');
    hub.kick('m1');
    hub.kick('nobody');
    expect(a.closed).toBe(TUNNEL_CLOSE.revoked);
    await expect(p).rejects.toMatchObject({ code: 'machine_offline' });
    hub.handleResponse('m2', other.sent[0]!.id, { ok: true });
    await expect(keep).resolves.toBeUndefined();
  });
});
