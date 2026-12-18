import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTestApp, sessionCookie } from '../test-utils';
import { DB, type Db } from '../db/db';
import { projects } from '../db/schema';
import { GithubService, repoFromUrl } from './github.service';

const TOKEN = 'ghp_SECRETSECRETSECRET1234';
const reply = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers });

const stub = (repos: (token: string, page: number) => Response) =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: { headers: Record<string, string> }) => {
      const path = url.replace('https://api.github.com', '');
      if (path.startsWith('/user/repos')) {
        const page = Number(/&page=(\d+)/.exec(path)![1]);
        return repos(init.headers.Authorization!, page);
      }
      return reply(200, { login: 'octo' });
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
  const call = (method: 'GET' | 'PUT' | 'POST', url: string, payload?: unknown) =>
    app.inject({ method, url: `/api${url}`, cookies, payload: payload as object });
  const db = app.get<Db>(DB);
  stub(() => reply(200, []));
  const account = async (label: string) =>
    (await call('POST', '/github/accounts', { label, token: TOKEN })).json().id as string;
  return { app, call, db, account };
}

afterEach(() => vi.unstubAllGlobals());

describe('repoFromUrl', () => {
  it('parses https and ssh URLs', () => {
    expect(repoFromUrl('https://github.com/o/n.git')).toBe('o/n');
    expect(repoFromUrl('git@github.com:o/n')).toBe('o/n');
    expect(repoFromUrl('https://gitlab.com/o/n')).toBeNull();
    expect(repoFromUrl(null)).toBeNull();
  });
});

describe('GitHub repository list and project link', () => {
  it('lists, searches and pages repositories with default branch', async () => {
    const { app, call, account } = await setup();
    const id = await account('A');
    stub((_t, page) =>
      page === 1
        ? reply(200, [{ full_name: 'o/alpha', default_branch: 'main' }, { full_name: 'o/beta' }], { link: '<x>; rel="next"' })
        : reply(200, [{ full_name: 'o/gamma', default_branch: 'dev' }, { nope: 1 }]),
    );
    const all = (await call('GET', `/github/accounts/${id}/repos?perPage=2`)).json();
    expect(all).toMatchObject({ total: 3, hasMore: true, page: 1 });
    expect(all.items).toEqual([
      { fullName: 'o/alpha', defaultBranch: 'main' },
      { fullName: 'o/beta', defaultBranch: 'main' },
    ]);
    const p2 = (await call('GET', `/github/accounts/${id}/repos?perPage=2&page=2`)).json();
    expect(p2.items).toEqual([{ fullName: 'o/gamma', defaultBranch: 'dev' }]);
    expect(p2.hasMore).toBe(false);
    const q = (await call('GET', `/github/accounts/${id}/repos?q=GAM`)).json();
    expect(q.items).toHaveLength(1);
    stub(() => reply(500, {}));
    expect((await call('GET', `/github/accounts/${id}/repos`)).statusCode).toBe(502);
    expect((await call('GET', `/github/accounts/00000000-0000-4000-8000-000000000000/repos`)).statusCode).toBe(404);
    expect((await call('GET', `/github/accounts/${id}/repos?q=${'x'.repeat(101)}`)).statusCode).toBe(400);
    await app.close();
  });

  it('looks up a repository case-insensitively (HIVE-245)', async () => {
    const { app, account } = await setup();
    const id = await account('A');
    stub(() => reply(200, [{ full_name: 'o/Alpha', default_branch: 'dev' }]));
    const svc = app.get(GithubService);
    expect(await svc.repoLookup(id, 'O/alpha')).toEqual({ exists: true, defaultBranch: 'dev' });
    expect(await svc.repoLookup(id, 'o/none')).toEqual({ exists: false, defaultBranch: null });
    await app.close();
  });

  it('accepts only repositories from the account list, hints on URL mismatch, clears with null', async () => {
    const { app, call, db, account } = await setup();
    const a = await account('A');
    const b = await account('B');
    await db.insert(projects).values({ key: 'PP', name: 'P', repoUrl: 'https://github.com/o/other.git' });
    stub((auth) => reply(200, [{ full_name: auth ? 'o/alpha' : 'x/y', default_branch: 'main' }]));
    const link = { githubAccountId: a, githubRepo: 'o/alpha', githubBaseBranch: 'main' };

    expect((await call('GET', '/projects/PP/github/suggestion')).json()).toEqual({ suggestion: 'o/other' });
    const ok = await call('PUT', '/projects/PP/github', link);
    expect(ok.statusCode).toBe(200);
    expect(ok.json().hint).toContain('o/other');
    const [row] = await db.select().from(projects);
    expect(row).toMatchObject({ githubAccountId: a, githubRepo: 'o/alpha', githubBaseBranch: 'main' });

    // repo not in this account's list
    const bad = await call('PUT', '/projects/PP/github', { ...link, githubRepo: 'o/secret', githubAccountId: b });
    expect(bad.statusCode).toBe(400);
    expect((await db.select().from(projects))[0]!.githubRepo).toBe('o/alpha');

    // partial input
    expect((await call('PUT', '/projects/PP/github', { ...link, githubBaseBranch: null })).statusCode).toBe(400);

    // matching URL: no hint
    await db.update(projects).set({ repoUrl: 'git@github.com:o/alpha.git' });
    expect((await call('PUT', '/projects/PP/github', link)).json().hint).toBeNull();

    const none = await call('PUT', '/projects/PP/github', { githubAccountId: null, githubRepo: null, githubBaseBranch: null });
    expect(none.json()).toMatchObject({ githubAccountId: null, hint: null });
    expect((await db.select().from(projects))[0]).toMatchObject({ githubAccountId: null, githubRepo: null, githubBaseBranch: null });

    expect((await call('PUT', '/projects/NOPE/github', link)).statusCode).toBe(404);
    expect((await call('GET', '/projects/NOPE/github/suggestion')).statusCode).toBe(404);
    await app.close();
  });

  it('rejects unauthenticated access', async () => {
    const { app } = await setup();
    for (const [method, url] of [
      ['GET', '/api/github/accounts/00000000-0000-4000-8000-000000000000/repos'],
      ['PUT', '/api/projects/PP/github'],
      ['GET', '/api/projects/PP/github/suggestion'],
    ] as const) {
      expect((await app.inject({ method, url })).statusCode).toBe(401);
    }
    await app.close();
  });
});
