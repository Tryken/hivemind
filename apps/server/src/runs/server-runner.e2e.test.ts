import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { ORCHESTRATOR_OPS, type AgentRun, type Board, type ChatState, type ClaudeTokenStatus, type Notification } from '@ab/shared';
import type { SdkLike } from '@ab/shared/runner';
import { createTestApp, signIn } from '../test-utils';
import { DB, type Db } from '../db/db';
import { agentRuns, projects, serverSettings } from '../db/schema';
import { encrypt } from '../common/crypto';
import { ServerRunnerService, childEnv, scrub } from './server-runner.service';
import { QueueService } from './queue.service';

const TOKEN = 'sk-ant-oat01-' + 'T'.repeat(40);

type Tool = { name: string; handler: (a: Record<string, unknown>) => Promise<{ content: { text: string }[] }> };
type Script = (ctx: {
  tools: Record<string, Tool>;
  options: Record<string, unknown>;
}) => AsyncGenerator<Record<string, unknown>>;

/** Fake Agent SDK: records what the server passes in and plays a script. */
function fakeSdk(script: Script) {
  const seen: { options?: Record<string, unknown> }[] = [];
  let tools: Record<string, Tool> = {};
  const sdk: SdkLike = {
    tool: (name, _d, _s, handler) => ({ name, handler }),
    createSdkMcpServer: (o) => {
      tools = Object.fromEntries((o.tools as Tool[]).map((t) => [t.name, t]));
      return { name: o.name };
    },
    query: ({ options }) => {
      seen.push({ options });
      return script({ tools, options });
    },
  };
  return { sdk, seen };
}

const until = async (check: () => Promise<boolean> | boolean, what = 'condition') => {
  for (let i = 0; i < 150; i++) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`timed out: ${what}`);
};

