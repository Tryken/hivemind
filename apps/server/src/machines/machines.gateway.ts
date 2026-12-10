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
    this.log.log(`machine online: ${machine.name}`);
    await this.machines.touch(machine.id);

    handle = (msg) => {
      if (msg.type === 'ping') client.send(serializeWsMessage({ id: msg.id, type: 'pong', payload: msg.payload }));
      else if (msg.type === 'response') hub.handleResponse(machine.id, msg.id, msg.payload);
      else if (msg.type === 'hello') void this.machines.touch(machine.id, msg.payload.appVersion);
    };
    for (const msg of early.splice(0)) handle(msg);
    client.on('close', () => {
      if (hub.detach(machine.id, client)) void this.machines.touch(machine.id);
    });
  }
}
