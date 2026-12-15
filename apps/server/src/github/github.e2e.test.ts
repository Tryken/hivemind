import { afterEach, describe, expect, it, vi } from 'vitest';
import { BadGatewayException, Logger } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { createTestApp, sessionCookie } from '../test-utils';
import { DB, type Db } from '../db/db';
import { githubAccounts, projects } from '../db/schema';
import { GithubClient, GithubError } from './github.client';
import { GithubService } from './github.service';

const TOKEN = 'ghp_SECRETSECRETSECRET1234';

const reply = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers });

/** routes a fake GitHub by path prefix */
const stubGithub = (routes: Record<string, () => Response>) =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const path = url.replace('https://api.github.com', '');
      const key = Object.keys(routes).find((k) => path.startsWith(k));
      if (!key) throw new Error('unexpected ' + path);
      return routes[key]!();
    }),
  );

async function setup() {
  const app = await createTestApp();
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/setup',
    payload: { username: 'sven', password: 'a-long-test-passphrase' },
  });
  const cookies = sessionCookie(res);
  const call = (method: 'GET' | 'POST' | 'DELETE', url: string, payload?: unknown) =>
    app.inject({ method, url: `/api/github/accounts${url}`, cookies, payload: payload as object });
  return { app, call, db: app.get<Db>(DB) };
}

afterEach(() => vi.unstubAllGlobals());

