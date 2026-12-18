import { describe, expect, it, vi } from 'vitest';
import { TUNNEL_CLOSE } from '@ab/shared';
import { backoffMs, TunnelClient, UNAUTHORIZED_RETRY_MS, type TunnelSocket } from './tunnel';
import type { ConnectionState } from './status';

class FakeSocket {
  sent: { id: string; type: string; payload: Record<string, unknown> }[] = [];
  closed = false;
  private cbs: Record<string, ((a?: unknown) => void)[]> = {};
  on(ev: string, cb: (a: never) => void) {
    (this.cbs[ev] ??= []).push(cb as (a?: unknown) => void);
  }
  emit(ev: string, arg?: unknown) {
    for (const cb of this.cbs[ev] ?? []) cb(arg);
  }
  send(d: string) {
    this.sent.push(JSON.parse(d));
  }
  close() {
    this.closed = true;
  }
}

function setup(handlers = {}) {
  vi.useFakeTimers();
  const sockets: FakeSocket[] = [];
  const headers: Record<string, string>[] = [];
  const states: ConnectionState[] = [];
  const client = new TunnelClient({
    url: 'wss://x/api/machines/ws',
    token: 'hm_mt_tok',
    appVersion: '0.4.0',
    keepAliveMs: 1000,
    connect: (_url, h) => {
      headers.push(h);
      const s = new FakeSocket();
      sockets.push(s);
      return s as unknown as TunnelSocket;
    },
    handlers,
    onState: (s) => states.push(s),
  });
  return { client, sockets, headers, states };
}
const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

