import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { Board, ReportBugResult, Ticket, TicketDetail } from '@ab/shared';
import { createTestApp, sessionCookie } from '../test-utils';

const DESC = '## Ziel\n\nx\n\n## Akzeptanzkriterien\n- [ ] Erstes\n- [x] Zweites\n\n## Hinweis\n- [ ] kein Kriterium\n';

describe('acceptance (HIVE-125)', () => {
  let app: NestFastifyApplication;
  let cookies: Record<string, string>;

  const call = (method: 'GET' | 'POST' | 'PUT', url: string, body?: unknown, c = cookies) =>
    app.inject({ method, url: `/api${url}`, payload: body as object, cookies: c });
  const json = async <T>(method: 'GET' | 'POST' | 'PUT', url: string, body?: unknown): Promise<T> => {
    const res = await call(method, url, body);
    expect(res.statusCode, res.body).toBeLessThan(300);
    return res.json() as T;
  };
  const board = () => json<Board>('GET', '/projects/COZY/board');
  const make = () => json<Ticket>('POST', '/projects/COZY/tickets', { title: 'Origin', description: DESC });
  const moveTo = async (key: string, name: string, extra: object = {}) => {
    const b = await board();
    return call('POST', `/tickets/${key}/move`, { columnId: b.columns.find((c) => c.name === name)!.id, position: 0, ...extra });
  };

  beforeEach(async () => {
    app = await createTestApp();
    const setup = await app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      payload: { username: 'sven', password: 'a-long-test-passphrase' },
    });
    cookies = sessionCookie(setup);
    await json('POST', '/projects', { name: 'Cozy Business', key: 'cozy' });
  });
  afterEach(() => app.close());

  it('stores marks per ticket and refuses unknown criteria and anonymous access', async () => {
    const t = await make();
    const set = await json<Ticket>('PUT', `/tickets/${t.key}/acceptance`, { criterion: 'Erstes', state: 'checked' });
    expect(set.acceptance).toEqual({ Erstes: 'checked' });
    expect(((await json<TicketDetail>('GET', `/tickets/${t.key}`)).ticket.acceptance)).toEqual({ Erstes: 'checked' });
    const skipped = await json<Ticket>('PUT', `/tickets/${t.key}/acceptance`, { criterion: 'Zweites', state: 'skipped' });
    expect(skipped.acceptance).toEqual({ Erstes: 'checked', Zweites: 'skipped' });
    const cleared = await json<Ticket>('PUT', `/tickets/${t.key}/acceptance`, { criterion: 'Erstes', state: null });
    expect(cleared.acceptance).toEqual({ Zweites: 'skipped' });
    expect((await call('PUT', `/tickets/${t.key}/acceptance`, { criterion: 'kein Kriterium', state: 'checked' })).statusCode).toBe(422);
    expect((await call('PUT', `/tickets/${t.key}/acceptance`, { criterion: 'Erstes', state: 'checked' }, {})).statusCode).toBe(401);
  });

  it('creates a linked bug that blocks the origin; image stays an attachment reference, not description text', async () => {
    const t = await make();
    const res = await json<ReportBugResult>('POST', `/tickets/${t.key}/report-bug`, {
      happened: 'Knopf tut nichts',
      expected: 'Dialog öffnet sich',
    });
    expect(res.bug?.type).toBe('bug');
    expect(res.bug?.description).toContain(t.key);
    expect(res.bug?.description).toContain('Knopf tut nichts');
    expect(res.bug?.description).not.toMatch(/data:image|base64/);
    expect(res.ticket.blockedBy).toEqual([expect.objectContaining({ key: res.bug!.key, type: 'bug', done: false })]);
    // validation
    expect((await call('POST', `/tickets/${t.key}/report-bug`, { happened: '', expected: 'x' })).statusCode).toBe(400);
  });

  it('refuses Fertig while an open bug hangs on the ticket unless confirmed; finished bug releases it', async () => {
    const t = await make();
    const { bug } = await json<ReportBugResult>('POST', `/tickets/${t.key}/report-bug`, { happened: 'a', expected: 'b' });
    expect((await moveTo(t.key, 'Fertig')).statusCode).toBe(409);
    expect((await moveTo(t.key, 'Fertig', { confirmOpenBugs: true })).statusCode).toBe(200);
    const t2 = await make();
    const r2 = await json<ReportBugResult>('POST', `/tickets/${t2.key}/report-bug`, { happened: 'a', expected: 'b' });
    expect((await moveTo(r2.bug!.key, 'Fertig')).statusCode).toBe(200);
    expect((await moveTo(t2.key, 'Fertig')).statusCode).toBe(200);
    expect(bug).toBeTruthy();
  });

  it('"Zurück an die Entwicklung" moves the origin to Bereit with a comment and creates no bug', async () => {
    const t = await make();
    const res = await json<ReportBugResult>('POST', `/tickets/${t.key}/report-bug`, {
      happened: 'kaputt',
      expected: 'heil',
      returnToDev: true,
    });
    expect(res.bug).toBeNull();
    const b = await board();
    expect(res.ticket.columnId).toBe(b.columns.find((c) => c.name === 'Bereit')!.id);
    const d = await json<TicketDetail>('GET', `/tickets/${t.key}`);
    expect(d.comments.some((c) => c.body.includes('kaputt'))).toBe(true);
    expect(b.tickets.filter((x) => x.type === 'bug')).toHaveLength(0);
  });
});
