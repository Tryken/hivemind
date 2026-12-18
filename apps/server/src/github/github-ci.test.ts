import { afterEach, describe, expect, it, vi } from 'vitest';
import { BadGatewayException, ForbiddenException, Logger, NotFoundException } from '@nestjs/common';
import { encrypt } from '../common/crypto';
import { githubAccounts, projects } from '../db/schema';
import { GithubError, type GithubClient, type GithubResponse } from './github.client';
import {
  CI_NOT_LINKED,
  CI_NO_ACTIONS_RIGHT,
  GithubCiService,
  checkCiAccess,
  ownBranch,
  type CiActor,
} from './github-ci.service';

const SECRET = 'app-secret-for-tests-0123456789abcdef';
const TOKEN = 'ghp_SECRETSECRETSECRET1234';
const dev: CiActor = { role: 'developer', ticketKey: 'HIVE-12', projectId: 'p1' };
const orch: CiActor = { role: 'orchestrator', ticketKey: null, projectId: 'p1' };
const res = (status: number, body: unknown = null): GithubResponse => ({ status, headers: { get: () => null }, body });

function setup(opts: { project?: unknown; account?: unknown } = {}) {
  const project = 'project' in opts ? opts.project : { githubAccountId: 'a1', githubRepo: 'o/r' };
  const account = 'account' in opts ? opts.account : { tokenEnc: encrypt(TOKEN, SECRET) };
  const db = {
    select: () => ({
      from: (t: unknown) => ({ where: async () => (t === projects ? [project] : t === githubAccounts ? [account] : []) }),
    }),
  };
  const client = { get: vi.fn(), post: vi.fn() };
  const svc = new GithubCiService(db as never, { appSecret: SECRET } as never, client as unknown as GithubClient);
  return { svc, client };
}

afterEach(() => vi.restoreAllMocks());

describe('checkCiAccess', () => {
  it('lets the orchestrator use any branch and workflow, but the release only on explicit instruction', () => {
    expect(() => checkCiAccess(orch, 'main')).not.toThrow();
    expect(() => checkCiAccess(orch, 'main', { name: 'Läufe wiederholen' })).not.toThrow();
    expect(() => checkCiAccess(orch, 'main', { name: ' release ' })).toThrow(ForbiddenException);
    expect(() => checkCiAccess(orch, 'main', { name: 'Release', explicit: true })).not.toThrow();
  });

  it('limits agents to their own ticket branch and two workflows', () => {
    for (const role of ['developer', 'reviewer', 'designer']) {
      const a = { ...dev, role };
      expect(() => checkCiAccess(a, 'HIVE-12', { name: 'CI' })).not.toThrow();
      expect(() => checkCiAccess(a, 'HIVE-12-server-x', { name: 'update screenshots' })).not.toThrow();
    }
    expect(() => checkCiAccess(dev, 'HIVE-12')).not.toThrow();
    expect(() => checkCiAccess({ ...dev, role: 'consultant' }, 'HIVE-12')).toThrow('Rolle');
    expect(() => checkCiAccess(dev, 'HIVE-13-x')).toThrow('eigenen Tickets');
    expect(() => checkCiAccess(dev, 'HIVE-123-x')).toThrow('eigenen Tickets');
    expect(() => checkCiAccess(dev, 'main')).toThrow('eigenen Tickets');
    expect(() => checkCiAccess({ ...dev, ticketKey: null }, 'HIVE-12')).toThrow('eigenen Tickets');
    expect(() => checkCiAccess(dev, 'HIVE-12', { name: 'Release', explicit: true })).toThrow('„Update screenshots“');
    expect(() => checkCiAccess(dev, 'HIVE-12', { name: 'Läufe wiederholen' })).toThrow(ForbiddenException);
    expect(ownBranch('HM-1', 'HM-1-x')).toBe(false);
  });
});

