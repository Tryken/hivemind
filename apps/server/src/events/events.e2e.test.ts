import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { createTestApp, sessionCookie } from '../test-utils';
import { readCookie, WS_UNAUTHORIZED } from './events.gateway';

describe('live events websocket', () => {
  let app: NestFastifyApplication;
  let url: string;
  let cookie: string;

  beforeAll(async () => {
    app = await createTestApp();
    await app.listen(0, '127.0.0.1');
    url = (await app.getUrl()).replace('http', 'ws') + '/api/events';
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      payload: { username: 'sven', password: 'a-long-test-passphrase' },
    });
    cookie = `hm_session=${sessionCookie(res).hm_session}`;
  });
  afterAll(() => app.close());

  const open = (headers: Record<string, string> = {}) =>
    new Promise<WebSocket>((resolve, reject) => {
      const ws = new WebSocket(url, { headers });
      ws.once('open', () => resolve(ws));
      ws.once('error', reject);
    });
  const next = (ws: WebSocket) =>
    new Promise<Record<string, unknown>>((r) => ws.once('message', (d) => r(JSON.parse(String(d)))));

  it('closes unauthenticated connections', async () => {
    const ws = await open();
    const code = await new Promise<number>((r) => ws.once('close', (c) => r(c)));
    expect(code).toBe(WS_UNAUTHORIZED);
  });

  it('pushes board events and answers pings', async () => {
    const ws = await open({ cookie });
    await new Promise((r) => setTimeout(r, 50));
    const msg = next(ws);
    await app.inject({
      method: 'POST',
      url: '/api/projects',
      payload: { name: 'Cozy', key: 'COZY' },
      headers: { cookie },
    });
    expect(await msg).toMatchObject({ type: 'event', payload: { name: 'project.upserted', data: { key: 'COZY' } } });

    const pong = next(ws);
    ws.send(JSON.stringify({ id: 'p1', type: 'ping', payload: { sentAt: 7 } }));
    expect(await pong).toEqual({ id: 'p1', type: 'pong', payload: { sentAt: 7 } });
    ws.send('not json');
    ws.close();
  });

  it('reads cookies from a header', () => {
    expect(readCookie('a=1; hm_session=abc%3D; b=2', 'hm_session')).toBe('abc=');
    expect(readCookie(undefined, 'hm_session')).toBeUndefined();
  });
});