describe('server runner (F-16)', () => {
  let app: NestFastifyApplication;
  let cookies: Record<string, string>;
  let b: Board;

  const req = (method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string, payload?: object) =>
    app.inject({ method, url: '/api' + path, cookies, payload });
  const col = (name: string) => b.columns.find((c) => c.name === name)!;
  const chat = async () => (await req('GET', '/projects/HM/chat')).json() as ChatState;
  const useSdk = (script: Script) => {
    const f = fakeSdk(script);
    (app.get(ServerRunnerService) as unknown as { loadSdk: () => Promise<SdkLike> }).loadSdk = async () => f.sdk;
    return f;
  };

  beforeAll(async () => {
    app = await createTestApp();
    cookies = await signIn(app);
    await req('POST', '/projects', { name: 'Hivemind', key: 'HM' });
    b = (await req('GET', '/projects/HM/board')).json();
  });
  afterAll(async () => {
    await app.close();
  });

  it('keeps the token write-only, encrypted and behind the login', async () => {
    const anon = await app.inject({ method: 'PUT', url: '/api/server/claude-token', payload: { token: TOKEN } });
    expect(anon.statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/api/server/claude-token' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'DELETE', url: '/api/server/claude-token' })).statusCode).toBe(401);

    expect((await req('GET', '/server/claude-token')).json()).toEqual({ present: false, updatedAt: null });
    expect((await req('PUT', '/server/claude-token', { token: 'kurz' })).statusCode).toBe(400);
    expect(
      (await req('PUT', '/server/claude-token', { token: 'mit leerzeichen drin, aber lang genug' })).statusCode,
    ).toBe(400);

    const put = await req('PUT', '/server/claude-token', { token: TOKEN });
    expect(put.statusCode).toBe(200);
    const status = put.json() as ClaudeTokenStatus;
    expect(status.present).toBe(true);
    expect(Date.parse(status.updatedAt!)).not.toBeNaN();
    expect(put.body).not.toContain(TOKEN);
    expect((await req('GET', '/server/claude-token')).body).not.toContain(TOKEN);

    const [row] = await app.get<Db>(DB).select().from(serverSettings);
    expect(row!.claudeTokenEnc).toBeTruthy();
    expect(row!.claudeTokenEnc).not.toContain(TOKEN);

    // replacing works and overwrites the single row
    expect((await req('PUT', '/server/claude-token', { token: TOKEN.replace('T', 'U') })).json().present).toBe(true);
    expect(await app.get<Db>(DB).select().from(serverSettings)).toHaveLength(1);
    await req('PUT', '/server/claude-token', { token: TOKEN });
  });

  it('server runner can only be chosen with a token, and deleting the token resets projects', async () => {
    await req('DELETE', '/server/claude-token');
    const refused = await req('PATCH', '/projects/HM', { runLocation: 'server' });
    expect(refused.statusCode).toBe(400);
    expect(refused.json().message).toMatch(/Token/);
    expect((await req('PATCH', '/projects/HM', { runLocation: 'sonstwo' })).statusCode).toBe(400);

    await req('PUT', '/server/claude-token', { token: TOKEN });
    expect((await req('PATCH', '/projects/HM', { runLocation: 'server' })).json().runLocation).toBe('server');
    expect((await req('GET', '/projects/HM/settings')).json().runLocation).toBe('server');

    expect((await req('DELETE', '/server/claude-token')).json()).toEqual({ present: false, updatedAt: null });
    expect((await req('GET', '/projects/HM/settings')).json().runLocation).toBe('local');
    await req('PUT', '/server/claude-token', { token: TOKEN });
    await req('PATCH', '/projects/HM', { runLocation: 'server' });
  });

  it('runs the orchestrator on the server with the token in the environment only and scrubs replies', async () => {
    const f = useSdk(async function* ({ tools, options }) {
      const can = options.canUseTool as (n: string, i: object) => Promise<{ behavior: string }>;
      // same policy as local runs: the orchestrator has no file access at all
      expect((await can('Read', { file_path: 'a.ts' })).behavior).toBe('deny');
      expect((await can('Bash', { command: 'ls' })).behavior).toBe('deny');
      expect(Object.keys(tools).sort()).toEqual([
        'ci_status',
        'create_tickets',
        'doc_toc',
        'expand_doc',
        'get_ticket',
        'list_attachments',
        'list_tickets',
        'run_workflow',
        'search_docs',
        'set_ticket_dependency',
        'start_agent',
        'stop_agent',
        'update_ticket',
        ...Object.keys(ORCHESTRATOR_OPS),
      ].sort());
      await tools.create_tickets!.handler({ tickets: [{ title: 'Vom Server', column: 'Rückfrage' }] });
      yield { type: 'assistant', message: { usage: { input_tokens: 7, output_tokens: 3 } } };
      yield {
        type: 'result',
        subtype: 'success',
        result: `Angelegt. (Token ${TOKEN} sollte nie auftauchen)`,
        usage: { input_tokens: 70, output_tokens: 30, cache_read_input_tokens: 5 },
      };
    });
    await req('POST', '/projects/HM/chat', { body: 'Leg ein Ticket an' });
    await until(async () => (await chat()).messages.some((m) => m.role === 'orchestrator'), 'orchestrator reply');

    const reply = (await chat()).messages.find((m) => m.role === 'orchestrator')!;
    expect(reply.body).toContain('Angelegt.');
    expect(reply.body).not.toContain(TOKEN);
    expect(JSON.stringify(await chat())).not.toContain(TOKEN);

    const env = f.seen[0]!.options!.env as Record<string, string>;
    expect(env.CLAUDE_CODE_OAUTH_TOKEN).toBe(TOKEN);
    expect(JSON.stringify({ ...f.seen[0]!.options, env: undefined })).not.toContain(TOKEN);

    const board = (await req('GET', '/projects/HM/board')).json() as Board;
    expect(board.tickets.map((t) => t.title)).toContain('Vom Server');

    // F-14: tokens of server runs are logged like local ones
    const rows = await app.get<Db>(DB).select().from(agentRuns);
    const run = rows.find((r) => r.role === 'orchestrator')!;
    expect(run).toMatchObject({
      location: 'server',
      machineId: null,
      status: 'done',
      inputTokens: 70,
      outputTokens: 30,
      cacheTokens: 5,
    });
  });

  it('runs the consultant on the server, but the developer stays queued for a local machine', async () => {
    const f = useSdk(async function* ({ tools, options }) {
      const can = options.canUseTool as (n: string, i: object) => Promise<{ behavior: string }>;
      expect((await can('Edit', { file_path: 'a.ts' })).behavior).toBe('deny'); // consultants never write
      expect((await can('mcp__board__comment', {})).behavior).toBe('allow');
      await tools.comment!.handler({ body: 'Verfeinert auf dem Server' });
      await tools.move_status!.handler({ column: 'Bereit' });
      yield { type: 'result', subtype: 'success', usage: { input_tokens: 4 } };
    });
    const created = await req('POST', '/projects/HM/tickets', { title: 'Server-Consultant', columnId: col('Neu').id });
    const key = created.json().key as string;
    await until(async () => {
      const rs = (await req('GET', `/tickets/${key}/runs`)).json() as AgentRun[];
      return rs.some((r) => r.role === 'consultant' && r.status === 'done') && rs.some((r) => r.role === 'developer');
    }, 'consultant done and developer queued');
    expect(f.seen).toHaveLength(1);
    const rs = (await req('GET', `/tickets/${key}/runs`)).json() as AgentRun[];
    expect(rs.find((r) => r.role === 'developer')!.status).toBe('queued'); // no machine, never on the server
    const rows = await app.get<Db>(DB).select().from(agentRuns);
    expect(rows.find((r) => r.role === 'developer')!.location).toBe('local');
    const detail = (await req('GET', `/tickets/${key}`)).json();
    expect(detail.comments.at(-1)).toMatchObject({ authorName: 'Consultant', body: 'Verfeinert auf dem Server' });
  });

  it('aborts with a clear error when the token cannot be decrypted, without leaking it', async () => {
    const db = app.get<Db>(DB);
    await db.update(serverSettings).set({ claudeTokenEnc: encrypt(TOKEN, 'ein-ganz-anderer-app-secret-123456789') });
    const f = useSdk(async function* () {
      yield { type: 'result', subtype: 'success', usage: {} };
    });
    const before = f.seen.length;
    await req('POST', '/projects/HM/chat', { body: 'Noch eine Frage' });
    await until(async () => {
      const rows = await db.select().from(agentRuns);
      return rows.some((r) => r.status === 'failed');
    }, 'failed run');
    const failed = (await db.select().from(agentRuns)).find((r) => r.status === 'failed')!;
    expect(failed.error).toMatch(/nicht lesbar/);
    expect(failed.error).not.toContain(TOKEN);
    expect(f.seen.length).toBe(before); // the SDK was never started
    const notes = (await req('GET', '/notifications')).json() as Notification[];
    const note = notes.find((n) => n.kind === 'failed')!;
    expect(note.title).toMatch(/nicht lesbar/);
    expect(JSON.stringify(notes)).not.toContain(TOKEN);
    expect(JSON.stringify(failed)).not.toContain(TOKEN);
  });

  it('fails a server run cleanly when no token is stored any more', async () => {
    const db = app.get<Db>(DB);
    await db.update(serverSettings).set({ claudeTokenEnc: null, claudeTokenUpdatedAt: null });
    await db.update(projects).set({ runLocation: 'server' });
    await db.delete(agentRuns);
    await req('POST', '/projects/HM/chat', { body: 'Hallo?' });
    await until(async () => (await db.select().from(agentRuns)).some((r) => r.status === 'failed'), 'failed run');
    expect((await db.select().from(agentRuns))[0]!.error).toMatch(/Kein Claude-Token/);
  });

  it('stops running server runs and recovers them after a restart', async () => {
    const db = app.get<Db>(DB);
    await req('PUT', '/server/claude-token', { token: TOKEN });
    await req('PATCH', '/projects/HM', { runLocation: 'server' });
    await db.delete(agentRuns);
    let release!: () => void;
    const hold = new Promise<void>((r) => (release = r));
    const f = useSdk(async function* ({ options }) {
      yield { type: 'assistant', message: {} };
      await hold;
      if ((options.abortController as AbortController).signal.aborted) throw new Error('aborted');
      yield { type: 'result', subtype: 'success', usage: {} };
    });
    await req('POST', '/projects/HM/chat', { body: 'Lang laufende Aufgabe' });
    await until(async () => (await db.select().from(agentRuns)).some((r) => r.status === 'running'), 'running');
    const run = (await db.select().from(agentRuns))[0]!;
    expect(run.location).toBe('server');

    const stopped = await req('POST', `/runs/${run.id}/stop`);
    expect(stopped.json().status).toBe('stopped');
    release();
    await until(() => f.seen.length === 1);
    // already gone once the run has reported back (after its last progress report)
    await until(() => app.get(ServerRunnerService).stop(run.id) === false, 'run gone');

    // restart: a "running" server run goes back to the queue
    await db.update(agentRuns).set({ status: 'running', location: 'server', machineId: null });
    await app.get(ServerRunnerService).onModuleInit();
    expect((await db.select().from(agentRuns))[0]!.status).toBe('queued');
    await app.get(QueueService).tick();
  });

  it('scrubs the token from the error of a crashed run', async () => {
    const db = app.get<Db>(DB);
    await db.delete(agentRuns);
    useSdk(async function* () {
      yield { type: 'assistant', message: {} };
      throw new Error(`spawn failed, env CLAUDE_CODE_OAUTH_TOKEN=${TOKEN}`);
    });
    await req('POST', '/projects/HM/chat', { body: 'Bitte abstürzen' });
    await until(async () => (await db.select().from(agentRuns)).some((r) => r.status === 'failed'), 'failed run');
    const failed = (await db.select().from(agentRuns)).find((r) => r.status === 'failed')!;
    expect(failed.error).toContain('[entfernt]');
    expect(JSON.stringify(failed)).not.toContain(TOKEN);
    expect(JSON.stringify(await chat())).not.toContain(TOKEN);
    expect(JSON.stringify((await req('GET', '/notifications')).json())).not.toContain(TOKEN);
  });
});

describe('childEnv', () => {
  it('passes only what the child process needs plus the token, never server secrets', () => {
    const env = childEnv('tok', {
      PATH: '/bin',
      HOME: '/root',
      APP_SECRET: 's',
      DATABASE_URL: 'd',
      NEO4J_PASSWORD: 'n',
    });
    expect(env).toEqual({ PATH: '/bin', HOME: '/root', CLAUDE_CODE_OAUTH_TOKEN: 'tok' });
    expect(childEnv('tok').CLAUDE_CODE_OAUTH_TOKEN).toBe('tok');
  });
});

describe('scrub', () => {
  it('replaces the token everywhere in a JSON value, also with special characters', () => {
    expect(scrub({ a: 'x tok y', n: [1, 'tok'] }, 'tok')).toEqual({ a: 'x [entfernt] y', n: [1, '[entfernt]'] });
    expect(scrub({ a: 'p"q\\r' }, 'p"q\\r')).toEqual({ a: '[entfernt]' });
    expect(scrub(undefined, 'tok')).toBeUndefined();
  });
});
