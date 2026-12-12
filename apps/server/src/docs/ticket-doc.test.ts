import { describe, expect, it, vi } from 'vitest';
import type { BoardEvent } from '@ab/shared';
import { DocsRebuildService } from './docs-rebuild.service';
import { DocsService } from './docs.service';
import { DocsViewService, StubDocSearch } from './docs-view.service';
import { HashEmbedder } from './embedder';
import { FakeGraph } from './fake-graph';
import { buildTicketDoc, type TicketDocInput } from './ticket-doc';
import { TicketDocService } from './ticket-doc.service';

const ticket: TicketDocInput = {
  key: 'HIVE-7',
  title: 'Doku füllen',
  description: '## Ziel\nDer Graph wird gefüllt (F-21).\n\n## Akzeptanzkriterien\n- [x] Knoten pro Ticket\n- [ ] Rebuild\n- [X] Config\n\n## Risiken\nkeine',
  affectedFiles: ['apps/server/a.ts'],
  comments: [
    { authorRole: 'developer', body: 'alt' },
    { authorRole: 'developer', body: 'Neu gebaut, F-22 betroffen' },
    { authorRole: 'reviewer', body: 'Gemerged' },
    { authorRole: 'user', body: 'Danke' },
  ],
};

describe('buildTicketDoc', () => {
  it('assembles goal, checked criteria, last dev/reviewer comment, files and F-IDs', () => {
    const d = buildTicketDoc(ticket);
    expect(d.title).toBe('HIVE-7: Doku füllen');
    expect(d.summary).toBe('Der Graph wird gefüllt (F-21).');
    expect(d.text).toContain('- Knoten pro Ticket');
    expect(d.text).toContain('- Config');
    expect(d.text).not.toContain('- Rebuild');
    expect(d.text).toContain('Neu gebaut');
    expect(d.text).not.toContain('alt\n');
    expect(d.text).toContain('Gemerged');
    expect(d.text).toContain('- apps/server/a.ts');
    expect(d.featureIds).toEqual(['F-21', 'F-22']);
  });

  it('falls back to the first paragraph and skips empty sections', () => {
    const d = buildTicketDoc({ key: 'H-1', title: 'T', description: 'Erster Absatz\n\nZweiter', affectedFiles: [], comments: [] });
    expect(d.summary).toBe('Erster Absatz');
    expect(d.text).not.toContain('## Umgesetzt');
    expect(d.text).not.toContain('## Betroffene Dateien');
    expect(d.featureIds).toEqual([]);
    const e = buildTicketDoc({ key: 'H-2', title: 'T', description: '## Ziel\n\n## Next\nx', affectedFiles: [], comments: [] });
    expect(e.summary).toBe('T');
    const long = buildTicketDoc({ ...ticket, description: 'x'.repeat(500), comments: [] });
    expect(long.summary.length).toBe(300);
  });
});

describe('DocsService.upsertTicketDoc', () => {
  it('is idempotent per ticket key and keeps decisions linked to the ticket', async () => {
    const graph = new FakeGraph();
    const svc = new DocsService(graph, new HashEmbedder());
    await svc.upsertTicketDoc('p', ticket);
    await svc.upsertTicketDoc('p', { ...ticket, title: 'Neu' });
    await svc.recordDecision('p', 'HIVE-7', { title: 'd', summary: 's', symbols: [], affects: [], fundamental: false });
    const tickets = graph.nodes.filter((n) => n.kind === 'Ticket');
    expect(tickets).toHaveLength(1);
    expect(tickets[0]!.props.title).toBe('HIVE-7: Neu');
    expect(tickets[0]!.props.text).not.toBe('');
    expect(graph.edges.some((e) => e.type === 'AFFECTS')).toBe(true);
    expect(graph.edges.some((e) => e.type === 'REFERS_TO_CODE')).toBe(true);
    const view = new DocsViewService(svc, new StubDocSearch());
    const res = await view.ticketDocs('p');
    expect(res.state).toBe('ok');
    expect(res.items[0]!.key).toBe('HIVE-7');
    expect((await view.ticketDocs('other')).state).toBe('empty');
  });

  it('reports unavailable when the graph fails', async () => {
    const svc = new DocsService({ run: () => Promise.reject(new Error('down')) }, new HashEmbedder());
    expect((await new DocsViewService(svc, new StubDocSearch()).ticketDocs('p')).state).toBe('unavailable');
  });
});

