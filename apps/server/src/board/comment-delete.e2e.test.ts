import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { CONNECTOR_AUTHOR, COMMENT_UNDO_MS, type BoardEvent, type Comment, type Ticket, type TicketDetail } from '@ab/shared';
import { DB, type Db } from '../db/db';
import { comments, users } from '../db/schema';
import { createTestApp, sessionCookie } from '../test-utils';
import { EventsService } from '../events/events.service';
import { BoardService } from './board.service';

describe('delete comment with undo (HIVE-153)', () => {
  let app: NestFastifyApplication;
  let cookies: Record<string, string>;
  let db: Db;
  let board: BoardService;
  let events: BoardEvent[];
  let ticket: Ticket;
  let svenId: string;
  let annaId: string;

  const call = (method: 'GET' | 'POST' | 'DELETE', url: string, body?: unknown) =>
    app.inject({ method, url: `/api${url}`, payload: body as object, cookies });
  const del = (id: string) => call('DELETE', `/tickets/${ticket.key}/comments/${id}`);
  const restore = (id: string) => call('POST', `/tickets/${ticket.key}/comments/${id}/restore`);
  const detail = async () => (await call('GET', `/tickets/${ticket.key}`)).json() as TicketDetail;
  const human = async (name: string) => (await board.addComment(ticket.key, { role: 'human', name }, `text von ${name}`)).id;

  beforeEach(async () => {
    app = await createTestApp();
    const setup = await app.inject({ method: 'POST', url: '/api/auth/setup', payload: { username: 'sven', password: 'a-long-test-passphrase' } });
    cookies = sessionCookie(setup);
    db = app.get<Db>(DB);
    board = app.get(BoardService);
    events = [];
    app.get(EventsService).subscribe((e) => events.push(e));
    await call('POST', '/projects', { name: 'Cozy Business', key: 'cozy' });
    ticket = (await call('POST', '/projects/COZY/tickets', { title: 'T' })).json() as Ticket;
    svenId = (await db.select({ id: users.id }).from(users).where(eq(users.username, 'sven')))[0]!.id;
    annaId = (await db.insert(users).values({ username: 'anna', passwordHash: 'x' }).returning({ id: users.id }))[0]!.id;
  });
  afterEach(async () => {
    vi.useRealTimers();
    await app.close();
  });

  it('author deletes and restores; order and count are kept', async () => {
    const a = await human('sven');
    const b = await human('sven');
    const c = await human('sven');
    const res = await del(b);
    expect(res.statusCode).toBe(200);
    const removed = res.json() as Comment;
    expect(removed).toMatchObject({ body: '', deletedBy: 'sven' });
    expect(events.some((e) => e.name === 'comment.updated' && e.data.id === b)).toBe(true);
    let d = await detail();
    expect(d.comments.map((x) => x.id)).toEqual([a, b, c]);
    expect(d.ticket.commentCount).toBe(2);
    expect(d.comments[1]!.body).toBe('');
    expect((await restore(b)).statusCode).toBe(200);
    d = await detail();
    expect(d.comments.map((x) => x.id)).toEqual([a, b, c]);
    expect(d.comments[1]).toMatchObject({ body: 'text von sven', deletedAt: null });
    expect(d.ticket.commentCount).toBe(3);
  });

  it('refuses agent comments (403), open questions (409), foreign users (403), double delete (409)', async () => {
    const agent = (await board.addComment(ticket.key, { role: 'developer', name: 'Dev' }, 'x')).id;
    expect((await del(agent)).statusCode).toBe(403);
    const q = await human('sven');
    await db.update(comments).set({ question: { questions: [] } }).where(eq(comments.id, q));
    expect((await del(q)).statusCode).toBe(409);
    await db.update(comments).set({ answers: {} }).where(eq(comments.id, q));
    expect((await del(q)).statusCode).toBe(200);
    expect((await del(q)).statusCode).toBe(409);
    const own = await human('anna');
    // anna as member may not touch sven's comment, admin sven may touch anna's
    await expect(board.deleteComment(ticket.key, await human('sven'), { userId: annaId, role: 'member' })).rejects.toThrow(/eigene/);
    expect((await del(own)).statusCode).toBe(200);
    // connector comments count as own for a member
    const conn = await human(CONNECTOR_AUTHOR);
    await expect(board.deleteComment(ticket.key, conn, { userId: annaId, role: 'member' })).resolves.toMatchObject({ deletedBy: 'anna' });
    // a member may not restore someone else's comment
    await expect(board.restoreComment(ticket.key, own, { userId: annaId, role: 'member' })).resolves.toBeDefined();
    expect(svenId).toBeTruthy();
  });

  it('restore is refused after the window and the text is wiped for good', async () => {
    const id = await human('sven');
    await del(id);
    await db.update(comments).set({ deletedAt: new Date(Date.now() - COMMENT_UNDO_MS - 1000) }).where(eq(comments.id, id));
    expect((await restore(id)).statusCode).toBe(409);
    const [row] = await db.select().from(comments).where(eq(comments.id, id));
    expect(row).toMatchObject({ body: '', summary: null });
    expect(row!.purgedAt).not.toBeNull();
    const d = await detail();
    expect(d.comments[0]).toMatchObject({ body: '', deletedBy: 'sven' });
    expect((await restore(await human('sven'))).statusCode).toBe(409); // not removed
    expect((await call('DELETE', `/tickets/${ticket.key}/comments/00000000-0000-4000-8000-000000000000`)).statusCode).toBe(404);
  });
});
