import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { createTestApp, signIn } from '../test-utils';
import { DB, type Db } from '../db/db';
import { agentRuns, projects, users } from '../db/schema';
import { QueueService } from '../runs/queue.service';
import { VERSION_CHECKER } from './github-version-checker';

const apps: NestFastifyApplication[] = [];
const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((a) => a.close()));
  servers.splice(0).forEach((s) => s.close());
});

async function setup() {
  const app = await createTestApp();
  apps.push(app);
  const cookies = await signIn(app);
  const call = (method: 'GET' | 'POST' | 'PUT', url: string, payload?: unknown) =>
    app.inject({ method, url: `/api/server/update${url}`, cookies, payload: payload as never });
  return { app, cookies, call };
}

function hook(status = 204): Promise<{ url: string; hits: string[] }> {
  const hits: string[] = [];
  const server = createServer((req, res) => {
    hits.push(`${req.method} ${req.url}`);
    res.statusCode = status;
    res.end();
  });
  servers.push(server);
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () =>
      resolve({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/hook/secret-part`, hits }),
    ),
  );
}

describe('update endpoints', () => {
  it('are admin-only: members get 403 on every route, anonymous 401', async () => {
    const { app, cookies, call } = await setup();
    await app.get<Db>(DB).update(users).set({ role: 'member' }).where(eq(users.username, 'sven'));
    for (const [m, u] of [['GET', ''], ['POST', '/check'], ['PUT', '/webhook'], ['POST', '/run']] as const) {
      const res = await call(m, u, m === 'PUT' ? { url: null } : undefined);
      expect(res.statusCode, `${m} ${u}`).toBe(403);
    }
    expect((await app.inject({ method: 'GET', url: '/api/server/update' })).statusCode).toBe(401);
    expect(cookies.hm_session).toBeTruthy();
  });

  it('checks for updates and shows the cached result', async () => {
    const { app, call } = await setup();
    app.get<{ latest(): Promise<unknown> }>(VERSION_CHECKER).latest = async () => ({ ok: true, version: '9.0.0' });
    expect((await call('GET', '')).json()).toMatchObject({ current: '0.0.0', latest: null, updateAvailable: false });
    const res = await call('POST', '/check');
    expect(res.json()).toMatchObject({ latest: '9.0.0', updateAvailable: true, error: null });
    expect((await call('GET', '')).json()).toMatchObject({ latest: '9.0.0', updateAvailable: true });
  });

  it('keeps the webhook secret out of every response, rejects bad urls', async () => {
    const { call } = await setup();
    const bad = await call('PUT', '/webhook', { url: 'http://169.254.169.254/x?secret=abc' });
    expect(bad.statusCode).toBe(400);
    expect(bad.body).not.toContain('abc');
    expect((await call('PUT', '/webhook', { url: 'ftp://host/x' })).statusCode).toBe(400);
    expect((await call('PUT', '/webhook', {})).statusCode).toBe(400);

    const { url } = await hook();
    const ok = await call('PUT', '/webhook', { url });
    expect(ok.json()).toMatchObject({ webhookConfigured: true, webhookMasked: '127.0.0.1:' + new URL(url).port + '…' });
    expect(ok.body).not.toContain('secret-part');
    expect((await call('GET', '')).body).not.toContain('secret-part');
    expect((await call('PUT', '/webhook', { url: null })).json()).toMatchObject({ webhookConfigured: false });
  });

  it('pauses the queue without end, then posts to the webhook', async () => {
    const { app, call } = await setup();
    const h = await hook();
    await call('PUT', '/webhook', { url: h.url });
    const res = await call('POST', '/run');
    expect(res.json()).toEqual({ result: 'ok' });
    expect(h.hits).toEqual(['POST /hook/secret-part']);
    const state = await app.get(QueueService).state();
    expect(state).toMatchObject({ pausedUntil: null, pausedReason: 'update' });
  });

  it('lifts the pause again when the webhook answers with an error', async () => {
    const { app, call } = await setup();
    const h = await hook(500);
    await call('PUT', '/webhook', { url: h.url });
    expect((await call('POST', '/run')).json()).toEqual({ result: 'error', httpStatus: 500 });
    expect(await app.get(QueueService).state()).toMatchObject({ pausedReason: null });
  });

  it('abort lifts the update pause (HIVE-50)', async () => {
    const { app, call } = await setup();
    const queue = app.get(QueueService);
    await queue.pause(null, 'update');
    expect((await call('POST', '/abort')).statusCode).toBe(204);
    expect(await queue.state()).toMatchObject({ pausedReason: null });
  });

  it('answers 409 while a run is running and does not call the webhook', async () => {
    const { app, call } = await setup();
    const h = await hook();
    await call('PUT', '/webhook', { url: h.url });
    const db = app.get<Db>(DB);
    const [project] = await db.insert(projects).values({ key: 'HM', name: 'Hivemind' }).returning();
    await db.insert(agentRuns).values({ projectId: project!.id, role: 'orchestrator', model: 'm', status: 'running' });
    const res = await call('POST', '/run');
    expect(res.statusCode).toBe(409);
    expect(h.hits).toEqual([]);
    expect(await app.get(QueueService).state()).toMatchObject({ running: 1, pausedReason: null });
    expect((await call('GET', '')).json()).toMatchObject({ running: 1 });
  });

  it('answers 409 without a configured webhook', async () => {
    const { call } = await setup();
    expect((await call('POST', '/run')).statusCode).toBe(409);
  });
});
