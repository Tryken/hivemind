import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { LOOP_TAG, type Board, type Inbox, type Ticket } from '@ab/shared';
import { createTestApp, sessionCookie } from '../test-utils';
import { BoardService } from './board.service';
import { RunControlService } from '../runs/run-control.service';

describe('loop brake (HIVE-159)', () => {
  let app: NestFastifyApplication;
  let cookies: Record<string, string>;
  let board: BoardService;
  let ticket: Ticket;

  const call = async (method: 'GET' | 'POST', url: string, body?: unknown) =>
    app.inject({ method, url: `/api${url}`, payload: body as object, cookies });
  const json = async <T>(method: 'GET' | 'POST', url: string, body?: unknown): Promise<T> => {
    const res = await call(method, url, body);
    expect(res.statusCode, res.body).toBeLessThan(300);
    return res.json() as T;
  };
  const end = (run: { role?: string; status: string; error?: string; headSha?: string }, n = 3) =>
    board.recordRunEnd(ticket.id, { role: 'developer', ...run }, n);
  const current = () => json<Ticket>('GET', `/tickets/${ticket.key}`).then((d) => (d as unknown as { ticket: Ticket }).ticket);

  beforeEach(async () => {
    app = await createTestApp();
    const setup = await app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      payload: { username: 'sven', password: 'a-long-test-passphrase' },
    });
    cookies = sessionCookie(setup);
    board = app.get(BoardService);
    await json('POST', '/projects', { name: 'Cozy Business', key: 'cozy' });
    const b = await json<Board>('GET', '/projects/COZY/board');
    ticket = await json<Ticket>('POST', '/projects/COZY/tickets', { title: 'T', columnId: b.columns[0]!.id });
  });
  afterEach(() => app.close());

  it('holds the ticket on a second return with the same HEAD', async () => {
    expect(await end({ status: 'done', headSha: 'aaa1111' })).toBeNull();
    const reason = await end({ status: 'done', headSha: 'aaa1111' });
    expect(reason).toContain('ohne neuen Commit');
    const t = await current();
    expect(t.systemTags).toContain(LOOP_TAG);
    expect(t.loopReason).toBe(reason);
    const inbox = await json<Inbox>('GET', '/inbox');
    expect(inbox.items).toMatchObject([{ kind: 'loop', ticketKey: ticket.key, reason }]);
  });

  it('keeps running when the return has a new commit', async () => {
    await end({ status: 'done', headSha: 'aaa1111' });
    expect(await end({ status: 'done', headSha: 'bbb2222' })).toBeNull();
    expect((await current()).systemTags).not.toContain(LOOP_TAG);
  });

  it('holds after N identical errors in a row, resets on another error or success', async () => {
    expect(await end({ status: 'failed', error: 'boom' })).toBeNull();
    expect(await end({ status: 'failed', error: 'boom' })).toBeNull();
    expect(await end({ status: 'failed', error: 'other' })).toBeNull();
    expect(await end({ status: 'failed', error: 'other' })).toBeNull();
    expect(await end({ status: 'done' })).toBeNull();
    expect(await end({ status: 'failed', error: 'other' })).toBeNull();
    expect(await end({ status: 'failed', error: 'other' })).toBeNull();
    expect(await end({ status: 'failed', error: 'other' })).toContain('3-mal');
  });

  it('resume lifts the hold and resets the counters', async () => {
    await end({ status: 'done', headSha: 'aaa1111' });
    await end({ status: 'done', headSha: 'aaa1111' });
    const res = await json<Ticket>('POST', `/tickets/${ticket.key}/resume`);
    expect(res.systemTags).not.toContain(LOOP_TAG);
    expect(res.loopReason).toBeNull();
    expect((await json<Inbox>('GET', '/inbox')).items).toHaveLength(0);
    // same HEAD again counts as a first return
    expect(await end({ status: 'done', headSha: 'aaa1111' })).toBeNull();
    expect((await call('POST', `/tickets/${ticket.key}/resume`)).statusCode).toBe(409);
  });

  it('a manual start on a held ticket says why instead of "role switched off"', async () => {
    await end({ status: 'done', headSha: 'aaa1111' });
    await end({ status: 'done', headSha: 'aaa1111' });
    const res = await app.get(RunControlService).start(ticket.key, 'developer');
    expect(res).toMatchObject({ queued: false, message: expect.stringContaining('Angehalten: Schleife') });
  });
});
