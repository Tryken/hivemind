import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { DocGraphRepository, type GraphPort } from './doc-graph.repository';
import { Logger } from '@nestjs/common';
import { DocsService } from './docs.service';
import { GraphError, Neo4jHttp } from './neo4j-http';
import { createTestApp, signIn } from '../test-utils';

describe('DocGraphRepository.decisions', () => {
  it('maps rows to decisions with ticket and symbols, scoped to the project', async () => {
    const run = vi.fn().mockResolvedValue([
      { id: 'dec:1', title: 'A', summary: 's', ticket: 'HIVE-9', symbols: ['a.ts#foo', 'b.ts#'] },
      { id: 'dec:2', title: 'B', summary: '', ticket: null, symbols: ['#'] },
    ]);
    const repo = new DocGraphRepository({ run } as GraphPort);
    expect(await repo.decisions('p1')).toEqual([
      { id: 'dec:1', title: 'A', summary: 's', ticketKey: 'HIVE-9', symbols: [{ path: 'a.ts', symbol: 'foo' }, { path: 'b.ts' }] },
      { id: 'dec:2', title: 'B', summary: '', ticketKey: null, symbols: [] },
    ]);
    expect(run.mock.calls[0]![1]).toMatchObject({ projectId: 'p1' });
  });
});

describe('Neo4jHttp errors', () => {
  const http = (fetchFn: typeof fetch) => new Neo4jHttp('http://x:7474/', 'neo4j', 'geheim-pw', fetchFn);
  const json = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status }));

  it('maps rows, and names status / Cypher code without the password', async () => {
    const ok = http(() => json({ results: [{ columns: ['a'], data: [{ row: [1] }] }] }));
    expect(await ok.run('RETURN 1', {})).toEqual([{ a: 1 }]);
    expect(await http(() => json({ results: [] })).run('x', {})).toEqual([]);

    const bad = await http(() => json({}, 401)).run('x', {}).catch((e: unknown) => e);
    expect(bad).toBeInstanceOf(GraphError);
    expect((bad as GraphError).status).toBe(401);
    expect((bad as GraphError).message).toBe('Neo4j antwortet mit HTTP 401');

    const cypher = await http(() => json({ errors: [{ code: 'Neo.ClientError.Statement.SyntaxError', message: 'Invalid input' }] }))
      .run('x', {})
      .catch((e: unknown) => e as GraphError);
    expect((cypher as GraphError).message).toBe('Neo4j Neo.ClientError.Statement.SyntaxError: Invalid input');
  });

  it('turns network errors into a GraphError without leaking credentials', async () => {
    const err = Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } });
    const e1 = (await http(() => Promise.reject(err)).run('x', {}).catch((e: unknown) => e)) as GraphError;
    expect(e1.message).toBe('Neo4j nicht erreichbar (ENOTFOUND)');
    expect(e1.message).not.toContain('geheim-pw');
    const e2 = (await http(() => Promise.reject(new Error('boom'))).run('x', {}).catch((e: unknown) => e)) as GraphError;
    expect(e2.message).toBe('Neo4j nicht erreichbar');
  });
});

describe('DocsService.ensureReady', () => {
  it('retries the schema after a failed attempt and sets it only once on success', async () => {
    const run = vi.fn().mockRejectedValueOnce(new Error('down')).mockResolvedValue([]);
    const svc = new DocsService({ run } as GraphPort, { embed: () => [] } as never);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await svc.onModuleInit(); // does not throw while Neo4j is down
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
    await Promise.all([svc.ensureReady(), svc.ensureReady()]);
    const calls = run.mock.calls.length;
    await svc.ensureReady();
    expect(run.mock.calls.length).toBe(calls);
    expect(calls).toBeGreaterThan(1);
  });

  it('logs non-Error failures on start', async () => {
    const svc = new DocsService({ run: () => Promise.reject('nope') } as GraphPort, { embed: () => [] } as never);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await svc.onModuleInit();
    expect(String(warn.mock.calls[0]![0])).toContain('nope');
    warn.mockRestore();
  });
});

