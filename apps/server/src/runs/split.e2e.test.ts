import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { MACHINE_TOKEN_PREFIX, type Board, type RunStart, type Ticket, type TicketDetail } from '@ab/shared';
import { createTestApp, signIn } from '../test-utils';
import { RunsService } from './runs.service';
import { MachinesService } from '../machines/machines.service';

const token = MACHINE_TOKEN_PREFIX + 's'.repeat(43);

type Reply = { ok: boolean; result?: unknown; error?: { message: string } };

class FakeMachine {
  starts: RunStart[] = [];
  private pending = new Map<string, (v: Reply) => void>();
  private n = 0;
  constructor(readonly ws: WebSocket) {
    ws.on('message', (raw) => {
      const msg = JSON.parse(String(raw));
      if (msg.type === 'response') this.pending.get(msg.id)?.(msg.payload);
      if (msg.type !== 'request') return;
      if (msg.payload.method === 'run.start') this.starts.push(msg.payload.params);
      ws.send(JSON.stringify({ id: msg.id, type: 'response', payload: { ok: true } }));
    });
  }
  call(method: string, params: unknown) {
    const id = `m${this.n++}`;
    return new Promise<Reply>((resolve) => {
      this.pending.set(id, resolve);
      this.ws.send(JSON.stringify({ id, type: 'request', payload: { method, params } }));
    });
  }
}

const until = async (check: () => Promise<boolean> | boolean, what: string) => {
  for (let i = 0; i < 100; i++) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`timed out: ${what}`);
};

