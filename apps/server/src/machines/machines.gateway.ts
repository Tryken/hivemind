import { Logger } from '@nestjs/common';
import { type OnGatewayConnection, WebSocketGateway } from '@nestjs/websockets';
import type { IncomingMessage } from 'node:http';
import type { WebSocket } from 'ws';
import { parseWsMessage, serializeWsMessage, TUNNEL_CLOSE, type WsMessage } from '@ab/shared';
import { MachinesService } from './machines.service';

export function bearer(header: string | undefined): string | undefined {
  const m = /^Bearer\s+(\S+)$/i.exec(header ?? '');
  return m?.[1];
}

/** F-31 machine tunnel. The local app connects outbound; auth = machine token as Bearer header. */
@WebSocketGateway({ path: '/api/machines/ws' })
export class MachinesGateway implements OnGatewayConnection {
  private readonly log = new Logger('MachinesGateway');

  constructor(private readonly machines: MachinesService) {}

  /** machine → server request (board tools, run results); errors go back as a failed response */
  private async answer(
    client: WebSocket,
    machineId: string,
    id: string,
    payload: { method: string; params?: unknown },
  ): Promise<void> {
    let reply: Extract<WsMessage, { type: 'response' }>['payload'];
    try {
      reply = { ok: true, result: await this.machines.handleRequest(machineId, payload.method, payload.params) };
    } catch (e) {
      reply = { ok: false, error: { code: 'request_failed', message: e instanceof Error ? e.message : String(e) } };
    }
    if (client.readyState === client.OPEN) client.send(serializeWsMessage({ id, type: 'response', payload: reply }));
  }

  async handleConnection(client: WebSocket, req: IncomingMessage): Promise<void> {
    // The app says hello right after open, before the token lookup below finishes: queue until then.
    const early: WsMessage[] = [];
    let handle: (msg: WsMessage) => void = (msg) => void early.push(msg);
    client.on('message', (raw) => {
      const parsed = parseWsMessage(String(raw));
      if (parsed.ok) handle(parsed.message);
    });

    const machine = await this.machines.authenticate(bearer(req.headers.authorization));
    if (!machine) return client.close(TUNNEL_CLOSE.unauthorized, 'unauthorized');
    if (client.readyState !== client.OPEN) return; // app hung up during the lookup
    const hub = this.machines.hub;
    hub.attach(machine.id, client);
    this.machines.onConnected(machine.id);
    this.log.log(`machine online: ${machine.name}`);
    await this.machines.touch(machine.id); // connect always writes
    void this.machines.pushToken(machine.id); // HIVE-36: only if enabled for this machine

    handle = (msg) => {
      if (msg.type !== 'hello') void this.machines.touchThrottled(machine.id);
      if (msg.type === 'ping') client.send(serializeWsMessage({ id: msg.id, type: 'pong', payload: msg.payload }));
      else if (msg.type === 'response') hub.handleResponse(machine.id, msg.id, msg.payload);
      else if (msg.type === 'hello') void this.machines.touch(machine.id, msg.payload.appVersion);
      else if (msg.type === 'request') void this.answer(client, machine.id, msg.id, msg.payload);
    };
    for (const msg of early.splice(0)) handle(msg);
    client.on('close', () => {
      if (hub.detach(machine.id, client)) {
        this.machines.onDisconnected(machine.id);
        void this.machines.touch(machine.id);
      }
    });
  }
}
