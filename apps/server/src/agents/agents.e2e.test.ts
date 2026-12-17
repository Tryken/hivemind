import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { AgentPromptVersion, LibraryAgent, ProjectAgent } from '@ab/shared';
import { DB, type Db } from '../db/db';
import { eq } from 'drizzle-orm';
import { agents, boardColumns, projects } from '../db/schema';
import { createTestApp, sessionCookie } from '../test-utils';

describe('agent library API (HIVE-207)', () => {
  let app: NestFastifyApplication;
  let cookies: Record<string, string>;

  const call = (method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, body?: unknown) =>
    app.inject({ method, url: `/api${url}`, payload: body as object, cookies });
  const body = { name: 'Helfer', basePrompt: 'v1', modelRule: { model: 'sonnet' } };
  const create = async (extra: object = {}) => (await call('POST', '/agents', { ...body, ...extra })).json() as LibraryAgent;

  beforeEach(async () => {
    app = await createTestApp();
    const setup = await app.inject({ method: 'POST', url: '/api/auth/setup', payload: { username: 'sven', password: 'a-long-test-passphrase' } });
    cookies = sessionCookie(setup);
    await call('POST', '/projects', { name: 'Eins', key: 'eins' });
    await call('POST', '/projects', { name: 'Zwei', key: 'zwei' });
  });
  afterEach(async () => {
    await app.close();
  });

  it('creates, lists, reads and validates', async () => {
    const res = await call('POST', '/agents', body);
    expect(res.statusCode).toBe(201);
    const a = res.json() as LibraryAgent;
    expect(a).toMatchObject({ name: 'Helfer', runLocation: 'local', projectCount: 0, builtinRole: null });
    expect(((await call('GET', '/agents')).json() as LibraryAgent[]).map((x) => x.name)).toContain('Helfer');
    expect((await call('GET', `/agents/${a.id}`)).statusCode).toBe(200);
    expect((await call('GET', '/agents/00000000-0000-4000-8000-000000000000')).statusCode).toBe(404);
    expect((await call('POST', '/agents', body)).statusCode).toBe(409);
    expect((await call('POST', '/agents', { name: '' })).statusCode).toBe(400);
    expect((await call('POST', '/agents', { ...body, name: 'X', slotReserve: 3, slotMax: 2 })).statusCode).toBe(422);
    expect((await call('GET', '/agents/nope')).statusCode).toBe(400);
  });

  it('a change shows in all linked projects at once', async () => {
    const a = await create();
    expect((await call('PUT', `/projects/EINS/agents/${a.id}`, {})).statusCode).toBe(200);
    expect((await call('PUT', `/projects/zwei/agents/${a.id}`, { enabled: false })).statusCode).toBe(200);
    expect((await call('PATCH', `/agents/${a.id}`, { name: 'Neu', slotReserve: 1 })).statusCode).toBe(200);
    for (const key of ['EINS', 'ZWEI']) {
      const list = (await call('GET', `/projects/${key}/agents`)).json() as ProjectAgent[];
      expect(list).toHaveLength(1);
      expect(list[0]!.agent).toMatchObject({ id: a.id, name: 'Neu', slotReserve: 1, projectCount: 2 });
    }
    expect(((await call('GET', '/projects/ZWEI/agents')).json() as ProjectAgent[])[0]!.enabled).toBe(false);
    // linking again toggles
    await call('PUT', `/projects/zwei/agents/${a.id}`, { enabled: true });
    expect(((await call('GET', '/projects/ZWEI/agents')).json() as ProjectAgent[])[0]!.enabled).toBe(true);
    expect((await call('PUT', `/projects/NOPE/agents/${a.id}`, {})).statusCode).toBe(404);
    expect((await call('PUT', `/projects/EINS/agents/00000000-0000-4000-8000-000000000000`, {})).statusCode).toBe(404);
  });

  it('column prompts are read and saved per linked project column (HIVE-213)', async () => {
    const a = await create();
    const [col] = await app.get<Db>(DB).select().from(boardColumns);
    expect((await call('GET', `/agents/${a.id}/column-prompts`)).json()).toEqual([]);
    // not linked yet
    expect((await call('PUT', `/agents/${a.id}/column-prompts/${col!.id}`, { prompt: 'x' })).statusCode).toBe(404);
    await call('PUT', `/projects/EINS/agents/${a.id}`, {});
    await call('PUT', `/projects/ZWEI/agents/${a.id}`, {});
    const key = (await app.get<Db>(DB).select().from(projects).where(eq(projects.id, col!.projectId)))[0]!.key;
    await call('PUT', `/projects/${key}/agents/${a.id}`, {});
    const res = await call('PUT', `/agents/${a.id}/column-prompts/${col!.id}`, { prompt: 'Zusatz' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ columnId: col!.id, prompt: 'Zusatz', projectKey: key });
    await call('PUT', `/agents/${a.id}/column-prompts/${col!.id}`, { prompt: 'Zweimal' });
    const list = (await call('GET', `/agents/${a.id}/column-prompts`)).json() as { prompt: string }[];
    expect(list.map((c) => c.prompt)).toEqual(['Zweimal']);
    expect((await call('PUT', `/agents/${a.id}/column-prompts/${col!.id}`, {})).statusCode).toBe(400);
    expect((await call('GET', '/agents/00000000-0000-4000-8000-000000000000/column-prompts')).statusCode).toBe(404);
  });

  it('delete only without project links', async () => {
    const a = await create();
    await call('PUT', `/projects/EINS/agents/${a.id}`, {});
    expect((await call('DELETE', `/agents/${a.id}`)).statusCode).toBe(409);
    expect((await call('DELETE', `/projects/EINS/agents/${a.id}`)).statusCode).toBe(204);
    expect((await call('DELETE', `/projects/EINS/agents/${a.id}`)).statusCode).toBe(404);
    expect((await call('DELETE', `/agents/${a.id}`)).statusCode).toBe(204);
    expect((await call('GET', `/agents/${a.id}`)).statusCode).toBe(404);
  });

  it('built-in agents cannot be deleted and local-only roles cannot run on the server', async () => {
    const db = app.get<Db>(DB);
    const [dev] = await db
      .insert(agents)
      .values({
        name: 'Entwickler',
        builtinRole: 'developer',
        modelRule: { model: 'sonnet', modelTiers: [] },
        permissions: { tools: [], commands: [], maxTurns: 10, maxTokensPerTicket: 0 },
      })
      .returning();
    expect((await call('DELETE', `/agents/${dev!.id}`)).statusCode).toBe(409);
    expect((await call('PATCH', `/agents/${dev!.id}`, { runLocation: 'server' })).statusCode).toBe(422);
    expect((await call('PATCH', `/agents/${dev!.id}`, { runLocation: 'local' })).statusCode).toBe(200);
  });

  it('duplicate creates a new id without links', async () => {
    const a = await create();
    await call('PUT', `/projects/EINS/agents/${a.id}`, {});
    const copy = (await call('POST', `/agents/${a.id}/duplicate`)).json() as LibraryAgent;
    expect(copy.id).not.toBe(a.id);
    expect(copy).toMatchObject({ name: 'Helfer (Kopie)', basePrompt: 'v1', projectCount: 0 });
    const copy2 = (await call('POST', `/agents/${a.id}/duplicate`)).json() as LibraryAgent;
    expect(copy2.name).toBe('Helfer (Kopie 2)');
    await call('PATCH', `/agents/${copy.id}`, { basePrompt: 'anders' });
    expect(((await call('GET', `/agents/${a.id}`)).json() as LibraryAgent).basePrompt).toBe('v1');
    expect((await call('POST', '/agents/00000000-0000-4000-8000-000000000000/duplicate')).statusCode).toBe(404);
  });

  it('prompt change creates a version; reset restores an earlier one', async () => {
    const a = await create();
    await call('PATCH', `/agents/${a.id}`, { name: 'Helfer 2' }); // no prompt change
    await call('PATCH', `/agents/${a.id}`, { basePrompt: 'v2' });
    await call('PATCH', `/agents/${a.id}`, { basePrompt: 'v2' }); // same text: no version
    let versions = (await call('GET', `/agents/${a.id}/versions`)).json() as AgentPromptVersion[];
    expect(versions.map((v) => [v.version, v.prompt])).toEqual([
      [2, 'v2'],
      [1, 'v1'],
    ]);
    const reset = await call('POST', `/agents/${a.id}/reset-prompt`, { version: 1 });
    expect(reset.statusCode).toBe(200);
    expect((reset.json() as LibraryAgent).basePrompt).toBe('v1');
    versions = (await call('GET', `/agents/${a.id}/versions`)).json() as AgentPromptVersion[];
    expect(versions.map((v) => v.version)).toEqual([3, 2, 1]);
    expect((await call('POST', `/agents/${a.id}/reset-prompt`, { version: 3 })).statusCode).toBe(200); // already current
    expect((await call('POST', `/agents/${a.id}/reset-prompt`, { version: 9 })).statusCode).toBe(404);
    expect((await call('POST', `/agents/${a.id}/reset-prompt`, {})).statusCode).toBe(400);
    expect((await call('GET', '/agents/00000000-0000-4000-8000-000000000000/versions')).statusCode).toBe(404);
  });

  it('run location is validated', async () => {
    const a = await create({ name: 'Server-Agent', runLocation: 'server' });
    expect(a.runLocation).toBe('server');
    expect((await call('PATCH', `/agents/${a.id}`, { runLocation: 'local' })).statusCode).toBe(200);
    expect((await call('PATCH', `/agents/${a.id}`, { runLocation: 'cloud' })).statusCode).toBe(400);
    expect((await call('POST', '/agents', { ...body, name: 'Y', runLocation: 'mars' })).statusCode).toBe(400);
  });
});