describe('GithubCiService.link', () => {
  it('locks with one sentence without account, repository or stored account', async () => {
    for (const project of [undefined, { githubAccountId: null, githubRepo: null }, { githubAccountId: 'a1', githubRepo: null }]) {
      await expect(setup({ project }).svc.status(dev, 'HIVE-12')).rejects.toThrow(CI_NOT_LINKED);
    }
    await expect(setup({ account: undefined }).svc.run(orch, 'CI', 'main')).rejects.toThrow(CI_NOT_LINKED);
    expect(CI_NOT_LINKED).toBe('GitHub nicht angebunden, in den Projekt-Einstellungen Account und Repository wählen');
  });

  it('reports an unreadable token without leaking it', async () => {
    const { svc } = setup({ account: { tokenEnc: 'garbage' } });
    await expect(svc.status(orch, 'main')).rejects.toThrow(BadGatewayException);
  });

  it('checks access before touching GitHub or the database', async () => {
    const { svc, client } = setup({ project: undefined });
    await expect(svc.status(dev, 'main')).rejects.toThrow('eigenen Tickets');
    await expect(svc.run(dev, 'Release', 'HIVE-12')).rejects.toThrow('„Update screenshots“');
    expect(client.get).not.toHaveBeenCalled();
  });
});

describe('GithubCiService.status', () => {
  it('maps runs and names the failed step; the token only goes to GitHub, never into the answer', async () => {
    const { svc, client } = setup();
    client.get.mockImplementation(async (path: string) => {
      if (path.startsWith('/repos/o/r/actions/runs?')) {
        return res(200, {
          workflow_runs: [
            { id: 1, name: 'CI', status: 'completed', conclusion: 'failure', updated_at: '2026-01-01T00:00:00Z', html_url: 'u1' },
            { id: 2, status: 'in_progress', conclusion: null },
            { id: 3, name: 'x', status: 'completed', conclusion: 'failure' },
            { id: 4, name: 'y', status: 'completed', conclusion: 'failure' },
            { id: 5, name: 'z', status: 'completed', conclusion: 'failure' },
            { id: 6, name: 'w', status: 'completed', conclusion: 'failure', run_started_at: '2026-01-01T00:00:00Z' },
            { id: 7, name: 'v', conclusion: 'failure' },
          ],
        });
      }
      if (path.includes('/runs/1/')) {
        return res(200, { jobs: [{ name: 'ok', conclusion: 'success' }, { name: 'test', conclusion: 'failure', steps: [{ name: 'a', conclusion: 'success' }, { name: 'Lint', conclusion: 'failure' }] }] });
      }
      if (path.includes('/runs/3/')) return res(500);
      if (path.includes('/runs/4/')) return res(200, { jobs: [{ name: 'ok', conclusion: 'success' }] });
      if (path.includes('/runs/5/')) return res(200, { jobs: [{ name: 'build', conclusion: 'failure' }] });
      if (path.includes('/runs/7/')) return res(200, { jobs: [{ name: 'j', conclusion: 'failure', steps: [{ conclusion: 'failure' }] }] });
      return res(200, null);
    });
    const out = await svc.status(dev, 'HIVE-12-x');
    expect(out.runs[6]).toMatchObject({ status: '', failedStep: 'j' });
    expect(client.get.mock.calls[0]).toEqual(['/repos/o/r/actions/runs?branch=HIVE-12-x&per_page=10', TOKEN]);
    expect(out.runs[0]).toEqual({ name: 'CI', status: 'completed', conclusion: 'failure', at: '2026-01-01T00:00:00Z', url: 'u1', failedStep: 'test: Lint' });
    expect(out.runs[1]).toEqual({ name: '', status: 'in_progress', conclusion: null, at: null, url: null });
    expect(out.runs[2]!.failedStep).toBeUndefined();
    expect(out.runs[3]!.failedStep).toBeUndefined();
    expect(out.runs[4]!.failedStep).toBe('build');
    expect(out.runs[5]!.failedStep).toBeUndefined();
    expect(out.runs[5]!.startedAt).toBe('2026-01-01T00:00:00Z');
    expect(JSON.stringify(out)).not.toContain('SECRET');
  });

  it('HIVE-217: returns annotations of failed jobs, capped and marked when cut', async () => {
    const { svc, client } = setup();
    const many = Array.from({ length: 12 }, (_, i) => ({ annotation_level: 'failure', path: 'a.ts', start_line: i, message: 'x' }));
    client.get.mockImplementation(async (path: string) => {
      if (path.startsWith('/repos/o/r/actions/runs?')) {
        return res(200, { workflow_runs: [{ id: 1, name: 'CI', status: 'completed', conclusion: 'failure' }] });
      }
      if (path.includes('/runs/1/jobs')) {
        return res(200, { jobs: [{ id: 5, name: 'screenshots', conclusion: 'failure' }, { name: 'noid', conclusion: 'failure' }] });
      }
      if (path.includes('/check-runs/5/annotations')) return res(200, many);
      return res(404);
    });
    const out = await svc.status(dev, 'HIVE-12-x');
    expect(out.runs[0]!.failures).toHaveLength(10);
    expect(out.runs[0]!.failures![0]).toBe('screenshots · a.ts:0 · x');
    expect(out.runs[0]!.failuresTruncated).toContain('gekürzt');

    client.get.mockImplementation(async (path: string) => {
      if (path.startsWith('/repos/o/r/actions/runs?')) {
        return res(200, { workflow_runs: [{ id: 1, conclusion: 'failure' }, { id: 2, conclusion: 'failure' }] });
      }
      if (path.includes('/jobs')) return res(200, { jobs: [{ id: 5, name: 'j', conclusion: 'failure' }] });
      return res(200, [{ annotation_level: 'failure', title: 'T', message: 'm'.repeat(400) }, { annotation_level: 'warning', message: 'w' }]);
    });
    const long = await svc.status(dev, 'HIVE-12-x');
    expect(long.runs[0]!.failures![0]!.length).toBeLessThanOrEqual(301);
    expect(long.runs[0]!.failuresTruncated).toBeDefined();
    expect(long.runs[1]!.failures).toBeUndefined();

    client.get.mockImplementation(async (path: string) => {
      if (path.startsWith('/repos/o/r/actions/runs?')) return res(200, { workflow_runs: [{ id: 1, conclusion: 'failure' }] });
      if (path.includes('/jobs')) return res(200, { jobs: [{ id: 5, name: 'j', conclusion: 'failure' }] });
      return res(200, [{ annotation_level: 'failure', path: 'b.ts', start_line: 3, message: 'kurz' }]);
    });
    const short = await svc.status(dev, 'HIVE-12-x');
    expect(short.runs[0]!.failures).toEqual(['j · b.ts:3 · kurz']);
    expect(short.runs[0]!.failuresTruncated).toBeUndefined();
  });

  it('HIVE-217: green or running runs and failing annotation calls give no failures, no error', async () => {
    const { svc, client } = setup();
    client.get.mockImplementation(async (path: string) => {
      if (path.startsWith('/repos/o/r/actions/runs?')) {
        return res(200, {
          workflow_runs: [
            { id: 1, status: 'completed', conclusion: 'success' },
            { id: 2, status: 'in_progress', conclusion: null },
            { id: 3, conclusion: 'failure' },
          ],
        });
      }
      if (path.includes('/jobs')) return res(200, { jobs: [{ id: 9, name: 'j', conclusion: 'failure' }] });
      return res(500);
    });
    const out = await svc.status(dev, 'HIVE-12-x');
    expect(out.runs.map((r) => r.failures)).toEqual([undefined, undefined, undefined]);
    expect(out.runs[2]!.failedStep).toBe('j');
  });

  it('copes with an empty answer and reports GitHub errors in German', async () => {
    const { svc, client } = setup();
    client.get.mockResolvedValueOnce(res(200, null));
    expect((await svc.status(orch, 'main')).runs).toEqual([]);
    client.get.mockResolvedValueOnce(res(404));
    await expect(svc.status(orch, 'main')).rejects.toThrow('GitHub 404');
    client.get.mockRejectedValueOnce(new GithubError('GitHub ist nicht erreichbar'));
    await expect(svc.status(orch, 'main')).rejects.toThrow(BadGatewayException);
    client.get.mockRejectedValueOnce(new Error('boom'));
    await expect(svc.status(orch, 'main')).rejects.toThrow('boom');
  });
});