const src = { projectId: 'p', key: 'HIVE-7', title: 'T', description: '', affectedFiles: [], comments: [] };

describe('TicketDocService', () => {
  const entered = (columnId: string): BoardEvent => ({ name: 'ticket.entered', data: { ticketId: 't1', projectId: 'p', columnId } });
  const make = (found = true) => {
    const upsert = vi.fn().mockResolvedValue({ id: 'x' });
    const board = {
      columnsOf: vi.fn().mockResolvedValue([{ id: 'c-done', name: 'Fertig' }, { id: 'c-new', name: 'Neu' }]),
      ticketDocSource: vi.fn().mockResolvedValue(found ? src : null),
      finishedTicketIds: vi.fn().mockResolvedValue(['a', 'b']),
    };
    const docs = { ensureReady: vi.fn().mockResolvedValue(undefined), upsertTicketDoc: upsert };
    let listener: ((e: BoardEvent) => void) | undefined;
    const events = { subscribe: vi.fn((l: (e: BoardEvent) => void) => ((listener = l), vi.fn())) };
    const svc = new TicketDocService(events as never, board as never, docs as never);
    return { svc, board, upsert, events, fire: (e: BoardEvent) => listener?.(e) };
  };

  it('writes the node only when a ticket enters Fertig', async () => {
    const { svc, upsert } = make();
    await svc.onEvent(entered('c-new'));
    await svc.onEvent(entered('unknown'));
    await svc.onEvent({ name: 'project.upserted' } as BoardEvent);
    expect(upsert).not.toHaveBeenCalled();
    await svc.onEvent(entered('c-done'));
    expect(upsert).toHaveBeenCalledWith('p', src);
  });

  it('never throws when the graph fails and subscribes/unsubscribes', async () => {
    const { svc, upsert, events } = make();
    upsert.mockRejectedValue(new Error('graph down'));
    svc.onModuleInit();
    expect(events.subscribe).toHaveBeenCalled();
    await expect(svc.onEvent(entered('c-done'))).resolves.toBeUndefined();
    svc.onModuleDestroy();
    new TicketDocService(events as never, {} as never, {} as never).onModuleDestroy();
  });

  it('rebuild processes all finished tickets with progress; missing tickets are skipped', async () => {
    const { svc, board } = make();
    const progress = vi.fn();
    expect(await svc.rebuild('p', progress)).toBe(2);
    expect(progress).toHaveBeenLastCalledWith(2, 2);
    board.ticketDocSource.mockResolvedValue(null);
    expect(await svc.rebuild('p')).toBe(0);
  });
});

describe('DocsRebuildService', () => {
  it('runs once per project, reports progress, done and failure', async () => {
    let finish!: () => void;
    const rebuild = vi.fn((_p: string, cb: (d: number, t: number) => void) => {
      cb(1, 2);
      return new Promise<number>((r) => (finish = () => r(2)));
    });
    const svc = new DocsRebuildService({ rebuild } as never);
    expect(svc.state('p').status).toBe('idle');
    svc.start('p');
    svc.start('p');
    expect(rebuild).toHaveBeenCalledTimes(1);
    expect(svc.state('p')).toMatchObject({ status: 'running', done: 1, total: 2 });
    finish();
    await new Promise((r) => setImmediate(r));
    expect(svc.state('p').status).toBe('done');
    rebuild.mockRejectedValueOnce(new Error('boom'));
    svc.start('p');
    await new Promise((r) => setImmediate(r));
    expect(svc.state('p')).toMatchObject({ status: 'failed', error: 'boom' });
  });
});