describe('GitHub accounts API', () => {
  it('creates, lists and never returns the token; nothing is logged with it', async () => {
    const spies = (['log', 'error', 'warn', 'debug', 'verbose'] as const).map((m) => vi.spyOn(Logger.prototype, m));
    const out = vi.spyOn(console, 'log');
    const { app, call, db } = await setup();
    stubGithub({ '/user': () => reply(200, { login: 'octo' }) });
    const created = await call('POST', '', { label: 'Privat', token: TOKEN });
    expect(created.statusCode).toBe(201);
    expect(created.json()).toMatchObject({ label: 'Privat', login: 'octo', tokenTail: '1234', checkStatus: 'unchecked' });
    const list = await call('GET', '');
    expect(list.json()).toHaveLength(1);
    for (const r of [created, list]) expect(r.body).not.toContain('SECRET');
    const [row] = await db.select().from(githubAccounts);
    expect(row!.tokenEnc).not.toContain('SECRET');
    for (const s of [...spies, out]) expect(JSON.stringify(s.mock.calls)).not.toContain('SECRET');
    await app.close();
  });

  it('rejects an invalid token with a plain sentence and no token', async () => {
    const { app, call } = await setup();
    stubGithub({ '/user': () => reply(401, { message: 'Bad credentials' }) });
    const res = await call('POST', '', { label: 'x', token: TOKEN });
    expect(res.statusCode).toBe(502);
    expect(res.body).toContain('401');
    expect(res.body).not.toContain('SECRET');
    expect(res.body).not.toContain('Bad credentials');
    stubGithub({ '/user': () => reply(200, {}) });
    expect((await call('POST', '', { label: 'x', token: TOKEN })).statusCode).toBe(502);
    expect((await call('POST', '', { label: '', token: 'a' })).statusCode).toBe(400);
    await app.close();
  });

  it('checks a classic token and lists missing rights', async () => {
    const { app, call } = await setup();
    stubGithub({ '/user': () => reply(200, { login: 'octo' }) });
    const id = (await call('POST', '', { label: 'A', token: TOKEN })).json().id as string;

    stubGithub({
      '/user/repos': () => reply(200, [{ full_name: 'o/a' }, { full_name: 'o/b' }]),
      '/user': () => reply(200, { login: 'octo' }, { 'x-oauth-scopes': 'repo, workflow' }),
    });
    const ok = (await call('POST', `/${id}/check`)).json();
    expect(ok).toMatchObject({ ok: true, login: 'octo', repoCount: 2, missing: [] });
    expect(ok.message).toContain('2 Repositories');
    expect(ok.account.checkStatus).toBe('ok');

    stubGithub({
      '/user/repos': () => reply(200, [{ full_name: 'o/a' }], { link: '<x>; rel="next"' }),
      '/user': () => reply(200, { login: 'octo' }, { 'x-oauth-scopes': 'read:user' }),
    });
    const bad = (await call('POST', `/${id}/check`)).json();
    expect(bad.ok).toBe(false);
    expect(bad.missing).toEqual(['Actions (Lesen/Schreiben)', 'Contents (Lesen)']);
    expect(bad.message).toContain('mindestens 1 Repositories');
    expect(bad.account.checkStatus).toBe('failed');
    await app.close();
  });

  it('stores the token expiry from the header, clears it when missing and ignores an invalid date', async () => {
    const { app, call } = await setup();
    const H = 'github-authentication-token-expiration';
    stubGithub({ '/user': () => reply(200, { login: 'octo' }, { [H]: '2027-06-30 12:00:00 UTC' }) });
    const created = (await call('POST', '', { label: 'A', token: TOKEN })).json();
    expect(created.tokenExpiresAt).toBe('2027-06-30T12:00:00.000Z');
    const id = created.id as string;
    const check = async (headers: Record<string, string>) => {
      stubGithub({
        '/user/repos': () => reply(200, [{ full_name: 'o/a' }]),
        '/user': () => reply(200, { login: 'octo' }, { 'x-oauth-scopes': 'repo', ...headers }),
      });
      return (await call('POST', `/${id}/check`)).json();
    };
    expect((await check({ [H]: '2027-07-01 08:00:00 UTC' })).account.tokenExpiresAt).toBe('2027-07-01T08:00:00.000Z');
    expect((await check({ [H]: 'kaputt' })).account.tokenExpiresAt).toBeNull();
    expect((await check({ [H]: '2027-07-01 08:00:00 UTC' })).account.tokenExpiresAt).not.toBeNull();
    expect((await check({})).account.tokenExpiresAt).toBeNull();
    await app.close();
  });

  it('checks a fine-grained token by probing the first repository', async () => {
    const { app, call } = await setup();
    stubGithub({ '/user': () => reply(200, { login: 'octo' }) });
    const id = (await call('POST', '', { label: 'A', token: TOKEN })).json().id as string;

    stubGithub({
      '/user/repos': () => reply(200, [{ full_name: 'o/a' }]),
      '/repos/o/a/actions': () => reply(403, {}),
      '/repos/o/a/contents': () => reply(403, {}),
      '/user': () => reply(200, { login: 'octo' }),
    });
    const bad = (await call('POST', `/${id}/check`)).json();
    expect(bad.missing).toEqual(['Actions (Lesen/Schreiben)', 'Contents (Lesen)']);
    expect(bad.message).toContain('1 Repository erreichbar');

    stubGithub({
      '/user/repos': () => reply(200, [{ full_name: 'o/a' }]),
      '/repos/o/a/actions': () => reply(200, {}),
      '/repos/o/a/contents': () => reply(404, {}),
      '/user': () => reply(200, { login: 'octo' }),
    });
    expect((await call('POST', `/${id}/check`)).json().ok).toBe(true);

    stubGithub({ '/user/repos': () => reply(200, []), '/user': () => reply(200, { login: 'octo' }) });
    const none = (await call('POST', `/${id}/check`)).json();
    expect(none).toMatchObject({ ok: false, missing: ['Metadata (Lesen)'] });

    stubGithub({ '/user/repos': () => reply(500, 'x'), '/user': () => reply(200, { login: 'octo' }) });
    const odd = (await call('POST', `/${id}/check`)).json();
    expect(odd.repoCount).toBe(0);
    await app.close();
  });

  it('reports 401, rate limit and network errors on check as plain sentences', async () => {
    const { app, call } = await setup();
    stubGithub({ '/user': () => reply(200, { login: 'octo' }) });
    const id = (await call('POST', '', { label: 'A', token: TOKEN })).json().id as string;

    stubGithub({ '/user': () => reply(403, {}, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1800000000' }) });
    let res = await call('POST', `/${id}/check`);
    expect(res.statusCode).toBe(502);
    expect(res.body).toContain('Rate-Limit');
    expect((await call('GET', '')).json()[0].checkStatus).toBe('failed');

    stubGithub({ '/user': () => reply(500, {}) });
    res = await call('POST', `/${id}/check`);
    expect(res.statusCode).toBe(502);

    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error(`boom ${TOKEN}`); }));
    res = await call('POST', `/${id}/check`);
    expect(res.body).toContain('nicht erreichbar');
    expect(res.body).not.toContain('SECRET');

    vi.spyOn(app.get(GithubClient), 'get').mockRejectedValueOnce(new Error('unknown'));
    res = await call('POST', `/${id}/check`);
    expect(res.body).toContain('fehlgeschlagen');
    expect((await call('POST', `/00000000-0000-4000-8000-000000000000/check`)).statusCode).toBe(404);
    await app.close();
  });

  it('words a token without any reachable repository', async () => {
    const { app, call } = await setup();
    stubGithub({ '/user': () => reply(200, { login: 'octo' }) });
    const id = (await call('POST', '', { label: 'A', token: TOKEN })).json().id as string;
    stubGithub({
      '/user/repos': () => reply(200, []),
      '/user': () => reply(200, { login: 'octo' }, { 'x-oauth-scopes': 'repo' }),
    });
    const res = (await call('POST', `/${id}/check`)).json();
    expect(res.ok).toBe(false);
    expect(res.message).toContain('erreicht kein Repository');
    await app.close();
  });

  it('rethrows unknown errors of a GitHub call unwrapped and without the token', async () => {
    const { app } = await setup();
    const service = app.get(GithubService);
    const boom = new TypeError('kaputt');
    const err = await (service as unknown as { call: (fn: () => Promise<never>) => Promise<never> })
      .call(async () => {
        throw boom;
      })
      .catch((e: unknown) => e);
    expect(err).toBe(boom);
    expect(err).not.toBeInstanceOf(BadGatewayException);
    expect(String((err as Error).message)).not.toContain('SECRET');
    await app.close();
  });

  it('fails clearly when the stored token cannot be decrypted', async () => {
    const { app, call, db } = await setup();
    stubGithub({ '/user': () => reply(200, { login: 'octo' }) });
    const id = (await call('POST', '', { label: 'A', token: TOKEN })).json().id as string;
    await db.update(githubAccounts).set({ tokenEnc: 'broken' }).where(eq(githubAccounts.id, id));
    const res = await call('POST', `/${id}/check`);
    expect(res.statusCode).toBe(502);
    expect(res.body).toContain('APP_SECRET');
    const repos = await call('GET', `/${id}/repos`);
    expect(repos.statusCode).toBe(502);
    expect(repos.body).toContain('APP_SECRET');
    await app.close();
  });

  it('falls back to the stored login when GitHub reports an empty one', async () => {
    const { app, call } = await setup();
    stubGithub({ '/user': () => reply(200, { login: 'octo' }) });
    const id = (await call('POST', '', { label: 'A', token: TOKEN })).json().id as string;
    stubGithub({
      '/user/repos': () => reply(200, [{ full_name: 'o/a' }]),
      '/user': () => reply(200, { login: '' }, { 'x-oauth-scopes': 'read:user' }),
    });
    const res = (await call('POST', `/${id}/check`)).json();
    expect(res.message).toContain('Angemeldet als octo');
    await app.close();
  });

  it('removes an account, detaches its projects and reports the count', async () => {
    const { app, call, db } = await setup();
    stubGithub({ '/user': () => reply(200, { login: 'octo' }) });
    const id = (await call('POST', '', { label: 'A', token: TOKEN })).json().id as string;
    await db.insert(projects).values([
      { key: 'AA', name: 'A', githubAccountId: id, githubRepo: 'o/a', githubBaseBranch: 'main' },
      { key: 'BB', name: 'B', githubAccountId: id, githubRepo: 'o/b', githubBaseBranch: 'dev' },
      { key: 'CC', name: 'C' },
    ]);
    const res = await call('DELETE', `/${id}`);
    expect(res.json()).toEqual({ detachedProjects: 2 });
    const rows = await db.select().from(projects);
    expect(rows.every((p) => p.githubAccountId === null && p.githubRepo === null && p.githubBaseBranch === null)).toBe(true);
    expect((await call('GET', '')).json()).toEqual([]);
    expect((await call('DELETE', `/${id}`)).statusCode).toBe(404);
    expect(app.get(GithubService)).toBeDefined();
    await app.close();
  });
});

describe('GithubClient', () => {
  const client = new GithubClient();
  afterEach(() => vi.unstubAllGlobals());

  it('words a rate limit without a reset header and with 429', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => reply(429, {})));
    await expect(client.get('/user', TOKEN)).rejects.toThrowError(/später erneut/);
    vi.stubGlobal('fetch', vi.fn(async () => reply(429, {})));
    await expect(client.get('/user', TOKEN)).rejects.toBeInstanceOf(GithubError);
  });

  it('returns a null body for non-JSON answers and a 403 probe', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>', { status: 403 })));
    expect(await client.get('/x', TOKEN)).toMatchObject({ status: 403, body: null });
  });

  it('keeps the token out of every error message', async () => {
    for (const f of [async () => reply(401, {}), async () => reply(429, {}), async () => { throw new Error(TOKEN); }]) {
      vi.stubGlobal('fetch', vi.fn(f));
      const err = await client.get('/user', TOKEN).catch((e: Error) => e);
      expect((err as Error).message).not.toContain('SECRET');
      expect((err as Error).cause).toBeUndefined();
    }
  });
});