describe('GithubCiService.run', () => {
  const flows = res(200, { workflows: [{ id: 7, name: 'CI' }, { id: 8, name: 'Update screenshots' }, { id: 9 }] });

  it('dispatches by name and logs who, ticket, workflow and branch (never the token)', async () => {
    const log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const { svc, client } = setup();
    client.get.mockResolvedValue(flows);
    client.post.mockResolvedValue(res(204));
    expect(await svc.run(dev, 'update screenshots', 'HIVE-12-x')).toEqual({ started: 'update screenshots', branch: 'HIVE-12-x' });
    expect(client.post).toHaveBeenCalledWith('/repos/o/r/actions/workflows/8/dispatches', TOKEN, { ref: 'dev', inputs: { branch: 'HIVE-12-x' } });
    await svc.run(orch, 'CI', 'main');
    expect(log.mock.calls[0]![0]).toBe('Start: developer · HIVE-12 · update screenshots · HIVE-12-x');
    expect(log.mock.calls[1]![0]).toBe('Start: orchestrator · ohne Ticket · CI · main');
    expect(JSON.stringify(log.mock.calls)).not.toContain('SECRET');
  });

  it('names the missing part and the correct call when the screenshot workflow cannot start (HIVE-192)', async () => {
    const { svc, client } = setup();
    client.get.mockResolvedValue(flows);
    client.post.mockResolvedValue(res(422));
    await expect(svc.run(dev, 'Update screenshots', 'HIVE-12-x')).rejects.toThrow(
      'gh workflow run update-screenshots.yml --ref dev -f branch=HIVE-12-x',
    );
  });

  it('explains a missing Actions right, a bad branch, a missing workflow and other failures', async () => {
    const { svc, client } = setup();
    client.get.mockResolvedValue(flows);
    client.post.mockResolvedValueOnce(res(403, { message: 'Resource not accessible by personal access token' }));
    const err = await svc.run(dev, 'CI', 'HIVE-12').catch((e: Error) => e);
    expect(err).toBeInstanceOf(ForbiddenException);
    expect((err as Error).message).toBe(CI_NO_ACTIONS_RIGHT);
    client.post.mockResolvedValueOnce(res(422));
    await expect(svc.run(dev, 'CI', 'HIVE-12')).rejects.toThrow('nicht starten');
    client.post.mockResolvedValueOnce(res(500));
    await expect(svc.run(dev, 'CI', 'HIVE-12')).rejects.toThrow('GitHub 500');
    await expect(svc.run(orch, 'Gibt es nicht', 'main')).rejects.toThrow(NotFoundException);
    client.get.mockResolvedValueOnce(res(500));
    await expect(svc.run(orch, 'CI', 'main')).rejects.toThrow('GitHub 500');
    client.get.mockResolvedValueOnce(res(200, null));
    await expect(svc.run(orch, 'CI', 'main')).rejects.toThrow(NotFoundException);
  });

  it('releases only on explicit instruction', async () => {
    const { svc, client } = setup();
    client.get.mockResolvedValue(res(200, { workflows: [{ id: 1, name: 'Release' }] }));
    client.post.mockResolvedValue(res(204));
    await expect(svc.run(orch, 'Release', 'dev')).rejects.toThrow('ausdrückliche');
    expect(client.post).not.toHaveBeenCalled();
    await svc.run(orch, 'Release', 'dev', true);
    expect(client.post).toHaveBeenCalledTimes(1);
  });

  it('passes inputs for the orchestrator only, logs them and explains a 422 in German', async () => {
    const log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const { svc, client } = setup();
    client.get.mockResolvedValue(res(200, { workflows: [{ id: 1, name: 'Release' }] }));
    client.post.mockResolvedValue(res(204));
    await svc.run(orch, 'Release', 'dev', true, { bump: 'patch' });
    expect(client.post).toHaveBeenCalledWith('/repos/o/r/actions/workflows/1/dispatches', TOKEN, { ref: 'dev', inputs: { bump: 'patch' } });
    expect(log.mock.calls[0]![0]).toBe('Start: orchestrator · ohne Ticket · Release · dev · Eingaben bump=patch');
    client.post.mockResolvedValueOnce(res(422, { message: 'Unexpected inputs provided: ["x"]' }));
    const err = await svc.run(orch, 'Release', 'dev', true, { x: '1' }).catch((e: Error) => e);
    expect((err as Error).message).toContain('Der Workflow kennt diese Eingabe nicht');
    expect((err as Error).message).not.toContain('Unexpected');
    await expect(svc.run(dev, 'CI', 'HIVE-12', false, { a: 'b' })).rejects.toThrow('nur der Orchestrator');
    await expect(svc.run(orch, 'Läufe wiederholen', 'x', false, { a: 'b' })).rejects.toThrow('keine Eingaben');
    await expect(svc.run(orch, 'CI', 'x', false, { 'a b': 'c' })).rejects.toThrow('Eingaben (a b):');
    await expect(svc.run(orch, 'CI', 'x', false, { notes: 'c'.repeat(10_001) })).rejects.toThrow('Eingaben (notes):');
    client.post.mockResolvedValueOnce(res(204));
    await svc.run(orch, 'Release', 'dev', true, { bump: 'dev', notes: 'c'.repeat(5000) });
    await expect(svc.run(orch, 'CI', 'x', false, { a: 1 as unknown as string })).rejects.toThrow('Eingaben (a):');
    const many = Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`k${i}`, 'v']));
    await expect(svc.run(orch, 'CI', 'x', false, many)).rejects.toThrow('Eingaben');
  });

  it('re-runs the failed jobs of the newest failed run (orchestrator)', async () => {
    const { svc, client } = setup();
    client.get.mockResolvedValue(res(200, { workflow_runs: [{ id: 1, conclusion: 'success' }, { id: 2, conclusion: 'failure' }] }));
    client.post.mockResolvedValue(res(201));
    expect(await svc.run(orch, 'Läufe wiederholen', 'feature/x')).toEqual({ started: 'Läufe wiederholen', branch: 'feature/x' });
    expect(client.post).toHaveBeenCalledWith('/repos/o/r/actions/runs/2/rerun-failed-jobs', TOKEN);
    client.post.mockResolvedValueOnce(res(403));
    await expect(svc.run(orch, 'Läufe wiederholen', 'x')).rejects.toThrow(CI_NO_ACTIONS_RIGHT);
    client.post.mockResolvedValueOnce(res(500));
    await expect(svc.run(orch, 'Läufe wiederholen', 'x')).rejects.toThrow('GitHub 500');
    client.get.mockResolvedValueOnce(res(200, { workflow_runs: [{ id: 1, conclusion: 'success' }] }));
    await expect(svc.run(orch, 'Läufe wiederholen', 'x')).rejects.toThrow(NotFoundException);
    client.get.mockResolvedValueOnce(res(200, null));
    await expect(svc.run(orch, 'Läufe wiederholen', 'x')).rejects.toThrow(NotFoundException);
    client.get.mockResolvedValueOnce(res(500));
    await expect(svc.run(orch, 'Läufe wiederholen', 'x')).rejects.toThrow('GitHub 500');
  });
});

