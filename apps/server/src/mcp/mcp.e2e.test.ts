import { createHash, randomBytes } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { eq, isNull } from 'drizzle-orm';
import { ORCHESTRATOR_OPS, resolveGrant, type Project, type Ticket } from '@ab/shared';
import { AgentsService } from '../agents/agents.service';
import { DB, type Db } from '../db/db';
import { agentRuns, boardColumns, comments, machines, oauthGrants, projects, runActivity, tickets } from '../db/schema';
import { UpdateService } from '../update/update.service';
import { MachinesService } from '../machines/machines.service';
import { CONFIG, type AppConfig } from '../config';
import { NotificationsService } from '../notifications/notifications.service';
import { DocsService } from '../docs/docs.service';
import { DocsRebuildService } from '../docs/docs-rebuild.service';
import { createTestApp, signIn } from '../test-utils';
import { BoardService } from '../board/board.service';
import { AttachmentsService } from '../board/attachments.service';
import { McpToolsService } from './mcp-tools.service';

const CALLBACK = 'https://claude.ai/api/mcp/auth_callback';

describe('MCP connector (OAuth + tools)', () => {
  let app: NestFastifyApplication;
  let cookies: Record<string, string>;
  let cozy: Project;
  let other: Project;

  const inject = (method: 'GET' | 'POST' | 'DELETE' | 'PATCH', url: string, body?: unknown, headers?: Record<string, string>) =>
    app.inject({ method, url, payload: body as object, cookies, headers });
  const form = (body: Record<string, string>) =>
    app.inject({
      method: 'POST',
      url: '/api/oauth/token',
      payload: new URLSearchParams(body).toString(),
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
    });

  const pkce = () => {
    const verifier = randomBytes(32).toString('base64url');
    return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
  };

  async function register(redirects = [CALLBACK, 'http://localhost/callback']) {
    const res = await inject('POST', '/api/oauth/register', { client_name: 'Claude', redirect_uris: redirects });
    expect(res.statusCode, res.body).toBe(201);
    return res.json<{ client_id: string }>().client_id;
  }

  function params(clientId: string, challenge: string, redirect = CALLBACK) {
    return {
      response_type: 'code',
      client_id: clientId,
      redirect_uri: redirect,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      state: 'xyz',
    };
  }

  /** Full flow up to tokens; `projectIds` null = all projects. */
  async function connect(projectIds: string[] | null = null) {
    const clientId = await register();
    const { verifier, challenge } = pkce();
    const p = params(clientId, challenge);
    const res = await inject('POST', '/api/oauth/consent', { params: p, allow: true, projectIds });
    expect(res.statusCode, res.body).toBe(200);
    const back = new URL(res.json<{ redirect: string }>().redirect);
    expect(back.searchParams.get('state')).toBe('xyz');
    const tok = await form({
      grant_type: 'authorization_code',
      code: back.searchParams.get('code')!,
      code_verifier: verifier,
      client_id: clientId,
      redirect_uri: CALLBACK,
    });
    expect(tok.statusCode, tok.body).toBe(200);
    return { clientId, ...tok.json<{ access_token: string; refresh_token: string; expires_in: number }>() };
  }

  async function mcp(token: string) {
    await app.listen(0, '127.0.0.1');
    const address = (await app.getUrl()).replace('[::1]', '127.0.0.1');
    const client = new Client({ name: 'test', version: '1.0.0' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${address}/api/mcp`), {
        requestInit: { headers: { authorization: `Bearer ${token}` } },
      }),
    );
    const call = async <T = unknown>(name: string, args: Record<string, unknown> = {}) => {
      const r = (await client.callTool({ name, arguments: args })) as { content: { text: string }[]; isError?: boolean };
      if (r.isError) throw new Error(r.content[0]!.text);
      return JSON.parse(r.content[0]!.text) as T;
    };
    return { client, call };
  }

  beforeEach(async () => {
    app = await createTestApp();
    cookies = await signIn(app);
    cozy = (await inject('POST', '/api/projects', { name: 'Cozy Business', key: 'cozy' })).json();
    other = (await inject('POST', '/api/projects', { name: 'Geheim', key: 'geh' })).json();
  });
  afterEach(() => app.close());

  it('serves discovery metadata and answers 401 with a resource_metadata pointer', async () => {
    const pr = (await inject('GET', '/.well-known/oauth-protected-resource/api/mcp')).json();
    expect(pr).toMatchObject({ resource: 'http://localhost:80/api/mcp', authorization_servers: ['http://localhost:80'] });
    expect((await inject('GET', '/.well-known/oauth-protected-resource')).json()).toEqual(pr);
    const as = (await inject('GET', '/.well-known/oauth-authorization-server')).json();
    expect(as).toMatchObject({
      issuer: 'http://localhost:80',
      registration_endpoint: 'http://localhost:80/api/oauth/register',
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
    });
    const res = await app.inject({ method: 'POST', url: '/api/mcp', payload: {} });
    expect(res.statusCode).toBe(401);
    expect(res.headers['www-authenticate']).toBe(
      'Bearer resource_metadata="http://localhost:80/.well-known/oauth-protected-resource/api/mcp", scope="hivemind"',
    );
    const bad = await app.inject({ method: 'POST', url: '/api/mcp', headers: { authorization: 'Bearer nope' } });
    expect(bad.statusCode).toBe(401);
  });

  it('uses PUBLIC_URL when set', async () => {
    await app.close();
    app = await createTestApp({ publicUrl: 'https://hive.example.com/' });
    const pr = (await app.inject({ method: 'GET', url: '/.well-known/oauth-protected-resource' })).json();
    expect(pr.resource).toBe('https://hive.example.com/api/mcp');
  });

  it('registers clients and validates the authorize request before redirecting', async () => {
    const bad = await inject('POST', '/api/oauth/register', { redirect_uris: ['http://evil.example/cb'] });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error).toBe('invalid_client_metadata');
    const unnamed = (await inject('POST', '/api/oauth/register', { redirect_uris: [CALLBACK] })).json();
    expect(unnamed.client_name).toBe('MCP-Client');

    const clientId = await register();
    const { challenge } = pkce();
    const qs = (p: Record<string, string>) => new URLSearchParams(p).toString();
    const ok = await inject('GET', `/api/oauth/authorize?${qs(params(clientId, challenge))}`);
    expect(ok.statusCode).toBe(302);
    expect(ok.headers.location).toMatch(/^\/oauth\/consent\?response_type=code&client_id=/);
    // Claude Code: loopback on any port
    const loop = await inject('GET', `/api/oauth/authorize?${qs(params(clientId, challenge, 'http://localhost:5123/callback'))}`);
    expect(loop.statusCode).toBe(302);
    const wrong = await inject('GET', `/api/oauth/authorize?${qs(params(clientId, challenge, 'https://evil.example/cb'))}`);
    expect(wrong.statusCode).toBe(400);
    const unknown = await inject('GET', `/api/oauth/authorize?${qs(params('hm_c_nope', challenge))}`);
    expect(unknown.statusCode).toBe(404);
    const plain = await inject('GET', `/api/oauth/authorize?${qs({ ...params(clientId, challenge), code_challenge_method: 'plain' })}`);
    expect(plain.statusCode).toBe(400);

    const info = (await inject('GET', `/api/oauth/consent?${qs(params(clientId, challenge))}`)).json();
    expect(info).toMatchObject({ clientName: 'Claude', redirectHost: 'claude.ai', loopbackOnly: false });
    expect(info.projects.map((p: { key: string }) => p.key)).toEqual(['COZY', 'GEH']);
    const anon = await app.inject({ method: 'GET', url: `/api/oauth/consent?${qs(params(clientId, challenge))}` });
    expect(anon.statusCode).toBe(401);
  });

  it('flags clients that only have loopback redirects', async () => {
    const clientId = await register(['http://127.0.0.1/callback']);
    const { challenge } = pkce();
    const q = new URLSearchParams(params(clientId, challenge, 'http://127.0.0.1:9999/callback')).toString();
    expect((await inject('GET', `/api/oauth/consent?${q}`)).json().loopbackOnly).toBe(true);
  });

  it('denies, checks PKCE, refuses replays and unknown projects', async () => {
    const clientId = await register();
    const { verifier, challenge } = pkce();
    const p = params(clientId, challenge);
    const denied = (await inject('POST', '/api/oauth/consent', { params: p, allow: false, projectIds: null })).json();
    expect(denied.redirect).toBe(`${CALLBACK}?state=xyz&error=access_denied`);
    const ghost = await inject('POST', '/api/oauth/consent', {
      params: p,
      allow: true,
      projectIds: ['00000000-0000-4000-8000-000000000000'],
    });
    expect(ghost.statusCode).toBe(400);

    const codeOf = async () =>
      new URL((await inject('POST', '/api/oauth/consent', { params: p, allow: true, projectIds: null })).json().redirect)
        .searchParams.get('code')!;
    const exchange = (code: string, extra: Record<string, string> = {}) =>
      form({ grant_type: 'authorization_code', code, code_verifier: verifier, client_id: clientId, redirect_uri: CALLBACK, ...extra });

    const wrongVerifier = await exchange(await codeOf(), { code_verifier: 'x'.repeat(43) });
    expect(wrongVerifier.json()).toMatchObject({ error: 'invalid_grant' });
    const wrongRedirect = await exchange(await codeOf(), { redirect_uri: 'http://localhost/callback' });
    expect(wrongRedirect.json().error).toBe('invalid_grant');
    const code = await codeOf();
    const ok = await exchange(code);
    expect(ok.statusCode).toBe(200);
    expect(ok.headers['cache-control']).toBe('no-store');
    expect(ok.json()).toMatchObject({ token_type: 'Bearer', expires_in: 3600, scope: 'hivemind' });
    expect((await exchange(code)).statusCode).toBe(400); // single use
    expect((await form({ grant_type: 'authorization_code' })).json().error).toBe('invalid_request');
    expect((await form({ grant_type: 'password' })).json().error).toBe('unsupported_grant_type');
    expect((await app.inject({ method: 'POST', url: '/api/oauth/token' })).json().error).toBe('unsupported_grant_type');
    expect((await form({ grant_type: 'refresh_token' })).json().error).toBe('invalid_request');
  });

  it('lets only one of two parallel refreshes with the same token win', async () => {
    const t = await connect();
    expect((await inject('GET', '/api/oauth/grants')).json()[0].lastUsedAt).toBeNull();
    const both = await Promise.all(
      [1, 2].map(() => form({ grant_type: 'refresh_token', refresh_token: t.refresh_token })),
    );
    expect(both.map((r) => r.statusCode).sort()).toEqual([200, 400]);
  });

  it('rotates refresh tokens and revokes the grant from the settings', async () => {
    const t = await connect();
    const next = await form({ grant_type: 'refresh_token', refresh_token: t.refresh_token, client_id: t.clientId });
    expect(next.statusCode, next.body).toBe(200);
    const fresh = next.json<{ access_token: string; refresh_token: string }>();
    expect(fresh.refresh_token).not.toBe(t.refresh_token);
    expect((await form({ grant_type: 'refresh_token', refresh_token: t.refresh_token })).json().error).toBe('invalid_grant');
    const otherClient = await form({ grant_type: 'refresh_token', refresh_token: fresh.refresh_token, client_id: 'hm_c_x' });
    expect(otherClient.json().error).toBe('invalid_grant');

    const ping = () =>
      app.inject({
        method: 'POST',
        url: '/api/mcp',
        headers: { authorization: `Bearer ${fresh.access_token}`, accept: 'application/json, text/event-stream' },
        payload: { jsonrpc: '2.0', id: 1, method: 'ping' },
      });
    expect((await ping()).statusCode).toBe(200);

    const grants = (await inject('GET', '/api/oauth/grants')).json();
    expect(grants).toEqual([expect.objectContaining({ clientName: 'Claude', projects: null })]);
    expect(grants[0].lastUsedAt).not.toBeNull();
    expect((await inject('DELETE', `/api/oauth/grants/${grants[0].id}`)).statusCode).toBe(204);
    expect((await inject('DELETE', `/api/oauth/grants/${grants[0].id}`)).statusCode).toBe(404);
    expect((await ping()).statusCode).toBe(401);
    expect((await inject('GET', '/api/oauth/grants')).json()).toEqual([]);
    expect((await form({ grant_type: 'refresh_token', refresh_token: fresh.refresh_token })).json().error).toBe('invalid_grant');
  });

  it('rejects expired access tokens', async () => {
    const t = await connect();
    await app.get<Db>(DB).update(oauthGrants).set({ accessExpiresAt: new Date(0) });
    const res = await app.inject({ method: 'POST', url: '/api/mcp', headers: { authorization: `Bearer ${t.access_token}` } });
    expect(res.statusCode).toBe(401);
  });

  it('creates in and moves from/to the backlog column through the tools (HIVE-131)', async () => {
    const t = await connect([cozy.id]);
    const { client, call } = await mcp(t.access_token);
    const boardSvc = app.get(BoardService);
    const backlog = (await boardSvc.columnByName(cozy.id, 'Backlog'))!;
    const neu = (await boardSvc.columnByName(cozy.id, 'Neu'))!;
    const draft = await call<{ key: string }>('create_ticket', { project: 'COZY', title: 'Idee', column: 'Backlog' });
    const plain = await call<{ key: string }>('create_ticket', { project: 'COZY', title: 'Normal' });
    const ids = async (key: string) => (await boardSvc.ticketByKey(key)).ticket.columnId;
    expect(await ids(draft.key)).toBe(backlog.id);
    expect(await ids(plain.key)).toBe(neu.id);
    const work = (await boardSvc.columnByName(cozy.id, 'In Arbeit'))!;
    await call('move_ticket', { ticket: draft.key, column: 'In Arbeit' });
    expect(await ids(draft.key)).toBe(work.id);
    await call('move_ticket', { ticket: draft.key, column: 'Backlog' });
    expect(await ids(draft.key)).toBe(backlog.id);
    await client.close();
  });

  it('works the board through the MCP tools, limited to the allowed projects', async () => {
    const t = await connect([cozy.id]);
    const { client, call } = await mcp(t.access_token);
    const names = (await client.listTools()).tools.map((x) => x.name);
    expect(names).toEqual(
      expect.arrayContaining(['list_projects', 'get_board', 'create_ticket', 'answer_question', 'ask_orchestrator']),
    );

    const created = await call<{ key: string }>('create_ticket', {
      project: 'cozy',
      title: 'Login-Seite',
      description: 'Formular bauen',
      column: 'Bereit',
      storyPoints: 3,
    });
    expect(created).toEqual({ key: 'COZY-1', title: 'Login-Seite', type: 'story', points: 3, tags: [], systemTags: [] });
    await call('create_ticket', { project: 'COZY', title: 'Zweites' });
    await expect(call('create_ticket', { project: 'GEH', title: 'x' })).rejects.toThrow(/Kein Zugriff auf GEH/);
    await expect(call('create_ticket', { project: 'COZY', title: 'x', column: 'Nirgends' })).rejects.toThrow(/Vorhanden: Backlog, Neu/);

    const projectsList = await call<{ key: string; tickets: number; openQuestions: number }[]>('list_projects');
    expect(projectsList).toEqual([{ key: 'COZY', name: 'Cozy Business', tickets: 2, openQuestions: 0 }]);

    const board = await call<{ columns: { name: string; tickets: { key: string; agent: string | null }[] }[] }>('get_board', {
      project: 'COZY',
    });
    const bereit = board.columns.find((c) => c.name === 'Bereit')!;
    expect(bereit.tickets.map((x) => x.key)).toEqual(['COZY-1']);
    expect(bereit.tickets[0]!.agent).toBe('developer: queued');
    await expect(call('get_board', { project: 'GEH' })).rejects.toThrow(/Kein Zugriff/);
    // HIVE-240: "Fertig" only as count + hint; get_column pages with total
    const fertig = board.columns.find((c) => c.name === 'Fertig') as unknown as { count: number; hint: string; tickets: unknown[] };
    expect(fertig).toMatchObject({ count: 0, tickets: [] });
    expect(fertig.hint).toContain('get_column');
    const pageOne = await call<{ total: number; tickets: string[] }>('get_column', { project: 'COZY', column: 'Bereit', limit: 1 });
    expect(pageOne.total).toBe(1);
    expect(pageOne.tickets).toHaveLength(1);
    expect(pageOne.tickets[0]!.length).toBeLessThanOrEqual(160);
    expect(await call<{ tickets: string[] }>('get_column', { project: 'COZY', column: 'Bereit', offset: 1 })).toMatchObject({ tickets: [] });
    await expect(call('get_column', { project: 'COZY', column: 'Bereit', limit: 51 })).rejects.toThrow();
    await expect(call('get_column', { project: 'COZY', column: 'Nirgends' })).rejects.toThrow(/gibt es nicht/);
    // HIVE-242: situation picture, image tool with rule, image tool not for the orchestrator
    const lage = await call<{ tickets: string[]; counts: { done: number } }>('get_situation');
    expect(Array.isArray(lage.tickets)).toBe(true);
    expect(lage.counts.done).toBe(0);
    const view = (await client.listTools()).tools.find((x) => x.name === 'view_image')!;
    expect(view.description).toContain('ausdrücklich erlaubt');
    expect(view.description).toContain('im Gespräch');
    expect(view.description).toContain('keine Rückfrage in Hivemind');
    expect(Object.keys(ORCHESTRATOR_OPS)).not.toContain('view_image');
    await expect(call('view_image', { ticket: 'GEH-1', attachment: 'x' })).rejects.toThrow();
    vi.spyOn(app.get(AttachmentsService), 'image').mockResolvedValueOnce({ data: Buffer.from('png'), mimeType: 'image/png' });
    const shown = await client.callTool({ name: 'view_image', arguments: { ticket: 'COZY-1', attachment: 'a1' } });
    expect(shown.content).toEqual([{ type: 'image', data: Buffer.from('png').toString('base64'), mimeType: 'image/png' }]);

    await call('update_ticket', { ticket: 'COZY-1', title: 'Login-Seite bauen', storyPoints: null });
    await expect(call('update_ticket', { ticket: 'COZY-1' })).rejects.toThrow(/Nichts zu ändern/);
    await call('comment_ticket', { ticket: 'COZY-1', text: 'Bitte mit 2FA' });
    const brief = await call<{ title: string; comments: { by: string; text: string }[]; column: string; runs: unknown[] }>(
      'get_ticket',
      { ticket: 'COZY-1' },
    );
    expect(brief).toMatchObject({ title: 'Login-Seite bauen', column: 'Bereit', points: null });
    expect(brief.comments).toEqual([expect.objectContaining({ by: 'Claude (Connector)', text: 'Bitte mit 2FA' })]);
    expect(brief.runs).toHaveLength(1);

    // HIVE-22: tags are readable and settable, system tags are not
    expect(await call('update_ticket', { ticket: 'COZY-1', tags: ['UI', 'ui', 'Bug'] })).toMatchObject({
      tags: ['ui', 'bug'],
      systemTags: [],
    });
    await expect(call('update_ticket', { ticket: 'COZY-1', tags: ['Rückfrage'] })).rejects.toThrow();
    expect(await call('get_ticket', { ticket: 'COZY-1' })).toMatchObject({ tags: ['ui', 'bug'], runs: expect.any(Array) });
    // HIVE-195: branch, links and commit summary are part of get_ticket (null without branch / GitHub link)
    expect(await call('get_ticket', { ticket: 'COZY-1' })).toMatchObject({ branch: null, links: null, commits: null });
    const tagged = await call<{ columns: { tickets: { key: string; tags: string[] }[] }[] }>('get_board', {
      project: 'COZY',
      tags: ['bug'],
    });
    expect(tagged.columns.flatMap((c) => c.tickets.map((x) => x.key))).toEqual(['COZY-1']);
    const none = await call<{ columns: { tickets: unknown[] }[] }>('get_board', { project: 'COZY', tags: ['nix'] });
    expect(none.columns.flatMap((c) => c.tickets)).toEqual([]);

    expect(await call('stop_agent', { ticket: 'COZY-1' })).toEqual({ stopped: 1 });
    expect(await call('stop_agent', { ticket: 'COZY-1' })).toEqual({ stopped: 0 });
    expect(await call('start_agent', { ticket: 'COZY-2', role: 'consultant' })).toMatchObject({ queued: false });
    // HIVE-159: resume_ticket lifts the loop brake; a ticket without hold is a conflict
    await expect(call('resume_ticket', { ticket: 'COZY-2' })).rejects.toThrow();
    expect(await call('queue_state')).toMatchObject({ pausedUntil: null });

    // an agent question, answered through the connector
    const boardSvc = app.get(BoardService);
    const held = (await boardSvc.ticketByKey('COZY-2')).ticket;
    await boardSvc.recordRunEnd(held.id, { role: 'developer', status: 'done', headSha: 'abc1234' }, 3);
    await boardSvc.recordRunEnd(held.id, { role: 'developer', status: 'done', headSha: 'abc1234' }, 3);
    expect(await call('resume_ticket', { ticket: 'COZY-2' })).toEqual({ key: 'COZY-2', resumed: true });
    const wait = (await call<{ columns: { name: string }[] }>('get_board', { project: 'COZY' })).columns.find(
      (c) => c.name === 'Rückfrage / Freigabe',
    );
    expect(wait).toBeDefined();
    await boardSvc.addComment('COZY-1', { role: 'developer', name: 'Entwickler' }, 'Frage', {
      title: 'Welches Login?',
      questions: [
        {
          id: 'kind',
          type: 'single',
          label: 'Art',
          options: [
            { value: 'pw', label: 'Passwort' },
            { value: 'sso', label: 'SSO' },
          ],
        },
      ],
      returnColumnId: bereit && (await boardSvc.columnByName(cozy.id, 'Bereit'))!.id,
    } as never);
    const open = await call<{ ticket: string; title: string; questions: { id: string }[] }[]>('list_open_questions');
    expect(open).toEqual([expect.objectContaining({ ticket: 'COZY-1', title: 'Welches Login?', askedBy: 'Entwickler' })]);
    expect(await call('list_open_questions', { project: 'COZY' })).toHaveLength(1);
    expect((await call<{ openQuestion: { title: string } }>('get_ticket', { ticket: 'COZY-1', full: true })).openQuestion.title).toBe(
      'Welches Login?',
    );
    expect(await call('answer_question', { ticket: 'COZY-1', answers: { kind: 'pw' } })).toEqual({ answered: true });
    await expect(call('answer_question', { ticket: 'COZY-1', answers: { kind: 'pw' } })).rejects.toThrow(/keine offene Rückfrage/);
    expect(await call('list_open_questions')).toEqual([]);
    const [answered] = await app.get<Db>(DB).select().from(comments).where(eq(comments.body, 'Frage'));
    expect(answered!.answers).toEqual({ kind: 'pw' });

    const moved = await call<Ticket>('move_ticket', { ticket: 'COZY-2', column: 'in arbeit' });
    expect(moved.key).toBe('COZY-2');
    await expect(call('move_ticket', { ticket: 'COZY-2', column: 'Weg' })).rejects.toThrow(/gibt es nicht/);

    // HIVE-31: dependencies through the connector
    const dep = await call<{ ticket: string; blockedBy: { key: string }[] }>('set_dependency', {
      ticket: 'COZY-2',
      blockedBy: 'COZY-1',
    });
    expect(dep.blockedBy.map((b) => b.key)).toEqual(['COZY-1']);
    // HIVE-181: get_ticket and get_board show predecessors with column, and the reverse direction
    const waiting = await call<{ blockedBy: { key: string; column: string }[]; blocks: unknown[] }>('get_ticket', { ticket: 'COZY-2' });
    expect(waiting.blockedBy).toEqual([expect.objectContaining({ key: 'COZY-1', column: 'Bereit', done: false })]);
    expect(waiting.blocks).toEqual([]);
    const pred = await call<{ blocks: { key: string; column: string }[] }>('get_ticket', { ticket: 'COZY-1' });
    expect(pred.blocks).toEqual([expect.objectContaining({ key: 'COZY-2' })]);
    const depBoard = await call<{ columns: { tickets: { key: string; blockedBy: { key: string; column: string }[] }[] }[] }>(
      'get_board',
      { project: 'COZY' },
    );
    const card = depBoard.columns.flatMap((c) => c.tickets).find((x) => x.key === 'COZY-2')!;
    expect(card.blockedBy).toEqual([expect.objectContaining({ key: 'COZY-1', column: 'Bereit' })]);
    await expect(call('set_dependency', { ticket: 'COZY-1', blockedBy: 'COZY-2' })).rejects.toThrow(/Zyklus/);
    await expect(call('set_dependency', { ticket: 'COZY-2', blockedBy: 'GEH-1' })).rejects.toThrow();
    const lifted = await call<{ blockedBy: unknown[] }>('set_dependency', {
      ticket: 'COZY-2',
      blockedBy: 'COZY-1',
      remove: true,
    });
    expect(lifted.blockedBy).toEqual([]);

    expect(await call('ask_orchestrator', { project: 'COZY', message: 'Was ist offen?' })).toHaveProperty('id');
    const chat = await call<{ busy: boolean; messages: { role: string; text: string }[] }>('read_orchestrator_chat', {
      project: 'COZY',
      limit: 5,
    });
    expect(chat.messages).toEqual([expect.objectContaining({ role: 'user', text: 'Was ist offen?' })]);
    expect(await call('read_orchestrator_chat', { project: 'COZY' })).toHaveProperty('busy');
    await expect(call('ask_orchestrator', { project: 'GEH', message: 'x' })).rejects.toThrow(/Kein Zugriff/);
    await app.get(BoardService).createTicket('GEH', { title: 'Geheim' });
    await expect(call('comment_ticket', { ticket: 'GEH-1', text: 'x' })).rejects.toThrow(/Kein Zugriff auf GEH/);
    expect(other.key).toBe('GEH');
    await client.close();
  });

  it('lists stalled tickets (HIVE-180)', async () => {
    const t = await connect([cozy.id]);
    const { client, call } = await mcp(t.access_token);
    const created = await call<{ key: string }>('create_ticket', { project: 'COZY', title: 'Haengt' });
    await app.get(BoardService).createTicket('GEH', { title: 'Geheim' });
    expect(await call('list_stalled_tickets', { project: 'COZY' })).toEqual([]);
    const db = app.get<Db>(DB);
    await db.update(agentRuns).set({ status: 'done', finishedAt: new Date() });
    await db.update(tickets).set({ updatedAt: new Date(Date.now() - 20 * 60_000) });
    await call('comment_ticket', { ticket: created.key, text: 'letzter Stand' });
    await db.update(tickets).set({ updatedAt: new Date(Date.now() - 20 * 60_000) });
    await db.update(agentRuns).set({ finishedAt: new Date(Date.now() - 20 * 60_000) });
    const list = await call<{ ticket: string; column: string; minutes: number; lastRun: unknown; lastComment: { text: string } }[]>(
      'list_stalled_tickets',
      { project: 'COZY' },
    );
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ ticket: created.key, minutes: expect.any(Number), lastComment: { text: 'letzter Stand' } });
    expect(list[0]!.minutes).toBeGreaterThanOrEqual(15);
    await expect(call('list_stalled_tickets', { project: 'GEH' })).rejects.toThrow(/Kein Zugriff/);
    await client.close();
  });

  it('names the file lock as wait reason in list_runs and counts the run in queue_state (HIVE-226)', async () => {
    const t = await connect([cozy.id]);
    const { client, call } = await mcp(t.access_token);
    const description = '## Dateien\n- apps/api/src/agents/*\n';
    const a = await call<{ key: string }>('create_ticket', { project: 'COZY', title: 'Erst', description });
    const b = await call<{ key: string }>('create_ticket', { project: 'COZY', title: 'Danach', description });
    await call('move_ticket', { ticket: a.key, column: 'In Arbeit' });
    await call('move_ticket', { ticket: b.key, column: 'In Arbeit' });
    const db = app.get<Db>(DB);
    const [rowA] = await db.select().from(tickets).where(eq(tickets.number, Number(a.key.split('-')[1])));
    // A is really running, B waits in the queue
    await db.update(agentRuns).set({ status: 'running' }).where(eq(agentRuns.ticketId, rowA!.id));
    const m = (await inject('POST', '/api/machines', { name: 'PC', token: 'hm_mt_' + 'f'.repeat(43) })).json();
    await inject('PATCH', '/api/projects/COZY', { machineId: m.id });
    await db.update(projects).set({ repoPath: '/repo' });
    vi.spyOn(app.get(MachinesService).hub, 'isOnline').mockReturnValue(true);
    const runs = await call<{ ticket: string; status: string; waitReason: string }[]>('list_runs');
    expect(runs.find((r) => r.ticket === b.key)).toMatchObject({
      status: 'queued',
      waitReason: `wartet auf ${a.key} (gleiche Dateien)`,
    });
    expect(await call('queue_state')).toMatchObject({ queued: 1 });
    await client.close();
  });

  it('tells what the agents are doing right now', async () => {
    const t = await connect([cozy.id]);
    const { client, call } = await mcp(t.access_token);
    const created = await call<{ key: string }>('create_ticket', { project: 'COZY', title: 'Login' });
    await app.get(BoardService).createTicket('GEH', { title: 'Geheim' });
    const runs = await call<{ ticket: string; status: string; waitReason: string; tokens: unknown }[]>('list_runs');
    expect(runs).toEqual([expect.objectContaining({ ticket: created.key, status: 'queued', tokens: null })]);
    expect(runs[0]!.waitReason).toMatch(/Kein Rechner/);
    expect(await call('list_runs', { project: 'COZY' })).toHaveLength(1);
    await expect(call('list_runs', { project: 'GEH' })).rejects.toThrow(/Kein Zugriff/);

    // a log with numbers
    const db = app.get<Db>(DB);
    const [run] = await db.select().from(agentRuns);
    await db.update(agentRuns).set({ status: 'running', live: { inputTokens: 10, outputTokens: 5, cacheTokens: 900, turns: 2, step: 'liest a.ts', at: new Date().toISOString() } });
    await db.insert(runActivity).values([
      { runId: run!.id, at: new Date(), kind: 'read', summary: 'liest a.ts', tool: 'Read' },
      { runId: run!.id, at: new Date(), kind: 'result', summary: 'ok', detail: 'export const a = 1', ok: true },
      { runId: run!.id, at: new Date(), kind: 'denied', summary: 'abgelehnt', ok: false },
    ]);
    const live = await call<{ step: string; tokens: { neu: number; cache: number } }[]>('list_runs');
    expect(live[0]).toMatchObject({ step: 'liest a.ts', tokens: { neu: 15, cache: 900 } });
    // HIVE-51: list_runs hands out live incl. the reported progress
    const progress = { percent: 30, doing: 'Tests', next: 'Doku', at: new Date().toISOString() };
    await db.update(agentRuns).set({ live: { inputTokens: 10, outputTokens: 5, cacheTokens: 900, turns: 2, step: 'liest a.ts', at: progress.at, progress } });
    expect((await call<{ live: { progress: unknown } }[]>('list_runs'))[0]!.live.progress).toEqual(progress);
    const log = await call<{ run: { step: string }; entries: { text: string; detail?: string; ok?: boolean }[] }>('get_run_activity', { ticket: created.key });
    expect(log.run.step).toBe('liest a.ts');
    expect(log.entries.map((e) => e.text)).toEqual(['liest a.ts', 'ok', 'abgelehnt']);
    expect(log.entries[1]).not.toHaveProperty('detail');
    expect(log.entries[2]!.ok).toBe(false);
    const detailed = await call<{ entries: { detail?: string }[] }>('get_run_activity', { ticket: created.key, detail: true, last: 2 });
    expect(detailed.entries).toHaveLength(2);
    expect(detailed.entries[0]!.detail).toBe('export const a = 1');
    // HIVE-178: an older run by runId, unknown id is an error
    const byId = await call<{ entries: unknown[] }>('get_run_activity', { ticket: created.key, runId: run!.id });
    expect(byId.entries).toHaveLength(3);
    await expect(call('get_run_activity', { ticket: created.key, runId: 'gibtsnicht' })).rejects.toThrow(/Lauf nicht gefunden/);
    // HIVE-182: get_ticket hands out new and cache tokens separately per run, old rows (0) stay readable
    await db.update(agentRuns).set({ inputTokens: 493, outputTokens: 0, cacheTokens: 1_030_228, turns: 23 });
    const withRuns = await call<{ runs: Record<string, unknown>[] }>('get_ticket', { ticket: created.key });
    expect(withRuns.runs[0]).toMatchObject({ neueTokens: 493, cacheTokens: 1_030_228, turns: 23 });
    await db.update(agentRuns).set({ inputTokens: 0, outputTokens: 0, cacheTokens: 0, turns: 0 });
    expect((await call<{ runs: Record<string, unknown>[] }>('get_ticket', { ticket: created.key })).runs[0]).toMatchObject({ neueTokens: 0, cacheTokens: 0, turns: 0 });
    // HIVE-234: weighted figure + sum per ticket; old run (tokens, no cache, no turns) = unknown
    await db.update(agentRuns).set({ inputTokens: 100, outputTokens: 0, cacheTokens: 1000, turns: 3 });
    const summed = await call<{ runs: Record<string, unknown>[]; usage: Record<string, unknown> }>('get_ticket', { ticket: created.key });
    expect(summed.runs[0]).toMatchObject({ gewichtet: 200 });
    expect(summed.usage).toMatchObject({ neueTokens: 100, cacheTokens: 1000, turns: 3, gewichtet: 200, unknownCacheRuns: 0 });
    await db.update(agentRuns).set({ inputTokens: 100, outputTokens: 0, cacheTokens: 0, turns: 0 });
    const old = await call<{ runs: Record<string, unknown>[]; usage: Record<string, unknown> }>('get_ticket', { ticket: created.key });
    expect(old.runs[0]).toMatchObject({ cacheTokens: null, gewichtet: 100 });
    expect(old.usage).toMatchObject({ unknownCacheRuns: 1, cacheTokens: 0 });
    const period = await call<{ totals: { neu: number; unknownRuns: number }; topTickets: unknown[]; perDay: unknown[] }>('get_consumption', {});
    expect(period.totals.neu).toBeGreaterThan(0);
    expect(period.totals.unknownRuns).toBeGreaterThan(0);
    expect(period.topTickets.length).toBeLessThanOrEqual(5);
    await expect(call('get_consumption', { from: '2026-02-01', to: '2026-01-01' })).rejects.toThrow(/Zeitraum/);
    const today = new Date().toISOString().slice(0, 10);
    await call('update_ticket', { ticket: created.key, storyPoints: 5 });
    const scoped = await call<{ project: string; tokensPerPoint: { overall: number; perDay: unknown[] }; topTickets: { points: number }[] }>('get_consumption', { from: '2020-01-01', to: today, project: 'COZY', top: 1 });
    expect(scoped).toMatchObject({ project: 'COZY', tokensPerPoint: { overall: 20 }, topTickets: [{ points: 5 }] });
    expect(scoped.tokensPerPoint.perDay).toHaveLength(1);
    // a run without ticket counts in the sums, not in the ticket list
    const [firstRun] = await db.select().from(agentRuns);
    await db.insert(agentRuns).values({ projectId: firstRun!.projectId, role: 'developer', model: 'm', ticketId: null, inputTokens: 7 });
    const withLoose = await call<{ totals: { neu: number }; topTickets: unknown[] }>('get_consumption', {});
    expect(withLoose.totals.neu).toBe(107);
    expect(withLoose.topTickets).toHaveLength(1);
    await db.delete(agentRuns).where(isNull(agentRuns.ticketId));
    await db.update(agentRuns).set({ live: null });
    expect((await call<{ run: { step: null } }>('get_run_activity', { ticket: created.key })).run.step).toBeNull();
    // a ticket without runs
    await db.delete(agentRuns);
    expect(await call('get_run_activity', { ticket: created.key })).toEqual({ run: null, entries: [] });
    await client.close();
  });

  it('creates and changes projects (HIVE-245): helper data, UI rules, access', async () => {
    const reply = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
    const realFetch = globalThis.fetch;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        const u = String(url instanceof Request ? url.url : url);
        if (!u.startsWith('https://api.github.com')) return realFetch(url, init); // the MCP client itself
        return u.includes('/user/repos') ? reply([{ full_name: 'o/neu', default_branch: 'trunk' }]) : reply({ login: 'octo' });
      }),
    );
    onTestFinished(() => void vi.unstubAllGlobals());
    const account = (await inject('POST', '/api/github/accounts', { label: 'A', token: 'ghp_SECRETSECRET1234' })).json();
    const all = await mcp((await connect(null)).access_token);
    expect(await all.call('project_setup_info', { githubAccountId: account.id, githubRepo: 'o/neu' })).toMatchObject({
      repo: { exists: true, defaultBranch: 'trunk' },
      machines: [],
    });
    await expect(all.call('create_project', { name: 'Neu', key: '1x' })).rejects.toThrow(/Kürzel/);
    const created = await all.call<{ key: string; paused: boolean; githubRepo: string; githubBaseBranch: string }>('create_project', {
      name: 'Neu',
      key: 'neu',
      description: 'Doku',
      paused: true,
      githubAccountId: account.id,
      githubRepo: 'o/neu',
    });
    expect(created).toMatchObject({ key: 'NEU', paused: true, githubRepo: 'o/neu', githubBaseBranch: 'trunk' });
    expect(await all.call('update_project', { project: 'NEU', name: 'Neuer', baseBranch: 'dev' })).toMatchObject({ name: 'Neuer', githubBaseBranch: 'dev' });
    await expect(all.call('update_project', { project: 'NEU' })).rejects.toThrow(/Nichts zu ändern/);
    await all.client.close();
  });

  it('limits project creation and change to the allowed projects (HIVE-245)', async () => {
    const limited = await mcp((await connect([cozy.id])).access_token);
    await expect(limited.call('create_project', { name: 'X', key: 'xx' })).rejects.toThrow(/nur der Nutzer/);
    await expect(limited.call('update_project', { project: 'GEH', name: 'Y' })).rejects.toThrow(/Kein Zugriff/);
    await limited.client.close();
  });

  it('runs the board: pause, agent count, columns, delete, archive, machines, notifications, docs', async () => {
    const t = await connect([cozy.id]);
    const { client, call } = await mcp(t.access_token);
    const db = app.get<Db>(DB);

    expect(await call('get_project', { project: 'COZY' })).toMatchObject({ key: 'COZY', paused: false, machine: null });
    const machine = (await inject('POST', '/api/machines', { name: 'PC', token: 'hm_mt_' + 'z'.repeat(43) })).json();
    await inject('POST', '/api/machines', { name: 'Alt', token: 'hm_mt_' + 'y'.repeat(43) });
    const old = (await inject('GET', '/api/machines')).json().find((m: { name: string }) => m.name === 'Alt');
    await inject('DELETE', `/api/machines/${old.id}`);
    await inject('PATCH', '/api/projects/COZY', { machineId: machine.id });
    expect(await call('get_project', { project: 'COZY' })).toMatchObject({ machine: { name: 'PC', online: false } });
    expect(await call('list_machines')).toEqual([expect.objectContaining({ name: 'PC', online: false })]);
    await expect(call('ping_machine', { machine: 'Nirgends' })).rejects.toThrow(/gibt es nicht/);
    await expect(call('ping_machine', { machine: 'pc' })).rejects.toThrow();
    await expect(call('machine_info', { machine: 'Nirgends' })).rejects.toThrow(/gibt es nicht/);
    // HIVE-155: offline machine → the log the app pushed to the server (empty before the first push)
    expect(await call('machine_info', { machine: 'pc' })).toMatchObject({ name: 'PC', online: false, storedLog: { lines: [], updatedAt: null } });
    await app.get(MachinesService).handleRequest(machine.id, 'machine.log.push', { lines: ['2026-12-16T10:00:00.000Z ERROR Absturz\n  at x'] });
    expect(await call('machine_info', { machine: 'pc' })).toMatchObject({ storedLog: { lines: ['2026-12-16T10:00:00.000Z ERROR Absturz\n  at x'] } });
    expect((await inject('GET', `/api/machines/${machine.id}/log`)).json().lines).toHaveLength(1);
    // other errors than a failed tunnel call are not swallowed
    vi.spyOn(app.get(MachinesService), 'info').mockRejectedValueOnce(new Error('kaputt'));
    await expect(call('machine_info', { machine: 'pc' })).rejects.toThrow(/kaputt/);
    await expect(call('update_app', { machine: 'Nirgends' })).rejects.toThrow(/gibt es nicht/);
    vi.spyOn(app.get(MachinesService), 'updateApp').mockResolvedValueOnce({ result: 'disabled' });
    expect(await call('update_app', { machine: 'pc' })).toEqual({ machine: 'PC', result: 'disabled' });
    await expect(call('set_machine_settings', { machine: 'Nirgends', autostart: true })).rejects.toThrow(/gibt es nicht/);
    vi.spyOn(app.get(MachinesService), 'setSettings').mockResolvedValueOnce({ logToServer: true, autostart: false });
    expect(await call('set_machine_settings', { machine: 'pc', logToServer: true })).toEqual({ machine: 'PC', logToServer: true, autostart: false });
    expect(await call('update_server')).toEqual({ outcome: 'off' });
    // HIVE-138: CI tools run as orchestrator; without a linked GitHub account they are locked with one sentence
    await expect(call('ci_status', { project: 'COZY', branch: 'main' })).rejects.toThrow(/GitHub nicht angebunden/);
    await expect(call('run_workflow', { project: 'COZY', name: 'CI', branch: 'main' })).rejects.toThrow(/GitHub nicht angebunden/);
    vi.spyOn(app.get(MachinesService), 'info').mockResolvedValueOnce({
      appVersion: '0.1.0-dev.15',
      platform: 'win32',
      hostname: 'PC',
      settings: { serverUrl: 'https://hm.example', machineName: 'PC', autostart: true, autoUpdate: true },
      machineTokenSet: true,
      log: { tail: ['2026-12-16T10:00:00.000Z INFO App gestartet'], errors: [] },
    });
    expect(await call('machine_info', { machine: 'PC' })).toMatchObject({
      name: 'PC',
      machineTokenSet: true,
      settings: { autoUpdate: true },
      log: { tail: ['2026-12-16T10:00:00.000Z INFO App gestartet'], errors: [] },
    });
    const updates = app.get(UpdateService);
    const status = await updates.status();
    const check = vi.spyOn(updates, 'check').mockResolvedValue({ ...status, latest: '9.9.9', updateAvailable: true });
    expect(await call('versions')).toMatchObject({
      server: { latest: '9.9.9', updateAvailable: true },
      machines: [{ name: 'PC', appVersion: null, upToDate: null }],
    });
    await db.update(machines).set({ appVersion: '9.9.9' }).where(eq(machines.id, machine.id));
    expect(await call('versions')).toMatchObject({ machines: [{ appVersion: '9.9.9', upToDate: true }] });
    check.mockRestore();
    const settings = await call<Record<string, unknown>>('server_settings');
    expect(settings).toMatchObject({
      update: { webhookConfigured: false },
      neo4j: { passwordSet: false },
      appSecretSet: true,
      claudeTokenSet: false,
      projects: [{ key: 'COZY', agentConfig: { baseBranch: 'dev' } }],
    });
    expect(JSON.stringify(settings)).not.toContain(app.get<AppConfig>(CONFIG).appSecret);
    const config = app.get<AppConfig>(CONFIG);
    const before = { neo4j: config.neo4j, publicUrl: config.publicUrl };
    Object.assign(config, { neo4j: { url: 'http://graph:7474', user: 'neo4j', password: 'geheim-123' }, publicUrl: 'https://hm.example' });
    const withGraph = await call('server_settings');
    Object.assign(config, before);
    expect(withGraph).toMatchObject({ publicUrl: 'https://hm.example', neo4j: { url: 'http://graph:7474', passwordSet: true } });
    expect(JSON.stringify(withGraph)).not.toContain('geheim-123');

    // HIVE-248: write settings (no secrets), validated like the UI, history entry per change
    await expect(call('set_server_settings', {})).rejects.toThrow(/Mindestens eine Einstellung/);
    await expect(call('set_server_settings', { weeklyCap: { value: 0, scope: 'permanent' } })).rejects.toThrow();
    await expect(call('set_server_settings', { weeklyCap: { value: 101, scope: 'permanent' } })).rejects.toThrow();
    const set = await call<{ weeklyCap: { value: number }; autoUpdate: { previous: boolean; value: boolean } }>('set_server_settings', {
      weeklyCap: { value: 70, scope: 'permanent' },
      autoUpdate: true,
      claudeToken: 'sk-geheim',
      appSecret: 'neu',
    });
    expect(set).toMatchObject({ weeklyCap: { value: 70 }, autoUpdate: { previous: false, value: true } });
    expect(JSON.stringify(set)).not.toContain('sk-geheim');
    expect(await app.get(UpdateService).autoUpdateEnabled()).toBe(true);
    expect((await call<{ claudeTokenSet: boolean }>('server_settings')).claudeTokenSet).toBe(false);
    const titles = (await app.get(NotificationsService).list()).map((n) => n.title);
    expect(titles.some((t) => t.includes('Wochenobergrenze') && t.includes('70 %'))).toBe(true);
    expect(titles.some((t) => t.includes('Auto-Update von aus auf an'))).toBe(true);
    await call('set_server_settings', { autoUpdate: false });

    expect(await call('pause_project', { project: 'COZY', paused: true })).toEqual({ project: 'COZY', paused: true });
    expect(await call('pause_project', { project: 'COZY', paused: false })).toEqual({ project: 'COZY', paused: false });
    expect(await call('set_parallel_agents', { project: 'COZY', count: 3 })).toEqual({ project: 'COZY', maxParallelAgents: 3, minParallelAgents: 3 });
    expect(await call('set_parallel_agents', { project: 'COZY', count: 4, min: 2 })).toEqual({ project: 'COZY', maxParallelAgents: 4, minParallelAgents: 2 });
    expect(await call('set_agent_override', { project: 'COZY', count: 2 })).toEqual({ project: 'COZY', effectiveAgents: 2, overridden: true });
    await expect(call('set_agent_override', { project: 'COZY', count: 8 })).rejects.toThrow(/zwischen 2 und 4/);
    expect(await call('set_agent_override', { project: 'COZY' })).toEqual({ project: 'COZY', effectiveAgents: 4, overridden: false });
    expect(await call('set_parallel_agents', { project: 'COZY', count: 3, min: 3 })).toEqual({ project: 'COZY', maxParallelAgents: 3, minParallelAgents: 3 });
    // HIVE-246: settings of all sections, same rules as the UI
    expect(await call('update_project_settings', { project: 'COZY', settings: { name: 'Cozy 2', projectDoc: 'Doku' } })).toMatchObject({ changed: ['name', 'projectDoc'] });
    expect(await call('update_project_settings', { project: 'COZY', settings: { repoPath: null, archiveAfterDays: null } })).toMatchObject({ changed: ['repoPath', 'archiveAfterDays'] });
    expect(await call('update_project_settings', { project: 'COZY', settings: { maxParallelAgents: 5, minParallelAgents: 2 } })).toMatchObject({ settings: { maxParallelAgents: 5, minParallelAgents: 2 } });
    await expect(call('update_project_settings', { project: 'COZY', settings: { minParallelAgents: 6, maxParallelAgents: 5 } })).rejects.toThrow(/Min darf nicht größer/);
    expect(await call('update_project_settings', { project: 'COZY', settings: { dailyTokenBudget: 50_000 } })).toMatchObject({ settings: { dailyTokenBudget: 50_000 } });
    await expect(call('update_project_settings', { project: 'COZY', settings: { dailyTokenBudget: 5 } })).rejects.toThrow(/Mindestens 10.000/);
    await expect(call('update_project_settings', { project: 'COZY', settings: { foo: 1 } })).rejects.toThrow(/Unbekannte Einstellung/);
    await expect(call('update_project_settings', { project: 'GEH', settings: { name: 'x' } })).rejects.toThrow(/Kein Zugriff/);
    expect(await call<{ roles: { developer: { maxTokensPerTicket: number } } }>('update_agent_settings', { project: 'COZY', roles: { developer: { maxTokensPerTicket: 123_456 } } })).toMatchObject({
      roles: { developer: { maxTokensPerTicket: 123_456 } },
    });
    await expect(call('update_agent_settings', { project: 'COZY', roles: { developer: { maxTurns: 0 } } })).rejects.toThrow();
    expect(await call('update_project_settings', { project: 'COZY', settings: { maxParallelAgents: 3, minParallelAgents: 3, name: 'COZY' } })).toMatchObject({ project: 'COZY' });
    await expect(call('pause_project', { project: 'GEH', paused: true })).rejects.toThrow(/Kein Zugriff/);
    expect(await call('pause_all', { project: 'COZY' })).toEqual({ project: 'COZY', paused: true, stopped: 0 });
    expect(await call('resume_all', { project: 'COZY' })).toEqual({ project: 'COZY', paused: false, resumed: 0 });
    await expect(call('pause_all', { project: 'GEH' })).rejects.toThrow(/Kein Zugriff/);
    await expect(call('resume_all', { project: 'GEH' })).rejects.toThrow(/Kein Zugriff/);

    expect(await call('create_column', { project: 'COZY', name: 'Parkplatz' })).toMatchObject({ name: 'Parkplatz' });
    expect(await call<string[]>('update_column', { project: 'COZY', column: 'parkplatz', name: 'Später' })).toContain('Später');
    expect((await call<string[]>('update_column', { project: 'COZY', column: 'Später', position: 0 }))[0]).toBe('Später');
    await expect(call('update_column', { project: 'COZY', column: 'Später' })).rejects.toThrow(/Nichts zu ändern/);
    // HIVE-76: queue priority and column agent limit
    expect(await call<string[]>('update_column', { project: 'COZY', column: 'Später', queuePriority: 7, agentLimit: 2 })).toContain('Später');
    expect(await call<string[]>('update_column', { project: 'COZY', column: 'Später', agentLimit: null })).toContain('Später');
    expect(await call('delete_column', { project: 'COZY', column: 'Später' })).toEqual({ deleted: 'Später' });

    const doomed = await call<{ key: string }>('create_ticket', { project: 'COZY', title: 'Weg damit' });
    const kept = await call<{ key: string }>('create_ticket', { project: 'COZY', title: 'Login archiviert' });
    expect(await call('delete_ticket', { ticket: doomed.key })).toEqual({ deleted: doomed.key });
    await db.update(tickets).set({ archivedAt: new Date() }).where(eq(tickets.title, 'Login archiviert'));
    expect(await call<{ archived: boolean }[]>('search_tickets', { project: 'COZY', query: 'Login' })).toEqual([
      expect.objectContaining({ key: kept.key, archived: true }),
    ]);
    expect(await call('search_tickets', { project: 'COZY', query: 'Login', scope: 'active' })).toEqual([]);
    expect(await call('restore_ticket', { ticket: kept.key })).toMatchObject({ key: kept.key });

    const notes = app.get(NotificationsService);
    await notes.create('ready', 'Fertig', null);
    const geh = await app.get(BoardService).createTicket('GEH', { title: 'Geheim' });
    await notes.create('question', 'Geheime Frage', geh.id);
    const list = await call<{ id: string; title: string; read: boolean }[]>('list_notifications');
    expect(list.map((n) => n.title)).toContain('Fertig');
    expect(list.map((n) => n.title)).not.toContain('Geheime Frage');
    expect(await call('mark_notifications_read', { ids: [list[0]!.id] })).toEqual({ ok: true });
    expect((await call<unknown[]>('list_notifications', { unreadOnly: true })).length).toBe(list.length - 1);
    await call('mark_notifications_read');
    expect(await call('list_notifications', { unreadOnly: true })).toEqual([]);

    const docs = app.get(DocsService) as unknown as { search: unknown; expand: unknown; toc: unknown };
    docs.toc = async (_p: string, depth?: number) => ({ depth: depth ?? 2, topics: [] });
    expect(await call('doc_toc', { project: 'COZY', depth: 3 })).toMatchObject({ depth: 3 });
    docs.search =async () => [{ id: 'd1', title: 'Entscheidung', score: 0.9 }];
    docs.expand = async (_p: string, id: string, o?: { offset?: number }) =>
      id === 'd1' ? { node: { id: 'd1' }, related: [], offset: o?.offset } : null;
    expect((await client.listTools()).tools.find((x) => x.name === 'expand_doc')!.inputSchema.properties).toHaveProperty('offset');
    expect(await call('expand_doc', { project: 'COZY', id: 'd1', offset: 1500 })).toMatchObject({ offset: 1500 });
    expect(await call('search_docs', { project: 'COZY', query: 'Login' })).toEqual([expect.objectContaining({ id: 'd1' })]);
    expect(await call('expand_doc', { project: 'COZY', id: 'd1' })).toMatchObject({ node: { id: 'd1' } });
    await expect(call('expand_doc', { project: 'COZY', id: 'nope' })).rejects.toThrow(/nicht gefunden/);

    // HIVE-58: rebuild_docs is offered and starts the run only for allowed projects
    expect((await client.listTools()).tools.map((x) => x.name)).toContain('rebuild_docs');
    const rebuilder = app.get(DocsRebuildService) as unknown as { start: (id: string) => unknown };
    const start = vi.fn(() => ({ status: 'running' }));
    rebuilder.start = start;
    expect(await call('rebuild_docs', { project: 'COZY' })).toEqual({ status: 'running' });
    expect(start).toHaveBeenCalledTimes(1);
    await expect(call('rebuild_docs', { project: 'GEH' })).rejects.toThrow(/Kein Zugriff/);
    await client.close();
  });

  it('sees every project when access is not limited', async () => {
    const t = await connect(null);
    const { client, call } = await mcp(t.access_token);
    await call('create_ticket', { project: 'GEH', title: 'Auch hier' });
    expect((await call<{ key: string }[]>('list_projects')).map((p) => p.key)).toEqual(['COZY', 'GEH']);
    expect(await call('list_open_questions')).toEqual([]);
    await client.close();
  });

  it('returns no questions for a grant whose project list is empty', async () => {
    const t = await connect([cozy.id]);
    await app.get<Db>(DB).update(oauthGrants).set({ projectIds: [] });
    const { client, call } = await mcp(t.access_token);
    expect(await call('list_open_questions')).toEqual([]);
    expect((await inject('GET', '/api/oauth/grants')).json()[0].projects).toEqual([]);
    await client.close();
  });

  describe('agent configuration (HIVE-247)', () => {
    const rule = { model: 'sonnet', modelTiers: [] };

    it('creates, updates and duplicates an agent', async () => {
      const { client, call } = await mcp((await connect()).access_token);
      const a = await call<{ id: string; name: string; slotReserve: number }>('create_agent', {
        name: 'Tester',
        basePrompt: 'v1',
        modelRule: rule,
        slotReserve: 1,
        slotMax: 2,
      });
      expect(a).toMatchObject({ name: 'Tester', slotReserve: 1 });
      const u = await call<{ basePrompt: string; slotMax: number }>('update_agent', { id: a.id, basePrompt: 'v2', slotMax: 3 });
      expect(u).toMatchObject({ basePrompt: 'v2', slotMax: 3 });
      const d = await call<{ id: string; name: string }>('duplicate_agent', { id: a.id });
      expect(d.name).toBe('Tester (Kopie)');
      expect(d.id).not.toBe(a.id);
      await client.close();
    });

    it('rejects invalid slots and duplicate names like the UI', async () => {
      const { client, call } = await mcp((await connect()).access_token);
      await expect(call('create_agent', { name: 'X', modelRule: rule, slotReserve: 3, slotMax: 2 })).rejects.toThrow(/Reservierte Plätze/);
      await expect(call('create_agent', { name: 'X', modelRule: rule, slotMax: 0 })).rejects.toThrow();
      const a = await call<{ id: string }>('create_agent', { name: 'Eins', modelRule: rule });
      await expect(call('create_agent', { name: 'Eins', modelRule: rule })).rejects.toThrow(/existiert schon/);
      await expect(call('update_agent', { id: a.id, slotReserve: 5, slotMax: 2 })).rejects.toThrow(/Reservierte Plätze/);
      await expect(call('update_agent', { id: a.id, runLocation: 'cloud' })).rejects.toThrow();
      await client.close();
    });

    it('sets the column assignment and validates it', async () => {
      const { client, call } = await mcp((await connect()).access_token);
      const a = await call<{ id: string }>('create_agent', { name: 'Spalter', modelRule: rule });
      const args = { project: 'COZY', agent: a.id, columns: [{ column: 'Neu', prompt: 'Sortiere' }] };
      await expect(call('set_agent_columns', args)).rejects.toThrow(/nicht verknüpft/);
      await app.get(AgentsService).link('COZY', a.id, true);
      const r = await call<{ columns: { prompt: string }[] }>('set_agent_columns', args);
      expect(r.columns).toMatchObject([{ prompt: 'Sortiere' }]);
      await expect(call('set_agent_columns', { ...args, columns: [{ column: 'Neu' }, { column: 'Neu' }] })).rejects.toThrow(/Doppelte Spalte/);
      await expect(call('set_agent_columns', { ...args, columns: [{ column: 'Gibt es nicht' }] })).rejects.toThrow(/gibt es nicht/);
      await expect(call('set_agent_columns', { ...args, project: 'GEH' })).rejects.toThrow();
      await client.close();
    });

    it('is limited to connectors with access to all projects', async () => {
      const { client, call } = await mcp((await connect([cozy.id])).access_token);
      await expect(call('create_agent', { name: 'Y', modelRule: rule })).rejects.toThrow(/alle Projekte/);
      await client.close();
    });

    it('agents and the orchestrator cannot change agent configuration', async () => {
      const svc = app.get(McpToolsService);
      for (const name of ['create_agent', 'update_agent', 'duplicate_agent', 'set_agent_columns']) {
        expect(Object.keys(ORCHESTRATOR_OPS)).not.toContain(name);
        await expect(svc.orchestratorOp(cozy.id, name, {}, resolveGrant('orchestrator'))).rejects.toThrow(/Unbekanntes Werkzeug/);
      }
    });
  });

  describe('orchestrator tools (HIVE-148)', () => {
    const op = (projectId: string, name: string, args: Record<string, unknown> = {}) =>
      app.get(McpToolsService).orchestratorOp(projectId, name, { runId: 'r', ...args }, resolveGrant('orchestrator'));

    it('limits target columns by the grant (HIVE-208)', async () => {
      const board = app.get(BoardService);
      const t = await board.createTicket('COZY', { title: 'Begrenzt' });
      const svc = app.get(McpToolsService);
      const limited = { levels: { agents: 'read' }, rights: [], targetColumns: ['Fertig'] } as never;
      await expect(svc.orchestratorOp(cozy.id, 'move_ticket', { ticket: t.key, column: 'Review' }, limited)).rejects.toThrow(
        /nicht erlaubt/,
      );
      await svc.orchestratorOp(cozy.id, 'move_ticket', { ticket: t.key, column: 'Fertig' }, limited);
    });

    it('moves, comments as Orchestrator and answers free-text and choice questions', async () => {
      const board = app.get(BoardService);
      const t = await board.createTicket('COZY', { title: 'Eins' });
      const cols = (await board.board('COZY')).columns.map((c) => c.name);
      const target = cols.find((c) => c !== 'Neu')!;
      await op(cozy.id, 'move_ticket', { ticket: t.key, column: target });
      const b = (await op(cozy.id, 'get_board')) as { columns: { name: string; tickets: { key: string }[] }[] };
      expect(b.columns.find((c) => c.name === target)!.tickets.map((x) => x.key)).toContain(t.key);

      await op(cozy.id, 'comment_ticket', { ticket: t.key, text: 'Hallo' });
      const db = app.get<Db>(DB);
      const rows = await db.select().from(comments);
      expect(rows.find((r) => r.body === 'Hallo')).toMatchObject({ authorName: 'Orchestrator', authorRole: 'orchestrator' });

      await board.addComment(t.key, { role: 'developer', name: 'Entwickler' }, 'Frage', {
        title: 'Frage',
        questions: [
          { id: 'a', type: 'text', label: 'Warum?' },
          { id: 'b', type: 'single', label: 'Welche?', options: [{ value: 'x', label: 'X' }] },
        ],
      } as never);
      expect(((await op(cozy.id, 'list_open_questions')) as unknown[]).length).toBe(1);
      await op(cozy.id, 'answer_question', { ticket: t.key, answers: { a: 'weil', b: 'x' } });
      expect(await op(cozy.id, 'list_open_questions')).toEqual([]);
    });

    it('starts the agent of the target column when moving a ticket', async () => {
      const board = app.get(BoardService);
      const t = await board.createTicket('COZY', { title: 'Mit Agent' });
      const target = (await board.board('COZY')).columns.find((c) => c.name !== 'Neu' && c.kind !== 'backlog')!;
      const db = app.get<Db>(DB);
      await db.update(boardColumns).set({ triggerRole: 'developer' }).where(eq(boardColumns.id, target.id));
      // the intake column already queued a consultant run; clear it so only the move can start an agent
      await vi.waitFor(async () => expect(await db.select().from(agentRuns).where(eq(agentRuns.ticketId, t.id))).toHaveLength(1));
      await db.delete(agentRuns).where(eq(agentRuns.ticketId, t.id));
      await op(cozy.id, 'move_ticket', { ticket: t.key, column: target.name });
      await vi.waitFor(async () => {
        const rows = await db.select().from(agentRuns).where(eq(agentRuns.ticketId, t.id));
        expect(rows.map((r) => r.role + ':' + r.status)).toEqual(['developer:queued']);
      });
    });

    it('refuses to answer permission questions and keeps them open', async () => {
      const board = app.get(BoardService);
      const t = await board.createTicket('COZY', { title: 'Zwei' });
      await board.addComment(t.key, { role: 'developer', name: 'Entwickler' }, 'Befehl', {
        title: 'Befehl',
        questions: [{ id: 'decision', type: 'single', label: 'Erlauben?', options: [{ value: 'once', label: 'Ja' }] }],
        permission: { command: 'pnpm test', reason: 'Tests' },
      } as never);
      await expect(op(cozy.id, 'answer_question', { ticket: t.key, answers: { decision: 'once' } })).rejects.toThrow(/nur der Nutzer/);
      expect(((await op(cozy.id, 'list_open_questions')) as unknown[]).length).toBe(1);
    });

    it('stays inside its project and has no destructive tools', async () => {
      const foreign = await app.get(BoardService).createTicket('GEH', { title: 'Fremd' });
      await expect(op(cozy.id, 'comment_ticket', { ticket: foreign.key, text: 'x' })).rejects.toThrow();
      for (const name of ['delete_ticket', 'delete_column', 'update_server', 'update_app', 'server_settings'])
        await expect(op(cozy.id, name)).rejects.toThrow(/Unbekanntes Werkzeug/);
    });
  });
});
