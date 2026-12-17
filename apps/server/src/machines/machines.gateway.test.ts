import { EventEmitter } from 'node:events';
import type { IncomingMessage } from 'node:http';
import { describe, expect, it, vi } from 'vitest';
import type { WebSocket } from 'ws';
import { MachineHub } from './machine-hub';
import { MachinesGateway } from './machines.gateway';
import { MachinesService } from './machines.service';

class FakeClient extends EventEmitter {
  readonly OPEN = 1;
  readyState = 1;
  sent: string[] = [];
  send(d: string) {
    this.sent.push(d);
  }
  close() {
    this.readyState = 3;
  }
}

function setup() {
  let release!: (row: { id: string; name: string } | null) => void;
  const service = {
    hub: new MachineHub(),
    authenticate: vi.fn(() => new Promise((r) => (release = r))),
    touch: vi.fn(async () => null),
    touchThrottled: vi.fn(async () => undefined),
    pushToken: vi.fn(async () => undefined),
    onConnected: vi.fn(),
    onDisconnected: vi.fn(),
  };
  const gateway = new MachinesGateway(service as unknown as MachinesService);
  const client = new FakeClient();
  const req = { headers: { authorization: 'Bearer hm_mt_x' } } as IncomingMessage;
  const done = gateway.handleConnection(client as unknown as WebSocket, req);
  return { service, client, done, release: (row: { id: string; name: string } | null) => release(row) };
}

describe('MachinesGateway (timing)', () => {
  it('queues messages that arrive before the token lookup finished', async () => {
    const { service, client, done, release } = setup();
    client.emit('message', JSON.stringify({ id: 'h', type: 'hello', payload: { appVersion: '1.0.0' } }));
    client.emit('message', JSON.stringify({ id: 'p', type: 'ping', payload: { sentAt: 1 } }));
    client.emit('message', 'garbage');
    release({ id: 'm1', name: 'PC' });
    await done;
    expect(service.touch).toHaveBeenCalledWith('m1', '1.0.0');
    expect(JSON.parse(client.sent[0]!).type).toBe('pong');
    expect(service.hub.isOnline('m1')).toBe(true);
    expect(service.pushToken).toHaveBeenCalledWith('m1');
    expect(service.touchThrottled).toHaveBeenCalledTimes(1);
    expect(service.touchThrottled).toHaveBeenCalledWith('m1');
  });

  it('touches throttled on responses and not on hello', async () => {
    const { service, client, done, release } = setup();
    release({ id: 'm1', name: 'PC' });
    await done;
    client.emit('message', JSON.stringify({ id: 'h', type: 'hello', payload: { appVersion: '1.0.0' } }));
    expect(service.touchThrottled).not.toHaveBeenCalled();
    client.emit('message', JSON.stringify({ id: 'p', type: 'ping', payload: { sentAt: 1 } }));
    expect(service.touchThrottled).toHaveBeenCalledWith('m1');
  });

  it('does not attach a socket that closed during the lookup', async () => {
    const { service, client, done, release } = setup();
    client.readyState = 3;
    release({ id: 'm1', name: 'PC' });
    await done;
    expect(service.hub.isOnline('m1')).toBe(false);
    expect(service.touch).not.toHaveBeenCalled();
    expect(service.pushToken).not.toHaveBeenCalled();
  });

  it('answers machine requests and drops the answer if the socket closed meanwhile', async () => {
    const { service, client, done, release } = setup();
    let finish!: (v: unknown) => void;
    (service as unknown as { handleRequest: unknown }).handleRequest = vi.fn((_m: string, method: string) =>
      method === 'slow'
        ? new Promise((r) => (finish = r))
        : method === 'bad'
          ? Promise.reject('nein')
          : method === 'boom'
            ? Promise.reject(new Error('kaputt'))
            : Promise.resolve(42),
    );
    release({ id: 'm1', name: 'PC' });
    await done;
    client.emit('message', JSON.stringify({ id: 'a', type: 'request', payload: { method: 'ok' } }));
    client.emit('message', JSON.stringify({ id: 'b', type: 'request', payload: { method: 'bad' } }));
    client.emit('message', JSON.stringify({ id: 'e', type: 'request', payload: { method: 'boom' } }));
    await new Promise((r) => setTimeout(r, 0));
    const replies = client.sent.map((d) => JSON.parse(d)).filter((m) => m.type === 'response');
    expect(replies.map((r) => r.payload)).toEqual([
      { ok: true, result: 42 },
      { ok: false, error: { code: 'request_failed', message: 'nein' } },
      { ok: false, error: { code: 'request_failed', message: 'kaputt' } },
    ]);
    client.emit('message', JSON.stringify({ id: 'c', type: 'request', payload: { method: 'slow' } }));
    client.readyState = 3;
    finish(1);
    await new Promise((r) => setTimeout(r, 0));
    expect(client.sent.map((d) => JSON.parse(d)).filter((m) => m.id === 'c')).toHaveLength(0);
  });

  it('refuses machine requests until a handler is registered', async () => {
    const svc = new MachinesService({} as never, {} as never, { onChange: () => undefined } as never);
    await expect(svc.handleRequest('m', 'x', {})).rejects.toThrow('Server nimmt noch keine Anfragen an');
    svc.onRequest(async () => 'ok');
    await expect(svc.handleRequest('m', 'x', {})).resolves.toBe('ok');
  });
});