describe('HIVE-39: split tickets into sub-tickets', () => {
  let app: NestFastifyApplication;
  let cookies: Record<string, string>;
  let machine: FakeMachine;
  let b: Board;

  const req = (method: 'GET' | 'POST' | 'PATCH', path: string, payload?: object) =>
    app.inject({ method, url: '/api' + path, cookies, payload });
  const col = (name: string) => b.columns.find((c) => c.name === name)!;
  const detail = async (key: string) => (await req('GET', `/tickets/${key}`)).json() as TicketDetail;
  const move = (key: string, column: string) =>
    req('POST', `/tickets/${key}/move`, { columnId: col(column).id, position: 0 });
  const columnOf = async (key: string) => (await detail(key)).ticket.columnId;
  const started = (role: string, key: string) =>
    machine.starts.find((s) => s.role === role && s.ticketKey === key);

  beforeAll(async () => {
    app = await createTestApp();
    await app.listen(0, '127.0.0.1');
    cookies = await signIn(app);
    await req('POST', '/projects', { name: 'Split', key: 'SP' });
    const machineId = (await req('POST', '/machines', { name: 'PC', token })).json().id;
    await req('PATCH', '/projects/SP', { machineId, repoPath: 'D:\\dev\\split', maxParallelAgents: 6 });
    b = (await req('GET', '/projects/SP/board')).json();
    const ws = new WebSocket((await app.getUrl()).replace('http', 'ws') + '/api/machines/ws', {
      headers: { authorization: `Bearer ${token}` },
    });
    await new Promise((r) => ws.once('open', r));
    machine = new FakeMachine(ws);
    await until(() => app.get(MachinesService).hub.isOnline(machineId), 'machine online');
  });
  afterAll(async () => {
    machine.ws.terminate();
    await app.close();
  });

  it('splits, validates, blocks the developer on the umbrella ticket and follows dependencies', async () => {
    await req('POST', '/projects/SP/tickets', { title: 'Großes Ticket', columnId: col('Neu').id });
    await until(() => !!started('consultant', 'SP-1'), 'consultant start');
    const run = started('consultant', 'SP-1')!.runId;
    const split = (tickets: unknown[], runId = run) => machine.call('board.split_ticket', { runId, tickets });
    const item = (title: string, extra: object = {}) => ({ title, points: 3, ...extra });

    // validation: count, cycle, self reference, unknown index
    expect((await split([item('a')])).error!.message).toMatch(/mindestens 2/);
    expect((await split(Array.from({ length: 11 }, (_, i) => item(`t${i}`)))).error!.message).toMatch(/höchstens 10/);
    expect(
      (await split([item('a', { dependsOn: [1] }), item('b', { dependsOn: [0] })])).error!.message,
    ).toMatch(/Zyklus/);
    expect((await split([item('a', { dependsOn: [0] }), item('b')])).error!.message).toMatch(/selbst/);
    expect((await split([item('a', { dependsOn: [5] }), item('b')])).error!.message).toMatch(/gibt es nicht/);
    expect((await detail('SP-1')).children ?? []).toHaveLength(0);

    const ok = await split([
      item('Schema', { description: 'Migration' }),
      item('Server', { dependsOn: [0] }),
      item('Web', { dependsOn: [1], points: 5 }),
    ]);
    expect((ok.result as { created: string[] }).created).toEqual(['SP-2', 'SP-3', 'SP-4']);
    // already split
    expect((await split([item('x'), item('y')])).error!.message).toMatch(/schon Unter-Tickets/);

    const d = await detail('SP-1');
    // SP-2 may already be picked up by the developer ("In Arbeit"); the others wait in "Bereit"
    expect(d.children!.map((c) => [c.key, c.title, c.storyPoints])).toEqual([
      ['SP-2', 'Schema', 3],
      ['SP-3', 'Server', 3],
      ['SP-4', 'Web', 5],
    ]);
    expect(d.children!.slice(1).map((c) => c.columnName)).toEqual(['Bereit', 'Bereit']);
    expect((await detail('SP-3')).parentKey).toBe('SP-1');
    // sub-tickets cannot be split again
    const sub = (await detail('SP-2')).ticket;
    expect(sub.parentId).toBe(d.ticket.id);

    // only SP-2 has no open dependency: the developer starts there, not on the others
    await until(() => !!started('developer', 'SP-2'), 'developer on SP-2');
    expect(started('developer', 'SP-3')).toBeUndefined();

    // roles: the developer does not get split_ticket
    const devRun = started('developer', 'SP-2')!.runId;
    expect((await split([item('x'), item('y')], devRun)).error!.message).toMatch(/nicht erlaubt/);

    // the umbrella ticket gets no developer
    await expect(app.get(RunsService).enqueue(d.ticket.id, 'developer')).rejects.toThrow(/Unter-Tickets aufgeteilt/);
    await move('SP-1', 'Bereit'); // the trigger is swallowed silently
    expect(started('developer', 'SP-1')).toBeUndefined();
    // and it cannot be closed by hand while sub-tickets are open
    expect((await move('SP-1', 'Fertig')).statusCode).toBe(409);

    // finishing SP-2 releases SP-3
    await move('SP-2', 'Fertig');
    await until(() => !!started('developer', 'SP-3'), 'developer on SP-3');
    expect(started('developer', 'SP-4')).toBeUndefined();

    // all done: the umbrella ticket follows into "Fertig"
    await move('SP-3', 'Fertig');
    await move('SP-4', 'Fertig');
    expect(await columnOf('SP-1')).toBe(col('Fertig').id);
    expect(((await detail('SP-1')).ticket as Ticket).doneAt).toBeTruthy();

    // one sub-ticket goes back: the umbrella ticket is open again
    await move('SP-4', 'Review');
    expect(await columnOf('SP-1')).toBe(col('In Arbeit').id);
    expect(((await detail('SP-1')).ticket as Ticket).doneAt).toBeNull();
  });

  it('dissolves the split and keeps the sub-tickets', async () => {
    const res = await req('POST', '/tickets/SP-1/unsplit');
    expect(res.statusCode).toBe(200);
    expect((res.json() as TicketDetail).children).toEqual([]);
    const sub = await detail('SP-3');
    expect(sub.parentKey).toBeNull();
    expect(sub.ticket.parentId).toBeNull();
    expect((await req('POST', '/tickets/SP-1/unsplit')).statusCode).toBe(409);
    // a normal ticket again: it can be moved to "Fertig"
    expect((await move('SP-1', 'Fertig')).statusCode).toBe(200);
  });
});
