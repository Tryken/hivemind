import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import {
  MACHINE_TOKEN_PREFIX,
  type AgentRun,
  type Board,
  type Notification,
  type QueueState,
  type RunStart,
  type TicketDetail,
} from '@ab/shared';
import { createTestApp, signIn } from '../test-utils';
import { MACHINE_OFFLINE_GRACE_MS, QueueService } from './queue.service';
import { ChatService } from './chat.service';
import { RunsService } from './runs.service';
import { RunControlService } from './run-control.service';
import { AgentToolsService } from './tools.service';
import { eq } from 'drizzle-orm';
import { DB, type Db } from '../db/db';
import { agentRuns, agents, comments, runActivity } from '../db/schema';
import { systemPromptTemplate } from './context';
import { MachinesService } from '../machines/machines.service';

const token = MACHINE_TOKEN_PREFIX + 'r'.repeat(43);

/** Stand-in for the tray app: records run.start, can call board tools. */
class FakeMachine {
  starts: RunStart[] = [];
  stops: string[] = [];
  startReply: 'ok' | 'error' | 'silent' = 'ok';
  private pending = new Map<string, (v: { ok: boolean; result?: unknown; error?: { message: string } }) => void>();
  private n = 0;
  constructor(readonly ws: WebSocket) {
    ws.on('message', (raw) => {
      const msg = JSON.parse(String(raw));
      if (msg.type === 'response') this.pending.get(msg.id)?.(msg.payload);
      if (msg.type !== 'request') return;
      if (msg.payload.method === 'run.start') {
        this.starts.push(msg.payload.params);
        if (this.startReply === 'silent') return;
        const payload =
          this.startReply === 'ok' ? { ok: true } : { ok: false, error: { code: 'x', message: 'Ordner fehlt' } };
        ws.send(JSON.stringify({ id: msg.id, type: 'response', payload }));
      }
      if (msg.payload.method === 'run.stop') {
        this.stops.push(msg.payload.params.runId);
        ws.send(JSON.stringify({ id: msg.id, type: 'response', payload: { ok: true } }));
      }
    });
  }
  call(method: string, params: unknown) {
    const id = `m${this.n++}`;
    return new Promise<{ ok: boolean; result?: unknown; error?: { message: string } }>((resolve) => {
      this.pending.set(id, resolve);
      this.ws.send(JSON.stringify({ id, type: 'request', payload: { method, params } }));
    });
  }
}

const until = async (check: () => Promise<boolean> | boolean, what = 'condition') => {
  for (let i = 0; i < 100; i++) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`timed out: ${what}`);
};

