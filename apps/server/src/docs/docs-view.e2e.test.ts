import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { DocGraphRepository, type GraphPort } from './doc-graph.repository';
import { DocsService } from './docs.service';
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

  it('search is a stub: empty hits, stub flag, validated query', async () => {
    const res = await get('/search?q=auth');
    expect(res.json()).toEqual({ hits: [], stub: true });
    expect((await get('/search')).statusCode).toBe(400);
  });

  it('lists decisions via the repository', async () => {
    const items = [{ id: 'dec:1', title: 'A', summary: 's', ticketKey: 'CBS-1', symbols: [] }];
    vi.spyOn(app.get(DocsService).repo, 'decisions').mockResolvedValue(items);
    expect((await get('/decisions')).json()).toEqual(items);
  });

  it('expands a node and answers 404 for unknown ids', async () => {
    const svc = app.get(DocsService);
    vi.spyOn(svc, 'expand').mockResolvedValueOnce({
      node: { id: 'n1', kind: 'Decision', title: 'T', summary: 's', text: 'txt', path: '' },
      related: [{ id: 'n2', kind: 'Ticket', title: 'CBS-1', summary: '', relation: 'BELONGS_TO', direction: 'out' }],
    });
    const ok = (await get('/nodes/n1')).json();
    expect(ok.node.text).toBe('txt');
    expect(ok.related[0].relation).toBe('BELONGS_TO');
    vi.spyOn(svc, 'expand').mockResolvedValueOnce(null);
    expect((await get('/nodes/zzz')).statusCode).toBe(404);
  });
});
