import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { eq, ne } from 'drizzle-orm';
import { MACHINE_TOKEN_PREFIX, type ActiveRun, type AgentRun, type BoardEvent, type RunActivity } from '@ab/shared';
import { DB, type Db } from '../db/db';
import { agentRuns, projects, runActivity } from '../db/schema';
import { createTestApp, signIn } from '../test-utils';
import { BoardService } from '../board/board.service';
import { EventsService } from '../events/events.service';
import { AgentToolsService } from './tools.service';
import { ACTIVITY_MAX_PER_RUN, RunsService } from './runs.service';
import { QueueService } from './queue.service';

/** HIVE-24: live numbers and the step-by-step log of a run. */
describe('run activity', () => {
  let app: NestFastifyApplication;
  let cookies: Record<string, string>;
  let machineId: string;
  let runId: string;
  let events: BoardEvent[];
  const req = (method: 'GET' | 'POST' | 'PATCH', url: string, payload?: object) =>
    app.inject({ method, url: `/api${url}`, payload, cookies });
  const usage = { inputTokens: 1200, outputTokens: 300, cacheTokens: 45_000 };
  const entry = (summary: string, kind: RunActivity['kind'] = 'read'): RunActivity => ({
    at: '2026-12-11T19:00:00.000Z',
    kind,
    summary,
  });
  const progress = (entries: RunActivity[], step: string | null = 'liest a.ts') =>
    app.get(AgentToolsService).handle(machineId, 'run.progress', { runId, usage, turns: 4, step, entries });

  beforeEach(async () => {
    app = await createTestApp();
    cookies = await signIn(app);
    events = [];
    app.get(EventsService).subscribe((e) => events.push(e));
    await req('POST', '/projects', { name: 'Hivemind', key: 'hm' });
    machineId = (await req('POST', '/machines', { name: 'PC', token: MACHINE_TOKEN_PREFIX + 'a'.repeat(43) })).json().id;
    await req('PATCH', '/projects/HM', { machineId, repoPath: '/repo', maxParallelAgents: 1 });
    const t = await app.get(BoardService).createTicket('HM', { title: 'Login bauen' });
    const db = app.get<Db>(DB);
    await db.delete(agentRuns); // the consultant run the board queued; we set up our own
    const [run] = await db
      .insert(agentRuns)
      .values({ ticketId: t.id, projectId: t.projectId, role: 'developer', model: 'sonnet', status: 'running', machineId, startedAt: new Date() })
      .returning();
    runId = run!.id;
  });
  afterEach(() => app.close());

  it('stores live numbers and log lines, sends them live and serves them in order', async () => {
    expect(
      await progress([
        { ...entry('liest apps/a.ts'), tool: 'Read' },
        { ...entry('Datei ok', 'result'), ok: true, detail: 'zeile 1\nzeile 2' },
        { ...entry('abgelehnt: $ rm -rf /', 'denied'), ok: false },
      ]),
    ).toEqual({ ok: true });
    const run = (await req('GET', '/tickets/HM-1/runs')).json()[0] as AgentRun;
    expect(run.live).toMatchObject({ ...usage, turns: 4, step: 'liest a.ts' });
    const log = (await req('GET', `/runs/${runId}/activity`)).json() as RunActivity[];
    expect(log.map((e) => e.summary)).toEqual(['liest apps/a.ts', 'Datei ok', 'abgelehnt: $ rm -rf /']);
    expect(log[0]).toMatchObject({ tool: 'Read' });
    expect(log[0]).not.toHaveProperty('detail');
    expect(log[1]).toMatchObject({ ok: true, detail: 'zeile 1\nzeile 2' });
    expect((await req('GET', `/runs/${runId}/activity?after=${log[1]!.id}`)).json()).toHaveLength(1);
    // HIVE-52: newest lines first window, then older ones before a known id (still oldest first)
    const tail = (await req('GET', `/runs/${runId}/activity?before=0&limit=2`)).json() as RunActivity[];
    expect(tail.map((e) => e.id)).toEqual([log[1]!.id, log[2]!.id]);
    const older = (await req('GET', `/runs/${runId}/activity?before=${log[1]!.id}&limit=5`)).json() as RunActivity[];
    expect(older.map((e) => e.id)).toEqual([log[0]!.id]);
    const live = events.find((e) => e.name === 'run.activity');
    expect(live?.data).toMatchObject({ runId, entries: [{ summary: 'liest apps/a.ts' }, {}, {}] });

    // numbers only, no new lines
    await progress([], null);
    expect(events.filter((e) => e.name === 'run.activity')).toHaveLength(1);

    // the end clears the live numbers, the totals get the final usage
    await app.get(AgentToolsService).handle(machineId, 'run.finished', { runId, status: 'done', usage });
    const done = ((await req('GET', '/tickets/HM-1/runs')).json() as AgentRun[]).find((r) => r.id === runId)!;
    expect(done.live).toBeNull();
    expect(done.cacheTokens).toBe(45_000);
    expect((await req('GET', '/runs/00000000-0000-4000-8000-000000000000/activity')).statusCode).toBe(404);
  });

  it('keeps the CodeGraph call count after the end and after a requeue (HIVE-53)', async () => {
    const tools = app.get(AgentToolsService);
    const live = async () => ((await req('GET', '/tickets/HM-1/runs')).json() as AgentRun[]).find((r) => r.id === runId)!;
    await tools.handle(machineId, 'run.progress', { runId, usage, turns: 4, step: null, entries: [], codegraphCalls: 3 });
    expect((await live()).live).toMatchObject({ codegraphCalls: 3 });

    await app.get(RunsService).requeueMachine(machineId);
    const queued = await live();
    expect(queued.status).toBe('queued');
    expect(queued.live).toMatchObject({ codegraphCalls: 3, inputTokens: 0 });

    await app.get<Db>(DB).update(agentRuns).set({ status: 'running', machineId });
    await tools.handle(machineId, 'run.finished', { runId, status: 'done', usage });
    expect((await live()).live).toMatchObject({ codegraphCalls: 3, inputTokens: 0, outputTokens: 0 });
  });

  it('keeps the last live usage when a run ends without a final number (HIVE-61)', async () => {
    const tools = app.get(AgentToolsService);
    const zero = { inputTokens: 0, outputTokens: 0, cacheTokens: 0 };
    const get = async () => ((await req('GET', '/tickets/HM-1/runs')).json() as AgentRun[]).find((r) => r.id === runId)!;
    const restart = () => app.get<Db>(DB).update(agentRuns).set({ status: 'running', machineId, live: null });

    // stopped by the user
    await progress([]);
    await app.get(RunsService).stopForTicket((await get()).ticketId!);
    expect(await get()).toMatchObject({ status: 'stopped', ...usage });

    // failed with an empty final number
    await restart();
    await app.get<Db>(DB).update(agentRuns).set({ inputTokens: 0, outputTokens: 0, cacheTokens: 0 });
    await progress([]);
    await tools.handle(machineId, 'run.finished', { runId, status: 'failed', error: 'x', usage: zero });
    expect(await get()).toMatchObject({ status: 'failed', ...usage });

    // 5h limit: requeued, usage kept
    await restart();
    await app.get<Db>(DB).update(agentRuns).set({ inputTokens: 0, outputTokens: 0, cacheTokens: 0 });
    await progress([]);
    await tools.handle(machineId, 'run.finished', { runId, status: 'limited', usage: zero });
    expect(await get()).toMatchObject({ status: 'queued', ...usage });
  });

  it('keeps at most the newest lines per run and purges old logs', async () => {
    const many = Array.from({ length: 500 }, (_, i) => entry(`zeile ${i}`));
    for (let i = 0; i < 5; i++) await progress(many);
    const db = app.get<Db>(DB);
    const rows = await db.select().from(runActivity).where(eq(runActivity.runId, runId));
    expect(rows).toHaveLength(ACTIVITY_MAX_PER_RUN);

    const runs = app.get(RunsService);
    await runs.purgeActivity();
    expect(await db.select().from(runActivity)).toHaveLength(ACTIVITY_MAX_PER_RUN); // still running
    await db.update(agentRuns).set({ status: 'done', finishedAt: new Date('2026-01-01') });
    await runs.purgeActivity(new Date('2026-03-01').getTime());
    expect(await db.select().from(runActivity)).toHaveLength(0);
  });

  it('HIVE-178: keeps the logs of the newest 5 runs per ticket', async () => {
    const db = app.get<Db>(DB);
    const [first] = await db.select().from(agentRuns);
    const ids = [first!.id];
    await db.update(agentRuns).set({ status: 'done', finishedAt: new Date(), createdAt: new Date('2026-01-01') });
    await db.insert(runActivity).values({ runId: first!.id, at: new Date(), kind: 'read', summary: 'a' });
    for (let i = 1; i < 6; i++) {
      await db.insert(agentRuns).values({
        ticketId: first!.ticketId, projectId: first!.projectId, role: 'developer', model: 'sonnet', status: 'done',
        finishedAt: new Date(), createdAt: new Date(Date.now() + i * 1000),
      });
    }
    await db.delete(agentRuns).where(ne(agentRuns.status, 'done')); // runs the board queued meanwhile
    const all = await db.select().from(agentRuns);
    for (const r of all) if (r.id !== first!.id) { ids.push(r.id); await db.insert(runActivity).values({ runId: r.id, at: new Date(), kind: 'read', summary: 'b' }); }
    await app.get(RunsService).pruneActivity(first!.ticketId!);
    const runs = (await req('GET', '/tickets/HM-1/runs')).json() as AgentRun[];
    expect(runs).toHaveLength(6);
    expect(runs.filter((r) => r.activityAvailable)).toHaveLength(5);
    expect(runs.find((r) => r.id === first!.id)!.activityAvailable).toBe(false);
    const gone = await req('GET', `/runs/${first!.id}/activity`);
    expect(gone.statusCode).toBe(404);
    expect(gone.json().message).toBe('Protokoll nicht mehr vorhanden');
    expect((await req('GET', `/runs/${ids[1]}/activity`)).statusCode).toBe(200);
  });

  it('HIVE-38: stores what the app found in agents.yaml and shows the source of every value', async () => {
    const settings = async () => (await req('GET', '/projects/HM/settings')).json().agentConfig;
    expect((await settings()).file).toBeNull();
    expect((await settings()).sources['developer.model']).toBe('default');

    const tools = app.get(AgentToolsService);
    await tools.handle(machineId, 'agents.file', { runId, status: 'ok', config: { developer: { model: 'opus', maxTurns: 9 }, baseBranch: 'main' } });
    await app.get<Db>(DB).update(projects).set({ agentConfig: { developer: { model: 'haiku' } } });
    const ok = await settings();
    expect(ok.file).toMatchObject({ status: 'ok' });
    expect(ok.effective.developer).toMatchObject({ model: 'haiku', maxTurns: 9 });
    expect(ok.effective.baseBranch).toBe('main');
    expect(ok.sources).toMatchObject({ 'developer.model': 'project', 'developer.maxTurns': 'file', baseBranch: 'file', 'reviewer.model': 'default' });

    await tools.handle(machineId, 'agents.file', { runId, status: 'invalid', error: 'agents.yaml, Zeile 4: Feld „developer.maxTurns“ ist zu klein' });
    const bad = await settings();
    expect(bad.file).toMatchObject({ status: 'invalid', error: expect.stringContaining('Zeile 4') });
    expect(bad.sources['developer.maxTurns']).toBe('default'); // an invalid file counts for nothing
    await tools.handle(machineId, 'agents.file', { runId, status: 'missing' });
    expect((await settings()).file).toMatchObject({ status: 'missing' });
    await expect(tools.handle(machineId, 'agents.file', { runId, status: 'kaputt' })).rejects.toThrow();
  });

  it('HIVE-91: edits agent settings, moves the trigger column and honours the switch', async () => {
    const first = (await req('GET', '/projects/HM/agent-settings')).json();
    expect(first.roles.developer).toMatchObject({ enabled: true, maxTurns: 80 });
    expect(first.columns.length).toBeGreaterThan(2);
    const target = first.columns.find((c: string) => c !== first.roles.reviewer.triggerColumn)!;

    const res = await req('PATCH', '/projects/HM/agent-settings', {
      roles: { reviewer: { enabled: false, maxTurns: 12, triggerColumn: target }, designer: { triggerColumn: null } },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().roles.reviewer).toMatchObject({ enabled: false, maxTurns: 12, triggerColumn: target });
    expect(res.json().roles.designer.triggerColumn).toBeNull();
    expect(res.json().roles.developer.maxTurns).toBe(80);

    const t = await app.get(BoardService).createTicket('HM', { title: 'Zweites' });
    expect(await app.get(RunsService).enqueue(t.id, 'reviewer')).toBeNull();

    expect((await req('PATCH', '/projects/HM/agent-settings', { roles: { developer: { triggerColumn: 'Gibt es nicht' } } })).statusCode).toBe(400);
    expect((await req('PATCH', '/projects/HM/agent-settings', { roles: { orchestrator: { triggerColumn: target } } })).statusCode).toBe(400);
    // HIVE-143: null for the orchestrator is a no-op
    expect((await req('PATCH', '/projects/HM/agent-settings', { roles: { orchestrator: { triggerColumn: null, maxTurns: 33 } } })).statusCode).toBe(200);
    expect((await req('PATCH', '/projects/HM/agent-settings', { roles: { consultant: { runLocation: 'server' } } })).statusCode).toBe(400);
    expect((await req('PATCH', '/projects/HM/agent-settings', { roles: { developer: { runLocation: 'server' } } })).statusCode).toBe(400);
    const loc = await req('PATCH', '/projects/HM/agent-settings', { roles: { consultant: { runLocation: 'local' } } });
    expect(loc.json().roles.consultant.runLocation).toBe('local');
    expect(loc.json().roles.orchestrator.runLocation).toBe('local');
    expect((await req('PATCH', '/projects/HM/agent-settings', { roles: { developer: { maxTurns: 0 } } })).statusCode).toBe(400);
  });

  it('lists active runs with ticket, machine and why queued ones wait', async () => {
    const board = app.get(BoardService);
    const second = await board.createTicket('HM', { title: 'Zweites' });
    const db = app.get<Db>(DB);
    await db.delete(agentRuns).where(eq(agentRuns.status, 'queued'));
    await db.insert(agentRuns).values({ ticketId: second.id, projectId: second.projectId, role: 'developer', model: 'sonnet', status: 'queued' });
    await progress([entry('liest x')]);
    const list = (await req('GET', '/runs/active')).json() as ActiveRun[];
    expect(list).toEqual([
      expect.objectContaining({ ticketKey: 'HM-1', ticketTitle: 'Login bauen', projectKey: 'HM', machineName: 'PC', waitReason: null }),
      expect.objectContaining({ ticketKey: 'HM-2', status: 'queued', machineName: null, waitReason: 'Rechner offline' }),
    ]);
    expect(list[0]!.live?.step).toBe('liest a.ts');
    expect((await req('GET', '/runs/active?project=hm')).json()).toHaveLength(2);
    expect((await req('GET', '/runs/active?project=XX')).json()).toEqual([]);
    expect(app.get(QueueService)).toBeDefined();
  });
});