describe('TunnelClient', () => {
  it('backs off exponentially up to 30 s', () => {
    expect([0, 1, 2, 5, 10].map(backoffMs)).toEqual([1000, 2000, 4000, 30_000, 30_000]);
  });

  it('connects with the bearer token, says hello and keeps alive', () => {
    const { client, sockets, headers, states } = setup();
    client.start();
    expect(headers[0]).toEqual({ authorization: 'Bearer hm_mt_tok' });
    sockets[0]!.emit('open');
    expect(states).toEqual(['connecting', 'online']);
    expect(sockets[0]!.sent[0]).toMatchObject({ type: 'hello', payload: { appVersion: '0.4.0' } });
    vi.advanceTimersByTime(1000);
    expect(sockets[0]!.sent[1]!.type).toBe('ping');
    client.stop();
    vi.advanceTimersByTime(5000);
    expect(sockets[0]!.sent).toHaveLength(2);
    expect(sockets[0]!.closed).toBe(true);
    vi.useRealTimers();
  });

  it('answers requests, unknown methods and handler errors', async () => {
    const { client, sockets } = setup({
      ping: () => ({ pong: true }),
      boom: () => {
        throw new Error('kaputt');
      },
      raw: () => {
        throw 'text';
      },
    });
    client.start();
    const s = sockets[0]!;
    s.emit('open');
    s.emit('message', 'garbage');
    s.emit('message', JSON.stringify({ id: 'x', type: 'pong', payload: { sentAt: 1 } }));
    for (const [id, method] of [
      ['1', 'ping'],
      ['2', 'nope'],
      ['3', 'boom'],
      ['4', 'raw'],
    ])
      s.emit('message', JSON.stringify({ id, type: 'request', payload: { method } }));
    await flush();
    const responses = s.sent.filter((m) => m.type === 'response').sort((a, b) => a.id.localeCompare(b.id));
    expect(responses.map((r) => [r.id, r.payload])).toEqual([
      ['1', { ok: true, result: { pong: true } }],
      ['2', { ok: false, error: { code: 'unknown_method', message: 'Unbekannte Methode nope' } }],
      ['3', { ok: false, error: { code: 'handler_error', message: 'kaputt' } }],
      ['4', { ok: false, error: { code: 'handler_error', message: 'text' } }],
    ]);
    client.stop();
    vi.useRealTimers();
  });

  it('drops a reply when the socket was replaced meanwhile', async () => {
    let release!: () => void;
    const { client, sockets } = setup({ slow: () => new Promise<void>((r) => (release = r)) });
    client.start();
    const s = sockets[0]!;
    s.emit('open');
    s.emit('message', JSON.stringify({ id: '1', type: 'request', payload: { method: 'slow' } }));
    client.stop();
    release();
    await flush();
    expect(s.sent.filter((m) => m.type === 'response')).toHaveLength(0);
    vi.useRealTimers();
  });

  it('reconnects with backoff and resets after success', () => {
    const { client, sockets, states } = setup();
    client.start();
    sockets[0]!.emit('error', new Error('refused'));
    sockets[0]!.emit('close', 1006);
    expect(states.at(-1)).toBe('offline');
    vi.advanceTimersByTime(0); // first retry right away
    expect(sockets).toHaveLength(2);
    sockets[1]!.emit('close', 1006);
    vi.advanceTimersByTime(999);
    expect(sockets).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(sockets).toHaveLength(3);
    sockets[2]!.emit('close', 1006);
    vi.advanceTimersByTime(2000);
    expect(sockets).toHaveLength(4);
    sockets[3]!.emit('open');
    sockets[3]!.emit('close', 1006);
    vi.advanceTimersByTime(0); // attempt counter was reset
    expect(sockets).toHaveLength(5);
    client.stop();
    vi.useRealTimers();
  });

  it('HIVE-223: retries at fixed 30 s intervals during a long outage and never gives up', () => {
    const { client, sockets } = setup();
    client.start();
    let n = 1;
    const delays: number[] = [];
    for (let i = 0; i < 9; i++) {
      sockets[n - 1]!.emit('close', 1006);
      let waited = 0;
      vi.advanceTimersByTime(0);
      while (sockets.length === n && waited < 60_000) {
        vi.advanceTimersByTime(500);
        waited += 500;
      }
      delays.push(waited);
      n++;
    }
    expect(delays).toEqual([0, 1000, 2000, 4000, 8000, 16_000, 30_000, 30_000, 30_000]);
    client.stop();
    vi.useRealTimers();
  });

  it('ignores events from stale sockets and does not reconnect after stop', () => {
    const { client, sockets, states } = setup();
    client.start();
    const s = sockets[0]!;
    s.emit('close', 1006); // offline, retry scheduled
    client.stop(); // clears retry
    vi.advanceTimersByTime(60_000);
    expect(sockets).toHaveLength(1);
    s.emit('open');
    s.emit('close', 1000);
    expect(states).toEqual(['connecting', 'offline']);

    client.start();
    const s2 = sockets[1]!;
    client.stop();
    s2.emit('close', 1000); // stale: socket already cleared
    expect(states.at(-1)).toBe('connecting');
    vi.useRealTimers();
  });

  it('does not retry on a closed stopped client', () => {
    const { client, sockets, states } = setup();
    client.start();
    // stop flag set but socket still current (closed by server before our close arrives)
    (client as unknown as { stopped: boolean }).stopped = true;
    sockets[0]!.emit('close', 1000);
    expect(states).toEqual(['connecting']);
    vi.advanceTimersByTime(60_000);
    expect(sockets).toHaveLength(1);
    vi.useRealTimers();
  });

  it('keeps retrying calmly while the token is rejected or revoked', () => {
    for (const code of [TUNNEL_CLOSE.unauthorized, TUNNEL_CLOSE.revoked]) {
      const { client, sockets, states } = setup();
      client.start();
      sockets[0]!.emit('close', code);
      expect(states.at(-1)).toBe('unauthorized');
      vi.advanceTimersByTime(UNAUTHORIZED_RETRY_MS - 1);
      expect(sockets).toHaveLength(1);
      vi.advanceTimersByTime(1);
      expect(sockets).toHaveLength(2);
      sockets[1]!.emit('open');
      expect(states.at(-1)).toBe('online');
      client.stop();
      vi.useRealTimers();
    }
  });

  it('does not reconnect if stopped while a retry was pending', () => {
    const { client, sockets } = setup();
    client.start();
    sockets[0]!.emit('close', 1006);
    (client as unknown as { stopped: boolean }).stopped = true;
    vi.advanceTimersByTime(1000);
    expect(sockets).toHaveLength(1);
    vi.useRealTimers();
  });

  it('pings every 25 s by default', () => {
    vi.useFakeTimers();
    const s = new FakeSocket();
    const client = new TunnelClient({
      url: 'u',
      token: 't',
      appVersion: '1',
      connect: () => s as unknown as TunnelSocket,
      handlers: {},
      onState: () => undefined,
    });
    client.start();
    s.emit('open');
    vi.advanceTimersByTime(24_999);
    expect(s.sent).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(s.sent).toHaveLength(2);
    client.stop();
    vi.useRealTimers();
  });

  it('sends requests to the server and settles them by response, timeout or disconnect', async () => {
    const { client, sockets } = setup();
    await expect(client.request('board.comment', {})).rejects.toThrow('Keine Verbindung zum Server');
    client.start();
    const s = sockets[0]!;
    s.emit('open');
    const ok = client.request('board.comment', { body: 'x' });
    const bad = client.request('board.comment', {});
    const [a, b] = s.sent.filter((m) => m.type === 'request');
    expect(a).toMatchObject({ payload: { method: 'board.comment', params: { body: 'x' } } });
    s.emit('message', JSON.stringify({ id: a!.id, type: 'response', payload: { ok: true, result: 1 } }));
    s.emit(
      'message',
      JSON.stringify({ id: b!.id, type: 'response', payload: { ok: false, error: { code: 'x', message: 'nein' } } }),
    );
    s.emit('message', JSON.stringify({ id: 'unknown', type: 'response', payload: { ok: true } }));
    await expect(ok).resolves.toBe(1);
    await expect(bad).rejects.toThrow('nein');

    const slow = client.request('x', {}, 500);
    vi.advanceTimersByTime(500);
    await expect(slow).rejects.toThrow('Keine Antwort vom Server auf x');

    const cut = client.request('x', {});
    s.emit('close', 1006);
    await expect(cut).rejects.toThrow('Verbindung zum Server getrennt');
    vi.advanceTimersByTime(1000);
    sockets[1]!.emit('open');
    const stopped = client.request('x', {});
    client.stop();
    await expect(stopped).rejects.toThrow('getrennt');
    vi.useRealTimers();
  });
});