describe('GithubCiService.read', () => {
  it('reads a repo path with the stored token and returns the body', async () => {
    const { svc, client } = setup();
    client.get.mockResolvedValueOnce(res(200, { ok: 1 }));
    expect(await svc.read('p1', '/tags')).toEqual({ ok: 1 });
    expect(client.get).toHaveBeenCalledWith('/repos/o/r/tags', TOKEN);
    client.get.mockResolvedValueOnce(res(500));
    await expect(svc.read('p1', '/tags')).rejects.toThrow('GitHub 500');
  });

  it('passes workflow inputs on dispatch', async () => {
    const { svc, client } = setup();
    client.get.mockResolvedValue(res(200, { workflows: [{ id: 1, name: 'Release' }] }));
    client.post.mockResolvedValue(res(204));
    await svc.run(orch, 'Release', 'dev', true, { bump: 'dev' });
    expect(client.post).toHaveBeenCalledWith('/repos/o/r/actions/workflows/1/dispatches', TOKEN, { ref: 'dev', inputs: { bump: 'dev' } });
  });
});

describe('GithubClient.post', () => {
  it('sends JSON with the bearer token; without a body none is sent', async () => {
    const { GithubClient } = await import('./github.client');
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);
    const c = new GithubClient();
    expect((await c.post('/x', TOKEN, { ref: 'a' })).status).toBe(204);
    await c.post('/y', TOKEN);
    const calls = fetchMock.mock.calls as unknown as Array<[string, RequestInit]>;
    expect(calls[0]![1]).toMatchObject({ method: 'POST', body: '{"ref":"a"}' });
    expect(calls[1]![1].body).toBeUndefined();
    vi.unstubAllGlobals();
  });
});