describe('agent runs, queue and board tools', () => {
  let app: NestFastifyApplication;
  let cookies: Record<string, string>;
  let machine: FakeMachine;
  let machineId: string;
  let b: Board;

  const req = (method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, payload?: object) =>
    app.inject({ method, url: '/api' + path, cookies, payload });
  const col = (name: string) => b.columns.find((c) => c.name === name)!;
  const detail = async (key: string) => (await req('GET', `/tickets/${key}`)).json() as TicketDetail;
  const runs = async (key: string) => (await req('GET', `/tickets/${key}/runs`)).json() as AgentRun[];
  const finish = (runId: string, status: string, extra: object = {}) =>
    machine.call('run.finished', {
      runId,
      status,
      usage: { inputTokens: 100, outputTokens: 20, cacheTokens: 5 },
      ...extra,
    });
  const connect = async () => {
    const ws = new WebSocket((await app.getUrl()).replace('http', 'ws') + '/api/machines/ws', {
      headers: { authorization: `Bearer ${token}` },
    });
    await new Promise((r) => ws.once('open', r));
    machine = new FakeMachine(ws);
    await until(() => app.get(MachinesService).hub.isOnline(machineId), 'machine online');
  };

  beforeAll(async () => {
    app = await createTestApp();
    await app.listen(0, '127.0.0.1');
    cookies = await signIn(app);
    await req('POST', '/projects', { name: 'Hivemind', key: 'HM' });
    machineId = (await req('POST', '/machines', { name: 'PC', token })).json().id;
    await req('PATCH', '/projects/HM', { machineId, repoPath: 'D:\\dev\\hivemind', projectDoc: '# Hivemind' });
    b = (await req('GET', '/projects/HM/board')).json();
    await connect();
  });
  afterAll(async () => {
    machine.ws.terminate();
    await app.close();
  });

  it('consultant refines via board tools, then hands over to the developer', async () => {
    await req('POST', '/projects/HM/tickets', { title: 'Token pro Story', columnId: col('Neu').id });
    await until(() => machine.starts.length === 1, 'consultant start');
    const start = machine.starts[0]!;
    expect(start).toMatchObject({ role: 'consultant', ticketKey: 'HM-1', branch: 'HM-1-token-pro-story' });
    expect(start.prompt).toContain('# Hivemind');
    expect(start.systemPrompt).toContain('Consultant');
    // HIVE-38: the app merges agents.yaml itself, so it gets the raw project override and the prompt template
    expect(start.projectConfig).toEqual({});
    expect(start.systemPromptTemplate).toContain('Consultant');
    expect((await runs('HM-1'))[0]!.status).toBe('running');

    const id = start.runId;
    expect((await machine.call('board.get_ticket', { runId: id })).result).toMatchObject({ key: 'HM-1' });
    expect((await machine.call('board.update_ticket', { runId: id, description: '- [ ] zählen' })).ok).toBe(true);
    expect((await machine.call('board.set_points', { runId: id, points: 5 })).ok).toBe(true);
    expect((await machine.call('board.comment', { runId: id, body: 'Verfeinert' })).ok).toBe(true);
    expect((await machine.call('board.move_status', { runId: id, column: 'gibt es nicht' })).error!.message).toMatch(
      /gibt es nicht/,
    );
    expect((await machine.call('board.move_status', { runId: id, column: 'bereit' })).ok).toBe(true);
    const d = await detail('HM-1');
    expect(d.ticket).toMatchObject({ storyPoints: 5, description: '- [ ] zählen', columnId: col('Bereit').id });
    expect(d.comments.at(-1)).toMatchObject({ authorName: 'Consultant', authorRole: 'consultant' });

    await finish(id, 'done');
    await until(() => machine.starts.length === 2, 'developer start');
    expect(machine.starts[1]).toMatchObject({ role: 'developer', ticketKey: 'HM-1', viewImages: false });
    const r = await runs('HM-1');
    expect(r.map((x) => [x.role, x.status])).toEqual([
      ['developer', 'running'],
      ['consultant', 'done'],
    ]);
    expect(r[1]).toMatchObject({ inputTokens: 100, outputTokens: 20, cacheTokens: 5, turns: 0 });
    expect((await detail('HM-1')).usage).toMatchObject({ tokensUsed: 120, cacheTokens: 5, turns: 0 });
    await until(async () => (await detail('HM-1')).ticket.columnId === col('In Arbeit').id, 'ticket in Arbeit');
  });

  it('developer attaches, asks, gets an answer and continues', async () => {
    const id = machine.starts[1]!.runId;
    const png = Buffer.from('fake').toString('base64');
    expect(
      (
        await machine.call('board.attach_file', {
          runId: id,
          fileName: 'shot.png',
          mimeType: 'image/png',
          dataBase64: png,
        })
      ).result,
    ).toEqual({ id: expect.any(String), fileName: 'shot.png' }); // HIVE-113: never bytes back
    const ask = await machine.call('board.ask_user', {
      runId: id,
      title: 'Wie summieren?',
      questions: [{ id: 'scope', type: 'single', label: 'Worauf?', options: [{ value: 't', label: 'Ticket' }] }],
    });
    expect(ask.ok).toBe(true);
    await finish(id, 'waiting');
    let d = await detail('HM-1');
    expect(d.ticket.columnId).toBe(col('Rückfrage / Freigabe').id);
    expect(d.ticket.systemTags).toEqual(['Rückfrage']);
    const q = d.comments.find((c) => c.question)!;
    // back to "Bereit" (starts the developer again), not to "In Arbeit" where it was
    expect(q.question).toMatchObject({ title: 'Wie summieren?', returnColumnId: col('Bereit').id });
    const bell = (await req('GET', '/notifications')).json() as Notification[];
    expect(bell.map((n) => n.kind)).toContain('question');

    const answer = await req('POST', `/tickets/HM-1/comments/${q.id}/answers`, { answers: { scope: 't' } });
    expect(answer.json().answers).toEqual({ scope: 't' });
    expect((await req('POST', `/tickets/HM-1/comments/${q.id}/answers`, { answers: {} })).statusCode).toBe(409);
    d = await detail('HM-1');
    expect(d.ticket.columnId).toBe(col('Bereit').id);
    expect(d.ticket.systemTags).toEqual([]);
    expect(d.comments.at(-1)!.body).toContain('Worauf?: Ticket');
    await until(() => machine.starts.length === 3, 'developer again');
    const r = await runs('HM-1');
    expect(r.map((x) => x.status)).toEqual(['running', 'done', 'done']);
    expect(r[1]!.finishedAt).not.toBeNull();

    // HIVE-208: "Bereit zum Testen" is not a target column of the developer (the reviewer hands over there)
    const refused = await machine.call('board.move_status', { runId: machine.starts[2]!.runId, column: 'Bereit zum Testen' });
    expect(refused.error!.message).toMatch(/nicht erlaubt/);
    await finish(machine.starts[2]!.runId, 'done');
    expect(machine.starts).toHaveLength(3);
  });

  it('HIVE-64: runs.sync names the runs the server does not know as running on the machine', async () => {
    const live = machine.starts[2]!.runId;
    const gone = machine.starts[0]!.runId;
    const r = await machine.call('runs.sync', { runIds: [live, gone, 'unbekannt'] });
    expect(r.error?.message).toBeUndefined();
    // all finished by now; nothing the server knows as running
    expect(r.result).toEqual({ stale: [live, gone, 'unbekannt'] });
    expect((await machine.call('runs.sync', { runIds: [] })).result).toEqual({ stale: [] });
    expect((await machine.call('runs.sync', {})).ok).toBe(false);
  });

  it('refuses tool calls that are malformed, unknown or for runs it does not own', async () => {
    expect((await machine.call('board.hack', {})).error!.message).toMatch(/Unbekannte Methode/);
    expect((await machine.call('board.comment', { runId: 'x' })).ok).toBe(false);
    const done = machine.starts[0]!.runId;
    expect((await machine.call('board.comment', { runId: done, body: 'zu spät' })).error!.message).toBe(
      'Lauf ist nicht aktiv',
    );
    expect(
      (await req('POST', '/tickets/HM-1/comments/00000000-0000-4000-8000-000000000000/answers', { answers: {} }))
        .statusCode,
    ).toBe(404);
  });

  it('respects the parallel limit and the project pause; manual start and stop', async () => {
    await req('POST', '/projects/HM/tickets', { title: 'Eins', columnId: col('Bereit').id });
    await req('POST', '/projects/HM/tickets', { title: 'Zwei', columnId: col('Bereit').id });
    await until(() => machine.starts.length === 4, 'one start');
    await new Promise((r) => setTimeout(r, 100));
    expect(machine.starts).toHaveLength(4); // limit 1
    const state = (await req('GET', '/queue')).json() as QueueState;
    expect(state).toMatchObject({ pausedUntil: null, queued: 1, running: 1 });
    expect(((await req('GET', '/projects/HM/runs')).json() as AgentRun[]).length).toBe(2);

    await req('PATCH', '/projects/HM', { paused: true });
    await finish(machine.starts[3]!.runId, 'failed', { error: 'Tests rot' });
    await new Promise((r) => setTimeout(r, 100));
    expect(machine.starts).toHaveLength(4); // paused project
    const kinds = ((await req('GET', '/notifications')).json() as Notification[]).map((n) => n.kind);
    expect(kinds).toContain('failed');

    // stop the queued one, then start manually again
    const queued = (await runs('HM-3'))[0]!;
    expect((await req('POST', `/runs/${queued.id}/stop`)).json().status).toBe('stopped');
    expect((await req('POST', `/runs/${queued.id}/stop`)).json().status).toBe('stopped');
    expect((await req('POST', '/tickets/HM-3/runs', { role: 'developer' })).json()).toEqual({ queued: true });
    expect((await req('POST', '/tickets/HM-3/runs', { role: 'developer' })).json()).toEqual({ queued: false, message: 'Für dieses Ticket läuft schon ein Agent.' });
    await req('PATCH', '/projects/HM', { paused: false });
    await until(() => machine.starts.length === 5, 'after unpause');
    const running = machine.starts[4]!.runId;
    expect((await req('POST', `/runs/${running}/stop`)).json().status).toBe('stopped');
    await until(() => machine.stops.includes(running), 'stop sent');
  });

  it('pauses on the 5h limit and resumes after the reset', async () => {
    const queue = app.get(QueueService);
    await req('POST', '/tickets/HM-2/runs', { role: 'developer' });
    await until(() => machine.starts.length === 6, 'start');
    const id = machine.starts[5]!.runId;
    const resetsAt = Date.now() + 2 * 60 * 60_000;
    // HIVE-51: progress is stored in live + run_log and kept across the limit pause
    expect((await runs('HM-2'))[0]!.live).toBeNull();
    expect(
      (await machine.call('board.report_progress', { runId: id, percent: 40, doing: 'Tests', next: 'Doku' })).ok,
    ).toBe(true);
    expect((await machine.call('board.report_progress', { runId: id, percent: 101, doing: 'x', next: 'y' })).ok).toBe(
      false,
    );
    const logged = await app.get<Db>(DB).select().from(runActivity).where(eq(runActivity.runId, id));
    expect(logged).toHaveLength(1);
    expect(logged[0]).toMatchObject({ kind: 'progress', summary: 'ca. 40 %: Tests', detail: 'Als Nächstes: Doku' });
    expect((await runs('HM-2'))[0]!.live?.progress).toMatchObject({ percent: 40, doing: 'Tests', next: 'Doku' });
    await finish(id, 'limited', { resetsAt });
    expect((await runs('HM-2'))[0]!.live?.progress).toMatchObject({ percent: 40, doing: 'Tests', next: 'Doku' });
    const state = (await req('GET', '/queue')).json() as QueueState;
    expect(state.pausedUntil).toBe(new Date(resetsAt).toISOString());
    expect((await runs('HM-2'))[0]!.status).toBe('queued');
    await queue.pause(resetsAt - 1000, 'limit'); // earlier reset does not shorten the pause
    expect((await queue.state()).pausedUntil).toBe(new Date(resetsAt).toISOString());
    await queue.tick();
    expect(machine.starts).toHaveLength(6);
    const kinds = ((await req('GET', '/notifications')).json() as Notification[]).map((n) => n.kind);
    expect(kinds).toContain('limit');

    // HIVE-113: a human comment "schau dir das Bild an" lets the next start of this ticket read images
    expect((await req('POST', '/tickets/HM-2/comments', { body: 'Bitte Schau dir das Bild an.' })).statusCode).toBeLessThan(300);
    (queue as unknown as { now: () => number }).now = () => resetsAt + 1;
    await queue.tick();
    await until(() => machine.starts.length === 7, 'resumed');
    expect(machine.starts[6]).toMatchObject({ ticketKey: 'HM-2', viewImages: true });
    expect((await runs('HM-2'))[0]!.live?.progress).toMatchObject({ percent: 40 });
    expect((await queue.state()).pausedUntil).toBeNull();
    // limited without reset time: default pause of an hour
    await finish(machine.starts[6]!.runId, 'limited');
    expect((await queue.state()).pausedUntil).not.toBeNull();
    (queue as unknown as { now: () => number }).now = () => Date.now() + 10 * 60 * 60_000;
    await queue.tick();
    await until(() => machine.starts.length === 8, 'resumed again');
  });

  it('requeues runs of a machine that goes offline and handles start failures', async () => {
    const queue = app.get(QueueService);
    const id = machine.starts[7]!.runId;
    machine.ws.close();
    // HIVE-223: a short drop keeps the run running; only after the grace period it goes back to the queue
    await until(async () => !app.get(MachinesService).hub.isOnline(machineId), 'offline');
    await new Promise((r) => setTimeout(r, 200));
    await queue.requeueLostMachines();
    expect((await runs('HM-2'))[0]!.status).toBe('running');
    const t0 = (queue as unknown as { now: () => number }).now();
    (queue as unknown as { now: () => number }).now = () => t0 + MACHINE_OFFLINE_GRACE_MS + 1;
    await queue.requeueLostMachines();
    await until(async () => (await runs('HM-2'))[0]!.status === 'queued', 'requeued');
    expect((await runs('HM-2'))[0]!.id).toBe(id);

    await connect();
    machine.startReply = 'error';
    await queue.tick();
    await until(async () => (await runs('HM-2'))[0]!.status === 'failed', 'failed start');
    expect((await runs('HM-2'))[0]!.error).toBe('Ordner fehlt');

    machine.startReply = 'silent';
    const hub = app.get(MachinesService).hub;
    const original = hub.call.bind(hub);
    hub.call = (m, method, params) => original(m, method, params, 20);
    const before = machine.starts.length;
    await req('POST', '/tickets/HM-2/runs', { role: 'developer' });
    await until(() => machine.starts.length > before, 'start sent');
    await until(async () => (await runs('HM-2'))[0]!.status === 'queued', 'back in queue after timeout');
    hub.call = original;
    machine.startReply = 'ok';
    await queue.tick();
    await until(async () => (await runs('HM-2'))[0]!.status === 'running', 'running after retry');
  });

  it('deleting a ticket stops its running agent', async () => {
    await finish(machine.starts.at(-1)!.runId, 'done');
    await req('POST', '/projects/HM/tickets', { title: 'Weg damit', columnId: col('Bereit').id });
    const before = machine.starts.length;
    await until(() => machine.starts.length > before, 'start');
    const runId = machine.starts.at(-1)!.runId;
    const key = machine.starts.at(-1)!.ticketKey;
    expect((await req('DELETE', `/tickets/${key}`)).statusCode).toBe(204);
    await until(() => machine.stops.includes(runId), 'stop sent');
    expect((await req('GET', `/tickets/${key}`)).statusCode).toBe(404);
  });

  it('ignores triggers without a role and tools before the module wired', async () => {
    const tools = app.get(AgentToolsService);
    await req('POST', '/projects/HM/tickets', { title: 'Ohne Agent', columnId: col('Fertig').id });
    expect(await runs('HM-5')).toEqual([]);
    await expect(
      tools.handle('nope', 'board.comment', { runId: '00000000-0000-4000-8000-000000000000', body: 'x' }),
    ).rejects.toThrow('Lauf nicht gefunden');
    expect((await req('GET', '/tickets/HM-99/runs')).statusCode).toBe(404);
  });

  it('orchestrator chat: answers, creates tickets, starts and stops agents', async () => {
    await req('PATCH', '/projects/HM', { paused: true }); // a paused project still answers in the chat
    const chat = () =>
      req('GET', '/projects/HM/chat').then(
        (r) => r.json() as { messages: { role: string; body: string }[]; busy: boolean },
      );
    const before = machine.starts.length;
    const sent = await req('POST', '/projects/HM/chat', { body: 'Mach Tickets aus: Import, Archiv' });
    expect(sent.statusCode).toBe(201);
    expect((await req('POST', '/projects/HM/chat', { body: 'und schnell bitte' })).statusCode).toBe(201);
    expect((await req('POST', '/projects/HM/chat', { body: '  ' })).statusCode).toBe(400);
    await until(() => machine.starts.slice(before).some((s) => s.role === 'orchestrator'), 'orchestrator start');
    const start = machine.starts.slice(before).find((s) => s.role === 'orchestrator')!;
    expect(start).toMatchObject({ ticketKey: '', branch: '', config: { model: 'opus' } });
    expect(start.prompt).toContain('Mach Tickets aus: Import, Archiv');
    expect(start.prompt).toContain('## Neu');
    expect(start.systemPrompt).toContain('Orchestrator');
    expect((await chat()).busy).toBe(true);

    const id = start.runId;
    const created = await machine.call('board.create_tickets', {
      runId: id,
      tickets: [
        { title: 'Import bauen', column: 'Fertig', points: 3 },
        { title: 'Archiv bauen', description: '- [ ] alt weg', column: 'gibt es nicht' },
      ],
    });
    expect((created.result as { created: string[] }).created).toEqual(['HM-6 (Fertig)', 'HM-7 (Neu)']);
    const all = (await machine.call('board.list_tickets', { runId: id })).result as { key: string }[];
    expect(all.map((t) => t.key)).toContain('HM-7');
    const done = (await machine.call('board.list_tickets', { runId: id, column: 'fertig' })).result as {
      key: string;
    }[];
    expect(done.map((t) => t.key)).toContain('HM-6');
    expect((await machine.call('board.list_tickets', { runId: id, column: 'Nirgends' })).ok).toBe(false);
    await req('PATCH', '/projects/HM', { maxParallelAgents: 3, paused: false }); // HM-7 in "Neu" may take the one slot
    expect((await machine.call('board.start_agent', { runId: id, ticket: 'HM-6', role: 'developer' })).result).toEqual({
      queued: true,
    });
    await until(async () => (await runs('HM-6'))[0]?.status === 'running', 'dev on HM-6');
    const devRun = (await runs('HM-6'))[0]!.id;
    expect((await machine.call('board.stop_agent', { runId: id, ticket: 'HM-6' })).result).toEqual({ stopped: true });
    await until(() => machine.stops.includes(devRun), 'dev stopped');
    expect((await machine.call('board.stop_agent', { runId: id, ticket: 'HM-6' })).result).toEqual({ stopped: false });
    expect((await machine.call('board.comment', { runId: id, body: 'x' })).error!.message).toMatch(/nicht erlaubt/);

    await finish(id, 'done', { reply: 'HM-6 und HM-7 angelegt.' });
    await until(async () => (await chat()).messages.some((m) => m.body === 'HM-6 und HM-7 angelegt.'), 'reply');
    // the second message was queued while the first run worked: one more run, then failure, limit, stop texts
    for (const [status, extra, text] of [
      ['failed', { error: 'kein Login' }, 'Das hat nicht geklappt: kein Login'],
      ['done', {}, 'Erledigt.'],
    ] as const) {
      await until(() => machine.starts.filter((s) => s.role === 'orchestrator').length >= 2, 'next chat run');
      const next = machine.starts.filter((s) => s.role === 'orchestrator').at(-1)!;
      await finish(next.runId, status, extra);
      await until(async () => (await chat()).messages.some((m) => m.body === text), text);
      await req('POST', '/projects/HM/chat', { body: 'noch was' });
      await until(
        () => machine.starts.filter((s) => s.role === 'orchestrator').at(-1)!.runId !== next.runId,
        'new run',
      );
    }
    const last = machine.starts.filter((s) => s.role === 'orchestrator').at(-1)!;
    await finish(last.runId, 'stopped');
    await until(async () => (await chat()).messages.some((m) => m.body === 'Abgebrochen.'), 'stopped text');
    await req('POST', '/projects/HM/chat', { body: 'und jetzt?' });
    await until(
      () => machine.starts.filter((s) => s.role === 'orchestrator').at(-1)!.runId !== last.runId,
      'limit run',
    );
    const limited = machine.starts.filter((s) => s.role === 'orchestrator').at(-1)!;
    await finish(limited.runId, 'limited', { resetsAt: Date.now() + 60_000 });
    await until(
      async () => (await chat()).messages.some((m) => m.body.startsWith('Das 5-Stunden-Limit')),
      'limit text',
    );
    expect((await chat()).busy).toBe(true); // re-queued until the reset
  });

  it('HIVE-210: the orchestrator chat is server-wide, the project is only context', async () => {
    type State = { messages: { projectId: string | null; body: string }[] };
    const named = ((await req('GET', '/projects/HM/chat')).json() as State).messages.find((m) => m.projectId)!;
    // no project named: the message is stored without project, the context project is the last one used
    const sent = await req('POST', '/orchestrator/chat', { body: 'ohne Projekt' });
    expect(sent.statusCode).toBe(201);
    expect(sent.json()).toMatchObject({ projectId: null, body: 'ohne Projekt' });
    expect(await app.get(ChatService).contextProject()).toEqual({ id: named.projectId, named: false });
    // naming a project makes it the context of that message
    const withKey = await req('POST', '/orchestrator/chat', { body: 'mit Projekt', projectKey: 'HM' });
    expect(withKey.json()).toMatchObject({ projectId: named.projectId });
    expect((await req('POST', '/orchestrator/chat', { body: 'x', projectKey: 'NOPE' })).statusCode).toBe(404);
    // every entry point shows the same chat, independent of the project in the path
    const server = (await req('GET', '/orchestrator/chat')).json() as State;
    const project = (await req('GET', '/projects/HM/chat')).json() as State;
    expect(server.messages.map((m) => m.body)).toEqual(project.messages.map((m) => m.body));
    expect(server.messages.map((m) => m.body)).toEqual(expect.arrayContaining(['ohne Projekt', 'mit Projekt']));
  });

  it('keeps ticket tools away from the orchestrator and vice versa', async () => {
    const consultant = machine.starts.find((s) => s.role !== 'orchestrator')!;
    const app2 = app.get(AgentToolsService);
    await expect(
      app2.handle(machineId, 'board.create_tickets', { runId: consultant.runId, tickets: [{ title: 'x' }] }),
    ).rejects.toThrow();
  });

  it('starts no run for a ticket created in "In Arbeit" and moved to "Bereit zum Testen" (HIVE-44)', async () => {
    const before = machine.starts.length;
    const created = (await req('POST', '/projects/HM/tickets', { title: 'Geist', columnId: col('In Arbeit').id })).json();
    await req('POST', `/tickets/${created.key}/move`, { columnId: col('Bereit zum Testen').id, position: 0 });
    await new Promise((r) => setTimeout(r, 300));
    expect(await runs(created.key)).toEqual([]);
    expect(machine.starts.length).toBe(before);
  });

  it('"Alle anhalten" stops with a checkpoint, keeps runs stopped and "Fortsetzen" requeues them (HIVE-59)', async () => {
    // earlier tests leave runs behind: close them and lift the limit so the new run can start
    (app.get(QueueService) as unknown as { pausedUntil: number | null }).pausedUntil = null; // 5h pause of an earlier test
    await app.get(RunControlService).pauseProject('HM', 100);
    await req('PATCH', '/projects/HM', { paused: false, maxParallelAgents: 8 });
    const created = (await req('POST', '/projects/HM/tickets', { title: 'Anhalten', columnId: col('Bereit').id })).json();
    const before = machine.starts.length;
    await app.get(QueueService).tick();
    await until(async () => (await runs(created.key))[0]?.status === 'running', 'run started');
    const run =(await runs(created.key))[0]!;
    expect(machine.starts.length).toBeGreaterThan(before - 1);

    const stopsBefore = machine.stops.length;
    const running = ((await req('GET', '/runs/active')).json() as { id: string; status: string }[]).filter(
      (r) => r.status === 'running',
    );
    const pausing = req('POST', '/projects/HM/pause-all');
    await until(() => running.every((r) => machine.stops.slice(stopsBefore).includes(r.id)), 'stop sent');
    // the app makes its checkpoint, then reports every stopped run
    for (const r of running)
      await finish(r.id, 'stopped', { checkpoint: { files: ['a.ts'], pushed: true, lastStep: 'Edit a.ts' } });
    const res = (await pausing).json();
    expect(res.paused).toBe(true);
    expect(res.stopped).toBeGreaterThanOrEqual(1);

    const project = (await req('GET', '/projects/HM/board')).json().project;
    expect(project.paused).toBe(true);
    expect(project.pausedAt).toEqual(expect.any(String));
    const stopped = (await runs(created.key))[0]!;
    expect(stopped).toMatchObject({ status: 'stopped', error: 'Angehalten' });
    expect(stopped.finishedAt).toEqual(expect.any(String));
    const handover = (await detail(created.key)).comments.filter((c) => c.body.startsWith('Übergabe:'));
    expect(handover.length).toBe(1);
    expect(handover[0]!.body).toContain('a.ts');
    expect(run.id).toBe(running.find((r) => r.id === run.id)?.id);
    const startsWhilePaused = machine.starts.length;

    // nothing starts while paused; a second call is harmless
    expect((await req('POST', '/projects/HM/pause-all')).json().stopped).toBe(0);
    await new Promise((r) => setTimeout(r, 100));
    expect(machine.starts.length).toBe(startsWhilePaused);

    const resumed = (await req('POST', '/projects/HM/resume-all')).json();
    expect(resumed).toMatchObject({ paused: false });
    expect(resumed.resumed).toBeGreaterThanOrEqual(1);
    await until(() => machine.starts.length > startsWhilePaused, 'resumed run starts');
    expect((await runs(created.key))[0]!.status).toBe('running');
    expect((await req('GET', '/projects/HM/board')).json().project.pausedAt).toBeNull();
    // resuming again queues nothing twice
    expect((await req('POST', '/projects/HM/resume-all')).json().resumed).toBe(0);
  });

  it('"Alle anhalten" closes a run that does not report back in time', async () => {
    const control = app.get(RunControlService);
    const key = (await req('POST', '/projects/HM/tickets', { title: 'Haengt', columnId: col('Bereit').id })).json().key;
    await until(async () => (await runs(key))[0]?.status === 'running', 'run started');
    const res = await control.pauseProject('HM', 150);
    expect(res.stopped).toBeGreaterThanOrEqual(1);
    expect((await runs(key))[0]).toMatchObject({ status: 'stopped', error: 'Angehalten' });
    await control.resumeProject('HM');
  });

  it('HIVE-25: budget stop asks, continues with more budget or aborts without a new run', async () => {
    // earlier tests left a 5h pause behind: jump past it
    (app.get(QueueService) as unknown as { now: () => number }).now = () => Date.now() + 100 * 60 * 60_000;
    await app.get(QueueService).tick();
    const before = machine.starts.length;
    const created = (
      await req('POST', '/projects/HM/tickets', { title: 'Teuer', columnId: col('Bereit').id, storyPoints: 1 })
    ).json();
    await until(() => machine.starts.length === before + 1, 'developer start');
    const first = machine.starts[before]!;
    expect(first.budget).toBe(40_000); // 1 point × rule of thumb

    await finish(first.runId, 'budget', {
      budget: 40_000,
      error: 'Token-Budget: 80000 Token verbraucht',
      usage: { inputTokens: 70_000, outputTokens: 10_000, cacheTokens: 0 },
      checkpoint: { files: ['a.ts'], pushed: true, commit: 'abc', lastStep: 'Edit a.ts' },
    });
    expect((await runs(created.key))[0]!.status).toBe('waiting');
    let d = await detail(created.key);
    expect(d.ticket.columnId).toBe(col('Rückfrage / Freigabe').id);
    const q =d.comments.find((c) => c.question)!;
    expect(q.question!.questions[0]!.options!.map((o) => o.value)).toEqual([
      'budget:60000',
      'budget:80000',
      'budget:120000',
      'abort',
    ]);
    expect(d.comments.some((c) => c.body.includes('Token-Budgets gestoppt'))).toBe(true);
    // no answer: nothing starts by itself
    await new Promise((r) => setTimeout(r, 300));
    expect(machine.starts).toHaveLength(before + 1);

    await req('POST', `/tickets/${created.key}/comments/${q.id}/answers`, {
      answers: { budget_decision: 'budget:80000' },
    });
    await until(() => machine.starts.length === before + 2, 'resumed run');
    const second = machine.starts[before + 1]!;
    expect(second.budget).toBe(80_000);

    await finish(second.runId, 'budget', { budget: 80_000, error: 'Token-Budget' });
    d = await detail(created.key);
    const q2 = d.comments.filter((c) => c.question).at(-1)!;
    await req('POST', `/tickets/${created.key}/comments/${q2.id}/answers`, { answers: { budget_decision: 'abort' } });
    await new Promise((r) => setTimeout(r, 300));
    expect(machine.starts).toHaveLength(before + 2);
    expect((await runs(created.key))[0]!.status).toBe('stopped');
    d = await detail(created.key);
    expect(d.ticket.columnId).toBe(col('Rückfrage / Freigabe').id);
    expect(d.comments.at(-1)!.body).toContain('Abgebrochen');
  });

  it('HIVE-29: enqueue stores the model of the story point tier and the run start uses it', async () => {
    await req('PATCH', '/projects/HM', { maxParallelAgents: 8 });
    const settings = {
      consultant: { model: 'haiku', modelTiers: [] },
      developer: { model: 'sonnet', modelTiers: [{ minPoints: 8, model: 'opus' }] },
      reviewer: { model: 'sonnet', modelTiers: [] },
      designer: { model: 'sonnet', modelTiers: [] },
    };
    expect((await req('PATCH', '/projects/HM/model-settings', settings)).statusCode).toBe(200);
    expect((await req('GET', '/projects/HM/model-settings')).json()).toEqual(settings);
    // duplicate or unknown thresholds are refused
    const bad = { ...settings, developer: { model: 'sonnet', modelTiers: [{ minPoints: 4, model: 'opus' }] } };
    expect((await req('PATCH', '/projects/HM/model-settings', bad)).statusCode).toBe(400);

    const before = machine.starts.length;
    const big = (
      await req('POST', '/projects/HM/tickets', { title: 'Gross', columnId: col('Bereit').id, storyPoints: 8 })
    ).json();
    await until(() => machine.starts.length === before + 1, 'tiered developer start');
    expect(machine.starts[before]).toMatchObject({ ticketKey: big.key, config: { model: 'opus' } });
    expect((await runs(big.key))[0]!.model).toBe('opus');

    const small = (
      await req('POST', '/projects/HM/tickets', { title: 'Klein', columnId: col('Bereit').id, storyPoints: 5 })
    ).json();
    await until(() => machine.starts.length === before + 2, 'default developer start');
    expect(machine.starts[before + 1]).toMatchObject({ ticketKey: small.key, config: { model: 'sonnet' } });
    expect((await runs(small.key))[0]!.model).toBe('sonnet');

    const none = (await req('POST', '/projects/HM/tickets', { title: 'Offen', columnId: col('Bereit').id })).json();
    await until(async () => (await runs(none.key)).length === 1, 'run without points');
    expect((await runs(none.key))[0]!.model).toBe('sonnet');
  });

  it('HIVE-210: the model rule of the library agent decides per story points', async () => {
    const db = app.get<Db>(DB);
    const [agent] = await db
      .insert(agents)
      .values({
        name: 'Regel-Entwickler',
        builtinRole: 'developer',
        basePrompt: 'x',
        modelRule: { model: 'agent-base', modelTiers: [{ minPoints: 5, model: 'agent-big' }] },
        permissions: { tools: [], commands: [], maxTurns: 10, maxTokensPerTicket: 0 },
      })
      .returning();
    try {
      const big = (await req('POST', '/projects/HM/tickets', { title: 'Regel gross', columnId: col('Bereit').id, storyPoints: 5 })).json();
      await until(async () => (await runs(big.key)).length === 1, 'run with agent rule');
      expect((await runs(big.key))[0]!.model).toBe('agent-big');
      const small = (await req('POST', '/projects/HM/tickets', { title: 'Regel klein', columnId: col('Bereit').id, storyPoints: 2 })).json();
      await until(async () => (await runs(small.key)).length === 1, 'run with agent default');
      expect((await runs(small.key))[0]!.model).toBe('agent-base');
      for (const k of [big.key, small.key]) await finish((await runs(k))[0]!.id, 'failed', { error: 'ende' });
    } finally {
      await db.delete(agents).where(eq(agents.id, agent!.id));
    }
  });

  it('HIVE-210: the orchestrator prompt is server-wide and never changes the tools', async () => {
    expect((await req('GET', '/orchestrator/settings')).json()).toEqual({ prompt: '' });
    expect((await req('PUT', '/orchestrator/settings', { prompt: 'Antworte knapp' })).json()).toEqual({ prompt: 'Antworte knapp' });
    expect((await req('GET', '/orchestrator/settings')).json()).toEqual({ prompt: 'Antworte knapp' });
    expect((await req('PUT', '/orchestrator/settings', { prompt: 1 })).statusCode).toBe(400);
    const tools = systemPromptTemplate('orchestrator');
    expect(tools).toContain('create_tickets');
    expect(tools).not.toContain('Antworte knapp');
    await req('PUT', '/orchestrator/settings', { prompt: '' });
  });

  it('HIVE-81: a normal answer and a "Nur dieses Mal" approval both start the next run', async () => {
    const ask = async (key: string, runId: string, permission: boolean) => {
      expect(
        (
          await machine.call(permission ? 'board.request_permission' : 'board.ask_user', {
            runId,
            ...(permission
              ? { command: 'pnpm --filter @ab/web add mermaid', reason: 'Diagramme' }
              : {
                  title: 'Frage?',
                  questions: [{ id: 'a', type: 'single', label: 'Q', options: [{ value: 'x', label: 'X' }] }],
                }),
          })
        ).ok,
      ).toBe(true);
      await finish(runId, 'waiting');
      return (await detail(key)).comments.find((c) => c.question && !c.answers)!;
    };
    for (const permission of [false, true]) {
      const t = (await req('POST', '/projects/HM/tickets', { title: `Antwort ${permission}`, columnId: col('Bereit').id })).json();
      await until(async () => (await runs(t.key)).some((r) => r.status === 'running'), 'developer running');
      const first = (await runs(t.key))[0]!;
      const q = await ask(t.key, first.id, permission);
      const before = machine.starts.length;
      const answers = permission ? { decision: 'once' } : { a: 'x' };
      expect((await req('POST', `/tickets/${t.key}/comments/${q.id}/answers`, { answers })).statusCode).toBe(201);
      await until(() => machine.starts.length === before + 1, 'run continues after the answer');
      expect((await runs(t.key))[0]!.status).toBe('running');
      // HIVE-90: the new run gets the one-time approved command (also as separate field, it survives the agents.yaml merge)
      if (permission) {
        const start = machine.starts.at(-1) as { runId: string; config: { commands: string[] }; onceCommands?: string[] };
        expect(start.onceCommands).toEqual(['pnpm --filter @ab/web add mermaid']);
        expect(start.config.commands).toContain('pnpm --filter @ab/web add mermaid');
        // HIVE-90: the grant is used up by that run; the next run of the ticket must ask again
        await finish(start.runId, 'done');
        const after = machine.starts.length;
        await req('POST', `/tickets/${t.key}/runs`, { role: 'developer' });
        await until(() => machine.starts.length === after + 1, 'further run');
        const again = machine.starts.at(-1) as { config: { commands: string[] }; onceCommands?: string[] };
        expect(again.onceCommands).toEqual([]);
        expect(again.config.commands).not.toContain('pnpm --filter @ab/web add mermaid');
      }
    }
  });

  describe('HIVE-253: Orchestrator als Freigabe-Stufe', () => {
    const begin = async (title: string) => {
      for (const r of await app.get<Db>(DB).select().from(agentRuns).where(eq(agentRuns.status, 'running'))) await finish(r.id, 'done');
      await req('PATCH', '/projects/HM', { maxParallelAgents: 8, paused: false });
      const t = (await req('POST', '/projects/HM/tickets', { title, columnId: col('Bereit').id })).json();
      await until(async () => (await runs(t.key)).some((r) => r.status === 'running'), 'developer running');
      return { t, run: (await runs(t.key))[0]! };
    };
    const ask = (runId: string, command: string) => machine.call('board.request_permission', { runId, command, reason: 'Konflikt lösen' });

    it('Standard: Einstellung ist an und lässt sich umschalten', async () => {
      expect((await req('GET', '/projects/HM/settings')).json().orchestratorApproval).toBe(true);
      expect((await req('PATCH', '/projects/HM', { orchestratorApproval: false })).json().orchestratorApproval).toBe(false);
      expect((await req('GET', '/projects/HM/settings')).json().orchestratorApproval).toBe(false);
      await req('PATCH', '/projects/HM', { orchestratorApproval: true });
    });

    it('harmloser Befehl: der Orchestrator gibt „Nur dieses Mal“ frei und kommentiert', async () => {
      const { t, run } = await begin('Orchestrator Ja');
      const before = machine.starts.length;
      const cmd = 'git add apps/web/e2e/__screenshots__/linux/a.png';
      expect((await ask(run.id, cmd)).ok).toBe(true);
      await finish(run.id, 'waiting');
      await until(async () => (await detail(t.key)).comments.some((x) => x.authorName === 'Orchestrator'), 'orchestrator answered');
      await until(() => machine.starts.length > before, 'run continues after orchestrator approval');
      const d = await detail(t.key);
      const c = d.comments.find((x) => x.authorName === 'Orchestrator' && x.body.includes('Ja.'));
      expect(c?.body).toContain(cmd);
      expect(d.comments.find((x) => x.question?.permission)?.answers).toMatchObject({ decision: 'once' });
      const ids = (await runs(t.key)).map((r) => r.id);
      const mine = (machine.starts as { runId: string; onceCommands?: string[] }[]).filter((s) => ids.includes(s.runId));
      expect(mine.at(-1)?.onceCommands).toEqual([cmd]);
      expect(mine).toHaveLength(2);
    });

    it('Sperrliste: geht an Sven, Kommentar mit Nein, offene Rückfrage', async () => {
      const { t, run } = await begin('Orchestrator Nein');
      expect((await ask(run.id, 'git clean -fd')).ok).toBe(true);
      const d = await detail(t.key);
      expect(d.comments.some((x) => x.authorName === 'Orchestrator' && x.body.includes('Nein') && x.body.includes('git clean -fd'))).toBe(true);
      expect(d.comments.find((x) => x.question?.permission && !x.answers)).toBeDefined();
    });

    it('abgeschaltet: jede Freigabe geht direkt an Sven', async () => {
      await req('PATCH', '/projects/HM', { orchestratorApproval: false });
      const { t, run } = await begin('Orchestrator aus');
      expect((await ask(run.id, 'git status')).ok).toBe(true);
      const d = await detail(t.key);
      expect(d.comments.some((x) => x.authorName === 'Orchestrator')).toBe(false);
      expect(d.comments.find((x) => x.question?.permission && !x.answers)).toBeDefined();
      await req('PATCH', '/projects/HM', { orchestratorApproval: true });
    });
  });

  it('HIVE-81: the watchdog requeues a waiting run without an open question', async () => {
    // free the slots held by runs of earlier tests
    for (const r of await app.get<Db>(DB).select().from(agentRuns).where(eq(agentRuns.status, 'running'))) await finish(r.id, 'done');
    await req('PATCH', '/projects/HM', { maxParallelAgents: 8, paused: false });
    const t = (await req('POST', '/projects/HM/tickets', { title: 'Verwaist', columnId: col('Bereit').id })).json();
    await until(async () => (await runs(t.key)).some((r) => r.status === 'running'), 'developer running');
    const run = (await runs(t.key))[0]!;
    await finish(run.id, 'waiting');
    expect((await runs(t.key))[0]!.status).toBe('waiting');
    const queue = app.get(QueueService);
    const before = machine.starts.length;
    const db = app.get<Db>(DB);
    const base = { ticketId: run.ticketId!, authorRole: 'developer' as const, authorName: 'x', body: 'Frage', question: { title: 'F', questions: [] } };
    // a budget stop answered by the user waits on purpose: never requeued
    const [budget] = await db.insert(comments).values({ ...base, answers: { budget_decision: 'abort' } }).returning();
    expect(await app.get(RunsService).requeueStalledWaiting(0)).toHaveLength(0);
    await db.delete(comments).where(eq(comments.id, budget!.id));
    // no answered question at all: not requeued either
    expect(await app.get(RunsService).requeueStalledWaiting(0)).toHaveLength(0);
    await db.insert(comments).values({ ...base, answers: { a: 'x' } });
    expect(await app.get(RunsService).requeueStalledWaiting(60_000)).toHaveLength(0);
    expect(await app.get(RunsService).requeueStalledWaiting(0)).toHaveLength(1);
    await queue.tick();
    await until(() => machine.starts.length === before + 1, 'run restarted');
    const latest = (await runs(t.key))[0]!;
    const log = await app.get<Db>(DB).select().from(runActivity).where(eq(runActivity.runId, latest.id));
    expect(log.some((l) => l.tool === 'watchdog')).toBe(true);
  });

  describe('HIVE-251: orphaned questions', () => {
    const ask = (runId: string, title: string) =>
      machine.call('board.ask_user', {
        runId,
        title,
        questions: [{ id: 'a', type: 'single', label: 'Q', options: [{ value: 'x', label: 'X' }] }],
      });
    const start = async (title: string) => {
      for (const r of await app.get<Db>(DB).select().from(agentRuns).where(eq(agentRuns.status, 'running'))) await finish(r.id, 'done');
      await req('PATCH', '/projects/HM', { maxParallelAgents: 8, paused: false });
      const t = (await req('POST', '/projects/HM/tickets', { title, columnId: col('Bereit').id })).json();
      await until(async () => (await runs(t.key)).some((r) => r.status === 'running'), 'developer running');
      return { t, run: (await runs(t.key))[0]! };
    };

    it('a ticket with an open question keeps its column and starts no other role', async () => {
      const { t, run } = await start('Offene Frage');
      await ask(run.id, 'Frage?');
      const moved = await machine.call('board.move_status', { runId: run.id, column: 'Design' });
      expect(moved.ok).toBe(false);
      expect(moved.error?.message).toContain('offene Rückfrage');
      expect((await detail(t.key)).ticket.columnId).toBe(col('Rückfrage / Freigabe').id);
      const before = machine.starts.length;
      await finish(run.id, 'done');
      // a human moving the ticket to "Design" must not start the designer either
      await req('PATCH', `/tickets/${t.key}`, { columnId: col('Design').id });
      await new Promise((r) => setTimeout(r, 200));
      expect(machine.starts.length).toBe(before);
      expect((await runs(t.key)).some((r) => r.role === 'designer')).toBe(false);
    });

    it('a new question replaces the old one; answering the old one names reason and next step', async () => {
      const { t, run } = await start('Zwei Fragen');
      await ask(run.id, 'Erste?');
      await ask(run.id, 'Zweite?');
      await finish(run.id, 'waiting');
      const qs = (await detail(t.key)).comments.filter((c) => c.question);
      expect(qs).toHaveLength(2);
      expect(qs.filter((c) => !c.answers)).toHaveLength(1);
      expect(qs[0]!.answers).toEqual({ expired: 'superseded' });
      const res = await req('POST', `/tickets/${t.key}/comments/${qs[0]!.id}/answers`, { answers: { a: 'x' } });
      expect(res.statusCode).toBe(409);
      expect(res.json().message).toBe(
        'Diese Rückfrage ist verfallen. Der Agent hat inzwischen eine neuere Rückfrage gestellt. Schreibe deine Antwort als Kommentar ans Ticket und starte den Agenten neu oder verschiebe das Ticket in seine Spalte.',
      );
    });

    it('a question expires when its run fails', async () => {
      const { t, run } = await start('Lauf scheitert');
      await ask(run.id, 'Frage?');
      await finish(run.id, 'failed', { error: 'x' });
      const q = (await detail(t.key)).comments.find((c) => c.question)!;
      expect(q.answers).toEqual({ expired: 'run_ended' });
      const res = await req('POST', `/tickets/${t.key}/comments/${q.id}/answers`, { answers: { a: 'x' } });
      expect(res.statusCode).toBe(409);
      expect(res.json().message).toBe(
        'Diese Rückfrage ist verfallen. Der Lauf, der die Frage gestellt hat, ist beendet. Schreibe deine Antwort als Kommentar ans Ticket und starte den Agenten neu oder verschiebe das Ticket in seine Spalte.',
      );
    });

    it('reviewer and designer prompts resolve PNG conflicts without asking', () => {
      const p = systemPromptTemplate('designer', 'HIVE-1-x');
      expect(p).toContain('apps/web/e2e/__screenshots__/**');
      expect(p).toMatch(/never ask the human|never a question to the human/);
    });

    it('reviewer prompt says dev is already merged by the app (HIVE-254)', () => {
      const p = systemPromptTemplate('reviewer', 'HIVE-1-x');
      expect(p).toContain('is already merged into the ticket branch by the app');
      expect(p).not.toContain('PNG conflicts');
    });
  });
});
