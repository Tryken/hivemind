import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { BOARD_PAGE_SIZE, type Board, type BoardEvent, type Project, type Ticket } from '@ab/shared';
import { DB, type Db } from '../db/db';
import { machines, tickets } from '../db/schema';
import { createTestApp, sessionCookie } from '../test-utils';
import { EventsService } from '../events/events.service';
import { BoardService } from './board.service';

describe('board api', () => {
  let app: NestFastifyApplication;
  let cookies: Record<string, string>;
  let events: BoardEvent[];

  const call = async (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, body?: unknown) =>
    app.inject({ method, url: `/api${url}`, payload: body as object, cookies });
  const json = async <T>(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, body?: unknown): Promise<T> => {
    const res = await call(method, url, body);
    expect(res.statusCode, res.body).toBeLessThan(300);
    return res.json() as T;
  };
  const board = () => json<Board>('GET', '/projects/COZY/board');
  const order = (b: Board, columnId: string) =>
    b.tickets
      .filter((t) => t.columnId === columnId)
      .sort((a, z) => a.position - z.position)
      .map((t) => t.key);

  beforeEach(async () => {
    app = await createTestApp();
    const setup = await app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      payload: { username: 'sven', password: 'a-long-test-passphrase' },
    });
    cookies = sessionCookie(setup);
    events = [];
    app.get(EventsService).subscribe((e) => events.push(e));
    await json('POST', '/projects', { name: 'Cozy Business', key: 'cozy' });
  });
  afterEach(() => app.close());

  it('pages long columns: first page in the board, rest via "Mehr laden"', async () => {
    const b = await board();
    const done = b.columns.at(-1)!;
    const db = app.get<Db>(DB);
    await db.insert(tickets).values(
      Array.from({ length: BOARD_PAGE_SIZE + 5 }, (_, i) => ({
        projectId: b.project.id,
        columnId: done.id,
        number: 1000 + i,
        title: `Alt ${i}`,
        position: i,
      })),
    );
    const big = await board();
    expect(big.tickets.filter((t) => t.columnId === done.id)).toHaveLength(BOARD_PAGE_SIZE);
    expect(big.hidden).toEqual({ [done.id]: 5 });
    const more = await json<Ticket[]>('GET', `/columns/${done.id}/tickets?offset=${BOARD_PAGE_SIZE}`);
    expect(more.map((t) => t.position)).toEqual([100, 101, 102, 103, 104]);
    expect(more[0]!.key).toBe('COZY-1100');
    expect(await json<Ticket[]>('GET', `/columns/${done.id}/tickets?offset=abc`)).toHaveLength(BOARD_PAGE_SIZE);
    expect((await call('GET', '/columns/00000000-0000-4000-8000-000000000000/tickets')).statusCode).toBe(404);
    expect((await call('GET', '/columns/nope/tickets')).statusCode).toBe(400);
  });

  it('requires a session', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/projects' })).statusCode).toBe(401);
  });

  it('creates projects with the default columns and unique keys', async () => {
    expect(await json('GET', '/projects')).toMatchObject([{ key: 'COZY', name: 'Cozy Business', paused: false }]);
    const b = await board();
    expect(b.columns.map((c) => c.name)).toEqual([
      'Backlog',
      'Neu',
      'Rückfrage / Freigabe',
      'Design',
      'Freigabe',
      'Bereit',
      'In Arbeit',
      'Review',
      'Bereit zum Testen',
      'Fertig',
    ]);
    expect(b.columns[1]!.triggerRole).toBe('consultant');
    expect(b.columns.find((c) => c.name === 'Design')!.triggerRole).toBe('designer');
    expect(b.columns.find((c) => c.name === 'Freigabe')!.triggerRole).toBeNull();
    expect((await call('POST', '/projects', { name: 'Again', key: 'COZY' })).statusCode).toBe(409);
    expect((await call('GET', '/projects/NOPE/board')).statusCode).toBe(404);
    expect(events.map((e) => e.name)).toContain('project.upserted');
  });

  it('creates a project with machine, repo and limit; rejects revoked machines and duplicate keys', async () => {
    const db = app.get<Db>(DB);
    const [m] = await db.insert(machines).values({ name: 'PC', tokenHash: 'h1' }).returning();
    const [old] = await db
      .insert(machines)
      .values({ name: 'Alt', tokenHash: 'h2', revokedAt: new Date() })
      .returning();
    const p = await json<Project>('POST', '/projects', {
      name: 'Wizard',
      key: 'wiz',
      machineId: m!.id,
      repoPath: 'D:/repo',
      repoUrl: 'https://example.com/r.git',
      maxParallelAgents: 3,
    });
    expect(p).toMatchObject({ key: 'WIZ', machineId: m!.id, repoPath: 'D:/repo', maxParallelAgents: 3 });
    const dup = await call('POST', '/projects', { name: 'Zwei', key: 'WIZ', machineId: m!.id });
    expect(dup.statusCode).toBe(409);
    const revoked = await call('POST', '/projects', { name: 'Drei', key: 'DRE', machineId: old!.id });
    expect(revoked.statusCode).toBe(400);
    expect((await call('GET', '/projects/DRE/board')).statusCode).toBe(404);
    expect((await call('POST', '/projects', { name: 'Vier', key: 'VIE', maxParallelAgents: 0 })).statusCode).toBe(400);
  });

  it('creates tickets with running numbers, appended to the first column', async () => {
    const a = await json<Ticket>('POST', '/projects/COZY/tickets', { title: 'Inventar speichern' });
    const b = await json<Ticket>('POST', '/projects/COZY/tickets', { title: 'Shop-UI', storyPoints: 5, priority: 1 });
    expect([a.key, a.position, b.key, b.position]).toEqual(['COZY-1', 0, 'COZY-2', 1]);
    expect(b).toMatchObject({ storyPoints: 5, priority: 1, commentCount: 0, description: '' });
    const cols = (await board()).columns;
    const c = await json<Ticket>('POST', '/projects/COZY/tickets', { title: 'Bereit', columnId: cols[2]!.id });
    expect(c.columnId).toBe(cols[2]!.id);
    expect((await call('POST', '/projects/COZY/tickets', { title: '' })).statusCode).toBe(400);
  });

  it('defaults to story, templates bugs and updates the type (HIVE-30)', async () => {
    const story = await json<Ticket>('POST', '/projects/COZY/tickets', { title: 'S' });
    expect(story.type).toBe('story');
    expect(story.description).toBe('');
    const bug = await json<Ticket>('POST', '/projects/COZY/tickets', { title: 'B', type: 'bug' });
    expect(bug.type).toBe('bug');
    expect(bug.description).toContain('## Schritte zum Nachstellen');
    const own = await json<Ticket>('POST', '/projects/COZY/tickets', { title: 'O', type: 'bug', description: 'Mein Text' });
    expect(own.description).toBe('Mein Text');
    const changed = await json<Ticket>('PATCH', '/tickets/COZY-1', { type: 'bug' });
    expect(changed.type).toBe('bug');
    expect(changed.description).toContain('## Erwartet');
    const keep = await json<Ticket>('PATCH', '/tickets/COZY-3', { type: 'story' });
    expect(keep).toMatchObject({ type: 'story', description: 'Mein Text' });
    expect((await call('PATCH', '/tickets/COZY-1', { type: 'epic' })).statusCode).toBe(400);
  });

  it('refuses a column of another project', async () => {
    await json('POST', '/projects', { name: 'Other', key: 'OTHER' });
    const foreign = (await json<Board>('GET', '/projects/OTHER/board')).columns[0]!.id;
    expect((await call('POST', '/projects/COZY/tickets', { title: 'x', columnId: foreign })).statusCode).toBe(404);
    await json('POST', '/projects/COZY/tickets', { title: 'x' });
    expect((await call('POST', '/tickets/COZY-1/move', { columnId: foreign, position: 0 })).statusCode).toBe(404);
  });

  it('updates, reads and deletes tickets', async () => {
    await json('POST', '/projects/COZY/tickets', { title: 'Alt' });
    await json('POST', '/projects/COZY/tickets', { title: 'Zwei' });
    const updated = await json<Ticket>('PATCH', '/tickets/cozy-1', {
      title: 'Neu',
      description: '## Ziel',
      assignedRole: 'developer',
    });
    expect(updated).toMatchObject({ title: 'Neu', description: '## Ziel', assignedRole: 'developer' });
    expect((await json<{ ticket: Ticket }>('GET', '/tickets/COZY-1')).ticket.title).toBe('Neu');
    expect((await call('PATCH', '/tickets/COZY-1', {})).statusCode).toBe(400);
    expect((await call('GET', '/tickets/COZY-99')).statusCode).toBe(404);
    expect((await call('GET', '/tickets/garbage')).statusCode).toBe(404);
    expect((await call('DELETE', '/tickets/COZY-1')).statusCode).toBe(204);
    const b = await board();
    expect(b.tickets.map((t) => [t.key, t.position])).toEqual([['COZY-2', 0]]);
    expect(events.at(-1)).toMatchObject({ name: 'ticket.deleted' });
  });

  it('validates and normalises tags; system tags cannot be set through the API', async () => {
    await json('POST', '/projects/COZY/tickets', { title: 'A' });
    const t = await json<Ticket>('PATCH', '/tickets/COZY-1', { tags: [' UI ', 'ui', 'Bug fix'] });
    expect(t.tags).toEqual(['ui', 'bug fix']);
    expect((await call('PATCH', '/tickets/COZY-1', { tags: ['Rückfrage'] })).statusCode).toBe(400);
    expect((await call('PATCH', '/tickets/COZY-1', { tags: ['freigabe'] })).statusCode).toBe(400);
    expect((await call('PATCH', '/tickets/COZY-1', { tags: ['x'.repeat(25)] })).statusCode).toBe(400);
    expect((await call('PATCH', '/tickets/COZY-1', { tags: ['a<b'] })).statusCode).toBe(400);
    expect((await call('PATCH', '/tickets/COZY-1', { tags: Array.from({ length: 11 }, (_, i) => `t${i}`) })).statusCode).toBe(400);
    expect(await json<string[]>('GET', '/projects/COZY/tags')).toEqual(['bug fix', 'ui']);
    expect(events.at(-1)).toMatchObject({ name: 'ticket.upserted', data: { tags: ['ui', 'bug fix'] } });
  });

  it('filters the board by tags (AND) on the server, also beyond the page cap', async () => {
    const b = await board();
    const done = b.columns.at(-1)!;
    const db = app.get<Db>(DB);
    await db.insert(tickets).values(
      Array.from({ length: BOARD_PAGE_SIZE + 2 }, (_, i) => ({
        projectId: b.project.id,
        columnId: done.id,
        number: 1000 + i,
        title: `Alt ${i}`,
        position: i,
        tags: i === BOARD_PAGE_SIZE + 1 ? ['ui', 'api'] : i === 0 ? ['ui'] : [],
      })),
    );
    const ui = await json<Board>('GET', '/projects/COZY/board?tag=UI');
    expect(ui.tickets.map((t) => t.key)).toEqual(['COZY-1000', 'COZY-1101']);
    expect(ui.hidden).toEqual({});
    const both = await json<Board>('GET', '/projects/COZY/board?tag=ui&tag=api');
    expect(both.tickets.map((t) => t.key)).toEqual(['COZY-1101']);
    const page = await json<Ticket[]>('GET', `/columns/${done.id}/tickets?offset=0&tag=api`);
    expect(page.map((t) => t.key)).toEqual(['COZY-1101']);
    expect((await json<Board>('GET', '/projects/COZY/board?tag=nix')).tickets).toEqual([]);
  });

  it('finds the shared wait column by the new and the old name; system tags follow the wait', async () => {
    const svc = app.get(BoardService);
    const b = await board();
    const wait = b.columns.find((c) => c.name === 'Rückfrage / Freigabe')!;
    for (const n of ['Rückfrage / Freigabe', 'rückfrage', ' Rückfrage ']) {
      expect((await svc.columnByName(b.project.id, n))?.id).toBe(wait.id);
    }
    expect((await svc.columnByName(b.project.id, 'Freigabe'))?.id).not.toBe(wait.id);
    expect(await svc.columnByName(b.project.id, 'Unbekannt')).toBeNull();
    await json('POST', '/projects/COZY/tickets', { title: 'A' });
    await svc.setSystemTag('COZY-1', 'Freigabe', true);
    await svc.setSystemTag('COZY-1', 'Freigabe', true);
    await svc.setSystemTag('COZY-1', 'Rückfrage', true);
    expect((await json<{ ticket: Ticket }>('GET', '/tickets/COZY-1')).ticket.systemTags).toEqual(['Freigabe', 'Rückfrage']);
    expect(((await json<Board>('GET', '/projects/COZY/board?tag=freigabe')).tickets)).toHaveLength(1);
    await svc.setSystemTag('COZY-1', 'Freigabe', false);
    await svc.setSystemTag('COZY-1', 'Freigabe', false);
    expect((await json<{ ticket: Ticket }>('GET', '/tickets/COZY-1')).ticket.systemTags).toEqual(['Rückfrage']);
    await svc.clearSystemTags('COZY-1');
    await svc.clearSystemTags('COZY-1');
    expect((await json<{ ticket: Ticket }>('GET', '/tickets/COZY-1')).ticket.systemTags).toEqual([]);
    // moving out of the wait column drops leftovers
    await svc.setSystemTag('COZY-1', 'Rückfrage', true);
    await json('POST', '/tickets/COZY-1/move', { columnId: wait.id, position: 0 });
    expect((await json<{ ticket: Ticket }>('GET', '/tickets/COZY-1')).ticket.systemTags).toEqual(['Rückfrage']);
    await json('POST', '/tickets/COZY-1/move', { columnId: b.columns[0]!.id, position: 0 });
    expect((await json<{ ticket: Ticket }>('GET', '/tickets/COZY-1')).ticket.systemTags).toEqual([]);
  });

  it('moves tickets within and across columns keeping positions dense', async () => {
    for (const title of ['A', 'B', 'C']) await json('POST', '/projects/COZY/tickets', { title });
    const [, neu, , bereit] = (await board()).columns;
    await json('POST', '/tickets/COZY-3/move', { columnId: neu!.id, position: 0 });
    expect(order(await board(), neu!.id)).toEqual(['COZY-3', 'COZY-1', 'COZY-2']);
    await json('POST', '/tickets/COZY-1/move', { columnId: bereit!.id, position: 99 });
    const b = await board();
    expect(order(b, neu!.id)).toEqual(['COZY-3', 'COZY-2']);
    expect(order(b, bereit!.id)).toEqual(['COZY-1']);
    expect(b.tickets.find((t) => t.key === 'COZY-2')!.position).toBe(1);
    const reordered = events.filter((e) => e.name === 'tickets.reordered');
    expect(reordered.length).toBe(2);
  });

  it('adds human comments and counts them', async () => {
    await json('POST', '/projects/COZY/tickets', { title: 'A' });
    const c = await json<{ authorName: string; authorRole: string }>('POST', '/tickets/COZY-1/comments', {
      body: 'Bitte auch beim Szenenwechsel speichern',
    });
    expect(c).toMatchObject({ authorName: 'sven', authorRole: 'human' });
    const detail = await json<{ ticket: Ticket; comments: unknown[] }>('GET', '/tickets/COZY-1');
    expect(detail.ticket.commentCount).toBe(1);
    expect(detail.comments).toHaveLength(1);
    expect((await board()).tickets[0]!.commentCount).toBe(1);
    expect(events.map((e) => e.name)).toContain('comment.created');
  });

  it('pages comments: newest page in detail, older ones by cursor', async () => {
    await json('POST', '/projects/COZY/tickets', { title: 'A' });
    for (let i = 1; i <= 25; i++) await json('POST', '/tickets/COZY-1/comments', { body: `k${i}` });
    const detail = await json<{ ticket: Ticket; comments: { id: string; body: string }[] }>('GET', '/tickets/COZY-1');
    expect(detail.ticket.commentCount).toBe(25);
    expect(detail.comments).toHaveLength(20);
    expect(detail.comments[0]!.body).toBe('k6');
    const older = await json<{ body: string }[]>('GET', `/tickets/COZY-1/comments?before=${detail.comments[0]!.id}`);
    expect(older.map((c) => c.body)).toEqual(['k1', 'k2', 'k3', 'k4', 'k5']);
  });

  it('manages columns: add, rename, reorder, delete', async () => {
    const added = await json<{ id: string; position: number }>('POST', '/projects/COZY/columns', { name: 'Extra' });
    expect(added.position).toBe(10);
    await json('PATCH', `/columns/${added.id}`, { name: 'Code-Review', position: 0 });
    let b = await board();
    expect(b.columns.map((c) => c.name).slice(0, 2)).toEqual(['Code-Review', 'Backlog']);
    expect(b.columns.map((c) => c.position)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    await json('PATCH', `/columns/${added.id}`, { position: 50 });
    b = await board();
    expect(b.columns.at(-1)!.name).toBe('Code-Review');
    expect((await call('PATCH', `/columns/${added.id}`, {})).statusCode).toBe(400);

    await json('POST', '/projects/COZY/tickets', { title: 'A', columnId: added.id });
    expect((await call('DELETE', `/columns/${added.id}`)).statusCode).toBe(409);
    await call('DELETE', '/tickets/COZY-1');
    expect((await call('DELETE', `/columns/${added.id}`)).statusCode).toBe(204);
    expect((await call('DELETE', '/columns/00000000-0000-0000-0000-000000000000')).statusCode).toBe(404);
  });

  it('keeps at least one column', async () => {
    await json('POST', '/projects', { name: 'Tiny', key: 'TINY' });
    const cols = (await json<Board>('GET', '/projects/TINY/board')).columns;
    for (const c of cols.slice(1)) expect((await call('DELETE', `/columns/${c.id}`)).statusCode).toBe(204);
    expect((await call('DELETE', `/columns/${cols[0]!.id}`)).statusCode).toBe(409);
  });
});