describe('docs view endpoints', () => {
  let app: NestFastifyApplication;
  let cookies: Record<string, string>;

  beforeEach(async () => {
    app = await createTestApp();
    cookies = await signIn(app);
    await app.inject({ method: 'POST', url: '/api/projects', payload: { name: 'Cozy', key: 'CBS' }, cookies });
  });
  afterEach(() => app.close());

  const get = (url: string) => app.inject({ method: 'GET', url: `/api/projects/CBS/docs${url}`, cookies });

  it('requires a session', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/projects/CBS/docs' });
    expect(res.statusCode).toBe(401);
  });

  it('returns the project document', async () => {
    expect((await get('')).json()).toEqual({ projectDoc: '' });
    expect((await app.inject({ method: 'GET', url: '/api/projects/NOPE/docs', cookies })).statusCode).toBe(404);
  });

  it('search uses the graph (F-21): hits with path, validated query', async () => {
    const svc = app.get(DocsService);
    vi.spyOn(svc, 'ensureReady').mockResolvedValue();
    const hit = { id: 'doc:a', kind: 'DocSection', title: 'Auth', summary: 's', score: 0.9, path: ['Dokumentation', 'api'] };
    const spy = vi.spyOn(svc, 'search').mockResolvedValue([hit] as never);
    expect((await get('/search?q=auth')).json()).toEqual({ hits: [hit], stub: false });
    expect(spy).toHaveBeenCalledWith(expect.any(String), 'auth');
    expect((await get('/search')).statusCode).toBe(400);
  });

  it('serves the toc with a validated depth and 404 for unknown projects', async () => {
    const svc = app.get(DocsService);
    vi.spyOn(svc, 'ensureReady').mockResolvedValue();
    const spy = vi.spyOn(svc, 'toc').mockResolvedValue({ depth: 3, total: 0, topics: [] } as never);
    expect((await get('/toc?depth=3')).json()).toMatchObject({ depth: 3, topics: [] });
    expect(spy).toHaveBeenCalledWith(expect.any(String), 3);
    expect((await get('/toc?depth=x')).statusCode).toBe(400);
    await get('/toc?depth=8');
    expect(spy).toHaveBeenLastCalledWith(expect.any(String), 8);
    expect((await get('/toc?depth=9')).statusCode).toBe(400);
    expect((await app.inject({ method: 'GET', url: '/api/projects/NOPE/docs/toc', cookies })).statusCode).toBe(404);
  });

  it('lists decisions via the repository', async () => {
    const items = [{ id: 'dec:1', title: 'A', summary: 's', ticketKey: 'CBS-1', symbols: [] }];
    const svc = app.get(DocsService);
    vi.spyOn(svc, 'ensureReady').mockResolvedValue();
    const spy = vi.spyOn(svc.repo, 'decisions').mockResolvedValue(items);
    expect((await get('/decisions')).json()).toEqual({ state: 'ok', items });
    spy.mockResolvedValue([]);
    expect((await get('/decisions')).json()).toEqual({ state: 'empty', items: [] });
  });

  it('reports an unreachable graph as unavailable and logs the cause without the password', async () => {
    const svc = app.get(DocsService);
    vi.spyOn(svc, 'ensureReady').mockResolvedValue();
    vi.spyOn(svc.repo, 'decisions').mockRejectedValue(new GraphError('Neo4j antwortet mit HTTP 401', 401));
    const log = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const res = await get('/decisions');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ state: 'unavailable', items: [] });
    expect(String(log.mock.calls[0]![0])).toContain('HTTP 401');
    log.mockRestore();
  });

  it('logs non-Error failures too', async () => {
    const svc = app.get(DocsService);
    vi.spyOn(svc, 'ensureReady').mockRejectedValue('kaputt');
    const log = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    expect((await get('/decisions')).json().state).toBe('unavailable');
    expect(String(log.mock.calls[0]![0])).toContain('kaputt');
    log.mockRestore();
  });

  it('expands a node and answers 404 for unknown ids', async () => {
    const svc = app.get(DocsService);
    vi.spyOn(svc, 'expand').mockResolvedValueOnce({
      topicPath: [],
      node: { id: 'n1', kind: 'Decision', title: 'T', summary: 's', text: 'txt', path: '' },
      related: [{ id: 'n2', kind: 'Ticket', title: 'CBS-1', summary: '', relation: 'BELONGS_TO', direction: 'out' }],
      truncated: false,
      totalLength: 3,
      nextOffset: null,
      children: [],
    });
    const ok = (await get('/nodes/n1')).json();
    // the page asks for the whole text, not the capped agent excerpt
    expect(vi.mocked(svc.expand)).toHaveBeenCalledWith(expect.any(String), 'n1', { full: true });
    expect(ok.node.text).toBe('txt');
    expect(ok.related[0].relation).toBe('BELONGS_TO');
    vi.spyOn(svc, 'expand').mockResolvedValueOnce(null);
    expect((await get('/nodes/zzz')).statusCode).toBe(404);
  });
});
