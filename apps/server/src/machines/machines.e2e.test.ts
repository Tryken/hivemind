import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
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

  const req = (method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, payload?: object) =>
    app.inject({ method, url: '/api' + path, cookies, payload });

  /** Connects like the tray app; answers requests with `answer`. */
  const connect = (tok: string | null, answer?: (method: string, params?: unknown) => unknown) =>
    new Promise<{ ws: WebSocket; closed: Promise<number> }>((resolve, reject) => {
      const ws = new WebSocket(url, tok ? { headers: { authorization: `Bearer ${tok}` } } : {});
      sockets.push(ws);
      const closed = new Promise<number>((r) => ws.once('close', (c) => r(c)));
      ws.on('message', (raw) => {
        const msg = JSON.parse(String(raw));
        if (msg.type !== 'request' || !answer) return;
        const result = answer(msg.payload.method, msg.payload.params);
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

  it('HIVE-36: hands the Claude token only to registered, active, enabled machines', async () => {
    const secret = 'sk-ant-oat01-' + 'S'.repeat(30);
    const svc = app.get(MachinesService);
    const pushes = (list: Array<{ token: string | null }>) => (method: string, params?: unknown) => {
      if (method === 'claude.token') list.push(params as { token: string | null });
      return { ok: true };
    };
    const connectWith = async (tok: string, id: string) => {
      const got: Array<{ token: string | null }> = [];
      await connect(tok, pushes(got));
      await until(async () => (await machine(id)).online);
      return got;
    };
    const lastToken = async (got: Array<{ token: string | null }>, expected: string | null) =>
      until(async () => got.length > 0 && got[got.length - 1]!.token === expected);

    // no token on the server: enabled machine stays in login mode (gets "discard", no error)
    const on = (await req('POST', '/machines', { name: 'Frei', token: token('i') })).json() as Machine;
    const off = (await req('POST', '/machines', { name: 'Aus', token: token('j') })).json() as Machine;
    expect(on.claudeTokenEnabled).toBe(false);
    const enabled = await req('PATCH', `/machines/${on.id}`, { claudeTokenEnabled: true });
    expect(enabled.json().claudeTokenEnabled).toBe(true);
    const gotOn = await connectWith(token('i'), on.id);
    const gotOff = await connectWith(token('j'), off.id);
    await lastToken(gotOn, null);

    // token set: enabled machine receives it right away, the disabled one never
    const put = await req('PUT', '/server/claude-token', { token: secret });
    expect(JSON.stringify(put.json())).not.toContain(secret);
    await lastToken(gotOn, secret);
    expect(JSON.stringify(gotOff)).not.toContain(secret);
    expect(JSON.stringify((await req('GET', '/machines')).json())).not.toContain(secret);

    // switch off → discard; switch on again → token again
    await req('PATCH', `/machines/${on.id}`, { claudeTokenEnabled: false });
    await lastToken(gotOn, null);
    await req('PATCH', `/machines/${on.id}`, { claudeTokenEnabled: true });
    await lastToken(gotOn, secret);

    // server token deleted → pushed as discard to running apps
    await req('DELETE', '/server/claude-token');
    await lastToken(gotOn, null);

    // revoked and unknown machines never get one
    await req('PUT', '/server/claude-token', { token: secret });
    await req('DELETE', `/machines/${on.id}`);
    expect(await svc.tokenFor({ revokedAt: new Date(), claudeTokenEnabled: true })).toBeNull();
    expect(await svc.tokenFor({ revokedAt: null, claudeTokenEnabled: false })).toBeNull();
    expect(await svc.tokenFor({ revokedAt: null, claudeTokenEnabled: true })).toBe(secret);
    await expect(svc.pushToken('00000000-0000-4000-8000-000000000000')).resolves.toBeUndefined();
    // online link without a machine row (deleted meanwhile): nothing is sent
    const ghost = { send: vi.fn(), close: vi.fn() };
    svc.hub.attach('00000000-0000-4000-8000-000000000001', ghost);
    await svc.pushToken('00000000-0000-4000-8000-000000000001');
    expect(ghost.send).not.toHaveBeenCalled();
    expect(await (await connect(token('i'))).closed).toBe(TUNNEL_CLOSE.unauthorized);
    expect(await (await connect(token('k'))).closed).toBe(TUNNEL_CLOSE.unauthorized);
    expect(JSON.stringify(gotOff)).not.toContain(secret);
    await req('DELETE', '/server/claude-token');
  });

  it('rejects an empty machine update', async () => {
    const m = (await req('POST', '/machines', { name: 'Leer', token: token('l') })).json() as Machine;
    expect((await req('PATCH', `/machines/${m.id}`, {})).statusCode).toBe(400);
  });

  it('404s unknown machines', async () => {
    const id = '00000000-0000-4000-8000-000000000000';
    expect((await req('PATCH', `/machines/${id}`, { name: 'x' })).statusCode).toBe(404);
    expect((await req('DELETE', `/machines/${id}`)).statusCode).toBe(404);
    expect((await req('POST', `/machines/${id}/ping`)).statusCode).toBe(404);
    expect((await req('GET', `/machines/${id}/info`)).statusCode).toBe(404);
    expect((await req('POST', `/machines/${id}/cleanup`)).statusCode).toBe(404);
    expect(await app.get(MachinesService).touch(id)).toBeNull();
  });

  it('relays "Jetzt aufräumen" and its busy refusal (HIVE-129)', async () => {
    const m = (await req('POST', '/machines', { name: 'Aufräumer', token: token('m') })).json() as Machine;
    await connect(token('m'), (method) =>
      method === 'machine.cleanup' ? { result: 'busy', activeTickets: ['HIVE-9'] } : undefined,
    );
    await until(async () => (await machine(m.id)).online);
    const res = await req('POST', `/machines/${m.id}/cleanup`);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ result: 'busy', activeTickets: ['HIVE-9'] });
  });
});
