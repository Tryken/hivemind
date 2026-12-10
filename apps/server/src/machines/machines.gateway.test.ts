import { EventEmitter } from 'node:events';
import type { IncomingMessage } from 'node:http';
import { describe, expect, it, vi } from 'vitest';
import type { WebSocket } from 'ws';
import { MachineHub } from './machine-hub';
import { MachinesGateway } from './machines.gateway';
import type { MachinesService } from './machines.service';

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
  });

  it('does not attach a socket that closed during the lookup', async () => {
    const { service, client, done, release } = setup();
    client.readyState = 3;
    release({ id: 'm1', name: 'PC' });
    await done;
    expect(service.hub.isOnline('m1')).toBe(false);
    expect(service.touch).not.toHaveBeenCalled();
  });
});
