import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { MACHINE_TOKEN_PREFIX, TUNNEL_CLOSE, type Machine } from '@ab/shared';
import { createTestApp, signIn } from '../test-utils';
import { bearer } from './machines.gateway';
import { MachinesService } from './machines.service';

const token = (c: string) => MACHINE_TOKEN_PREFIX + c.repeat(43);

describe('machines', () => {
  let app: NestFastifyApplication;
  let url: string;
  let cookies: Record<string, string>;
  const sockets: WebSocket[] = [];

  beforeAll(async () => {
    app = await createTestApp();
    await app.listen(0, '127.0.0.1');
    url = (await app.getUrl()).replace('http', 'ws') + '/api/machines/ws';
    cookies = await signIn(app);
  });
  afterAll(async () => {
    for (const s of sockets) s.terminate();
    await app.close();
  });

  const req = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, payload?: object) =>
    app.inject({ method, url: '/api' + path, cookies, payload });

  /** Connects like the tray app; answers requests with `answer`. */
  const connect = (tok: string | null, answer?: (method: string) => unknown) =>
    new Promise<{ ws: WebSocket; closed: Promise<number> }>((resolve, reject) => {
      const ws = new WebSocket(url, tok ? { headers: { authorization: `Bearer ${tok}` } } : {});
      sockets.push(ws);
      const closed = new Promise<number>((r) => ws.once('close', (c) => r(c)));
      ws.on('message', (raw) => {
        const msg = JSON.parse(String(raw));
        if (msg.type !== 'request' || !answer) return;
        const result = answer(msg.payload.method);
        ws.send(
          JSON.stringify(
            result instanceof Error
              ? { id: msg.id, type: 'response', payload: { ok: false, error: { code: 'x', message: result.message } } }
              : { id: msg.id, type: 'response', payload: { ok: true, result } },
          ),
        );
      });
      ws.once('open', () => resolve({ ws, closed }));
      ws.once('error', reject);
    });
  const until = async (check: () => Promise<boolean>) => {
    for (let i = 0; i < 50; i++) {
      if (await check()) return;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error('condition not met');
  };
  const machine = async (id: string) => ((await req('GET', '/machines')).json() as Machine[]).find((m) => m.id === id)!;

  it('parses bearer headers', () => {
    expect(bearer('Bearer abc')).toBe('abc');
    expect(bearer('bearer  abc')).toBe('abc');
    expect(bearer('Basic abc')).toBeUndefined();
    expect(bearer(undefined)).toBeUndefined();
  });

  it('requires a session for the API', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/machines' })).statusCode).toBe(401);
  });

  it('registers, validates and refuses duplicate tokens', async () => {
    const res = await req('POST', '/machines', { name: 'Werkstatt-PC', token: token('a') });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ name: 'Werkstatt-PC', online: false, revokedAt: null });
    expect(JSON.stringify(res.json())).not.toContain(token('a'));
    expect((await req('POST', '/machines', { name: 'x', token: token('a') })).statusCode).toBe(409);
    expect((await req('POST', '/machines', { name: 'x', token: 'kurz' })).statusCode).toBe(400);
  });

  it('closes tunnels without a valid token', async () => {
    expect(await (await connect(null)).closed).toBe(TUNNEL_CLOSE.unauthorized);
    expect(await (await connect(token('z'))).closed).toBe(TUNNEL_CLOSE.unauthorized);
  });

  it('goes online, answers ping/info, records version, goes offline', async () => {
    const m = (await req('POST', '/machines', { name: 'Laptop', token: token('b') })).json() as Machine;
    expect((await req('POST', `/machines/${m.id}/ping`)).statusCode).toBe(503);

    const { ws } = await connect(token('b'), (method) =>
      method === 'machine.info'
        ? { appVersion: '0.4.0', platform: 'win32', hostname: 'LAPTOP' }
        : method === 'app.update'
          ? { result: 'installing', version: '0.5.0' }
          : { pong: true },
    );
    await until(async () => (await machine(m.id)).online);

    ws.send(JSON.stringify({ id: 'h', type: 'hello', payload: { appVersion: '0.4.0' } }));
    ws.send('garbage');
    const pong = new Promise<{ type: string }>((r) => ws.once('message', (d) => r(JSON.parse(String(d)))));
    ws.send(JSON.stringify({ id: 'p', type: 'ping', payload: { sentAt: 1 } }));
    expect((await pong).type).toBe('pong');
    await until(async () => (await machine(m.id)).appVersion === '0.4.0');

    const ping = await req('POST', `/machines/${m.id}/ping`);
    expect(ping.statusCode).toBe(201);
    expect(ping.json().roundTripMs).toBeGreaterThanOrEqual(0);
    expect((await req('GET', `/machines/${m.id}/info`)).json()).toEqual({
      appVersion: '0.4.0',
      platform: 'win32',
      hostname: 'LAPTOP',
    });
    expect(await app.get(MachinesService).updateApp(m.id)).toEqual({ result: 'installing', version: '0.5.0' });
    const upd = await req('POST', `/machines/${m.id}/update`);
    expect(upd.statusCode).toBe(200);
    expect(upd.json()).toEqual({ result: 'installing', version: '0.5.0' });

    ws.close();
    await until(async () => !(await machine(m.id)).online);
    expect((await machine(m.id)).lastSeenAt).not.toBeNull();
  });

  it('keeps a hello sent before auth finished, ignores sockets that left early', async () => {
    const m = (await req('POST', '/machines', { name: 'Eilig', token: token('h') })).json() as Machine;
    const ws = new WebSocket(url, { headers: { authorization: `Bearer ${token('h')}` } });
    sockets.push(ws);
    ws.on('open', () => ws.send(JSON.stringify({ id: 'h', type: 'hello', payload: { appVersion: '1.2.3' } })));
    await until(async () => (await machine(m.id)).appVersion === '1.2.3');
    ws.close();
    await until(async () => !(await machine(m.id)).online);

    const quick = new WebSocket(url, { headers: { authorization: `Bearer ${token('h')}` } });
    quick.on('open', () => quick.terminate());
    await new Promise((r) => quick.once('close', r));
    await new Promise((r) => setTimeout(r, 100));
    expect((await machine(m.id)).online).toBe(false);
  });

  it('maps remote errors and timeouts', async () => {
    const m = (await req('POST', '/machines', { name: 'Büro', token: token('c') })).json() as Machine;
    await connect(token('c'), (method) => (method === 'ping' ? new Error('kaputt') : undefined));
    await until(async () => (await machine(m.id)).online);
    expect((await req('POST', `/machines/${m.id}/ping`)).statusCode).toBe(503);
    // info answers nothing usable → schema error surfaces as 500
    expect((await req('GET', `/machines/${m.id}/info`)).statusCode).toBe(500);

    const hub = app.get(MachinesService).hub;
    const original = hub.call.bind(hub);
    hub.call = (id, method) => original(id, method, undefined, 1);
    const silent = (await req('POST', '/machines', { name: 'Still', token: token('d') })).json() as Machine;
    await connect(token('d'));
    await until(async () => (await machine(silent.id)).online);
    expect((await req('POST', `/machines/${silent.id}/ping`)).statusCode).toBe(504);
    hub.call = original;
  });

  it('renames, revokes and kicks', async () => {
    const m = (await req('POST', '/machines', { name: 'Alt', token: token('e') })).json() as Machine;
    expect((await req('PATCH', `/machines/${m.id}`, { name: 'Neu' })).json().name).toBe('Neu');
    const { closed } = await connect(token('e'));
    await until(async () => (await machine(m.id)).online);
    const revoked = await req('DELETE', `/machines/${m.id}`);
    expect(revoked.json().revokedAt).not.toBeNull();
    expect(await closed).toBe(TUNNEL_CLOSE.revoked);
    expect(await (await connect(token('e'))).closed).toBe(TUNNEL_CLOSE.unauthorized);
  });

  it('assigns projects only to active machines', async () => {
    await req('POST', '/projects', { name: 'Zuordnung', key: 'ZU' });
    const m = (await req('POST', '/machines', { name: 'Ziel', token: token('f') })).json() as Machine;
    const unknown = '00000000-0000-4000-8000-000000000000';
    expect((await req('PATCH', '/projects/ZU', { machineId: unknown })).statusCode).toBe(400);
    const ok = await req('PATCH', '/projects/ZU', { machineId: m.id });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().machineId).toBe(m.id);
    expect((await req('PATCH', '/projects/ZU', { machineId: m.id, name: 'Gleich' })).statusCode).toBe(200);
    await req('DELETE', `/machines/${m.id}`);
    const other = (await req('POST', '/machines', { name: 'Gesperrt', token: token('g') })).json() as Machine;
    await req('DELETE', `/machines/${other.id}`);
    expect((await req('PATCH', '/projects/ZU', { machineId: other.id })).statusCode).toBe(400);
    expect((await req('PATCH', '/projects/ZU', { machineId: null })).statusCode).toBe(200);
  });

  it('404s unknown machines', async () => {
    const id = '00000000-0000-4000-8000-000000000000';
    expect((await req('PATCH', `/machines/${id}`, { name: 'x' })).statusCode).toBe(404);
    expect((await req('DELETE', `/machines/${id}`)).statusCode).toBe(404);
    expect((await req('POST', `/machines/${id}/ping`)).statusCode).toBe(404);
    expect((await req('GET', `/machines/${id}/info`)).statusCode).toBe(404);
    expect(await app.get(MachinesService).touch(id)).toBeNull();
  });
});
