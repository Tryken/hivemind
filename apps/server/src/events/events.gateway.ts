import { type OnGatewayConnection, WebSocketGateway } from '@nestjs/websockets';
import type { IncomingMessage } from 'node:http';
import { randomUUID } from 'node:crypto';
import type { WebSocket } from 'ws';
import { serializeWsMessage } from '@ab/shared';
import { SessionsService } from '../auth/sessions.service';
import { SESSION_COOKIE } from '../auth/auth.guard';
import { EventsService } from './events.service';

export const WS_UNAUTHORIZED = 4401;

export function readCookie(header: string | undefined, name: string): string | undefined {
  for (const part of (header ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return undefined;
}

/** Browser live updates (F-41). Auth = same session cookie as HTTP, 2FA must be passed. */
@WebSocketGateway({ path: '/api/events' })
export class EventsGateway implements OnGatewayConnection {
  constructor(
    private readonly sessions: SessionsService,
    private readonly events: EventsService,
  ) {}

  async handleConnection(client: WebSocket, req: IncomingMessage): Promise<void> {
    const session = await this.sessions.find(readCookie(req.headers.cookie, SESSION_COOKIE));
    if (!session?.mfaPassed) return client.close(WS_UNAUTHORIZED, 'unauthorized');
    const unsubscribe = this.events.subscribe((event) => {
      client.send(
        serializeWsMessage({ id: randomUUID(), type: 'event', payload: { name: event.name, data: event.data } }),
      );
    });
    client.on('close', unsubscribe);
    client.on('message', (raw) => {
      // keep-alive: clients send ping, we answer pong
      try {
        const msg = JSON.parse(String(raw));
        if (msg?.type === 'ping')
          client.send(JSON.stringify({ id: msg.id, type: 'pong', payload: { sentAt: msg.payload?.sentAt ?? 0 } }));
      } catch {
        /* ignore garbage */
      }
    });
  }
}
