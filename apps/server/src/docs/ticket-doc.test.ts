import { describe, expect, it, vi } from 'vitest';
import type { BoardEvent } from '@ab/shared';
import { RepoReadError } from '../github/github-repo-reader';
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

  it('rebuild reports the total before the first ticket', async () => {
    const { svc } = make();
    const progress = vi.fn();
    await svc.rebuild('p', progress);
    expect(progress).toHaveBeenNthCalledWith(1, 0, 2);
  });

  it('rebuild fails with a reason when a step hangs', async () => {
    const { svc, board } = make();
    board.ticketDocSource.mockReturnValue(new Promise(() => undefined));
    await expect(svc.rebuild('p', undefined, 20)).rejects.toThrow('Zeitüberschreitung');
  });
});

describe('DocsRebuildService', () => {
  it('runs once per project, reports progress, done and failure', async () => {
    let finish!: () => void;
    const rebuild = vi.fn((_p: string, cb: (d: number, t: number) => void) => {
      cb(1, 2);
      return new Promise<number>((r) => (finish = () => r(2)));
    });
    const board = { projectById: vi.fn(async () => ({ machineId: null, repoPath: null, agentConfig: null })) };
    const svc = new DocsRebuildService({ rebuild } as never, {} as never, board as never, {} as never);
    expect(svc.state('p').status).toBe('idle');
    svc.start('p');
    svc.start('p');
    expect(rebuild).toHaveBeenCalledTimes(1);
    expect(svc.state('p')).toMatchObject({ status: 'running', done: 1, total: 2 });
    finish();
    await new Promise((r) => setTimeout(r, 5));
    expect(svc.state('p')).toMatchObject({ status: 'done', repo: { status: 'skipped' } });
    rebuild.mockRejectedValueOnce(new Error('boom'));
    svc.start('p');
    await new Promise((r) => setTimeout(r, 5));
    expect(svc.state('p')).toMatchObject({ status: 'failed', error: 'boom' });
  });

  describe('repo docs of the machine', () => {
    const files = [
      { path: 'docs/a.md', content: '# A' },
      { path: 'documentation/b.md', content: '# B' },
    ];
    const make = (online: () => boolean, call: ReturnType<typeof vi.fn>) => {
      const docs = { index: vi.fn(async () => ({ sections: 1 })) };
      const board = {
        projectById: vi.fn(async () => ({ machineId: 'm1', repoPath: '/r', agentConfig: { baseBranch: 'main' } })),
      };
      const machines = { hub: { isOnline: online, call } };
      const svc = new DocsRebuildService({ rebuild: vi.fn(async () => 0) } as never, docs as never, board as never, machines as never);
      svc.waitMs = 1;
      return { svc, docs };
    };
    const settle = () => new Promise((r) => setTimeout(r, 30));

    it('asks the machine for all files (force) and indexes them with progress', async () => {
      const call = vi.fn(async () => ({ files, skipped: 0 }));
      const { svc, docs } = make(() => true, call);
      svc.start('p');
      await settle();
      expect(call).toHaveBeenCalledWith('m1', 'docs.collect', { repoPath: '/r', baseBranch: 'main', force: true }, 120_000);
      expect(docs.index).toHaveBeenCalledWith('p', files);
      expect(svc.state('p')).toMatchObject({ status: 'done', repo: { status: 'done', done: 2, total: 2 } });
    });

    it('stays waiting while the machine is offline and continues once it is online', async () => {
      let online = false;
      const call = vi.fn(async () => ({ files, skipped: 0 }));
      const { svc } = make(() => online, call);
      svc.start('p');
      await settle();
      expect(svc.state('p')).toMatchObject({ status: 'running', repo: { status: 'waiting' } });
      expect(call).not.toHaveBeenCalled();
      online = true;
      await settle();
      expect(svc.state('p')).toMatchObject({ status: 'done', repo: { status: 'done' } });
    });

    it('marks the run failed when the machine call fails', async () => {
      const { svc } = make(() => true, vi.fn(async () => Promise.reject(new Error('Rechner weg'))));
      svc.start('p');
      await settle();
      expect(svc.state('p')).toMatchObject({ status: 'failed', error: 'Rechner weg', repo: { status: 'failed' } });
    });
  });

  describe('repo docs from GitHub (HIVE-133)', () => {
    const settle = () => new Promise((r) => setTimeout(r, 30));
    const make = (reader: unknown, machine: { online: boolean; call: ReturnType<typeof vi.fn> }) => {
      const docs = { index: vi.fn(async () => ({ sections: 1 })) };
      const board = { projectById: vi.fn(async () => ({ machineId: 'm1', repoPath: '/r', agentConfig: { baseBranch: 'main' } })) };
      const machines = { hub: { isOnline: () => machine.online, call: machine.call } };
      const svc = new DocsRebuildService({ rebuild: vi.fn(async () => 0) } as never, docs as never, board as never, machines as never, reader as never);
      return { svc, docs };
    };

    it('indexes docs/ and documentation/ from GitHub with the machine offline', async () => {
      const snapshot = vi.fn(async (_p: string, _r: string, folder: string, accept: (r: string) => boolean) => {
        expect(accept('x.md')).toBe(true);
        expect(accept('x.png')).toBe(false);
        expect(accept('../x.md')).toBe(false);
        expect(accept('/x.md')).toBe(false);
        expect(accept('a\\x.md')).toBe(false);
        return { commit: 'abc123', files: [{ path: 'x.md', sha: `${folder.length}`.padEnd(40, '0'), size: 3 }] };
      });
      const reader = { snapshot, blob: vi.fn(async () => Buffer.from('# X')) };
      const call = vi.fn();
      const { svc, docs } = make(reader, { online: false, call });
      svc.start('p');
      await settle();
      expect(call).not.toHaveBeenCalled();
      expect(docs.index).toHaveBeenCalledWith('p', [
        { path: 'docs/x.md', content: '# X' },
        { path: 'documentation/x.md', content: '# X' },
      ]);
      expect(svc.state('p')).toMatchObject({ status: 'done', repo: { status: 'done', source: 'github', ref: 'main', commit: 'abc123' } });
    });

    it.each([
      ['rate limit', new RepoReadError('GitHub-Limit erreicht'), 'GitHub-Limit erreicht'],
      ['network error', new Error('ECONNRESET'), 'GitHub konnte nicht gelesen werden'],
    ])('falls back to the machine on %s', async (_n, err, reason) => {
      const reader = { snapshot: vi.fn(async () => Promise.reject(err)), blob: vi.fn() };
      const call = vi.fn(async () => ({ files: [{ path: 'docs/a.md', content: '# A' }], skipped: 0 }));
      const { svc, docs } = make(reader, { online: true, call });
      svc.start('p');
      await settle();
      expect(docs.index).toHaveBeenCalledWith('p', [{ path: 'docs/a.md', content: '# A' }]);
      expect(svc.state('p')).toMatchObject({
        status: 'done',
        repo: { status: 'done', source: 'machine', fallbackReason: reason },
      });
    });

    it('skips when GitHub fails and there is no machine', async () => {
      const reader = { snapshot: vi.fn(async () => Promise.reject(new RepoReadError('kein Token'))), blob: vi.fn() };
      const { svc } = make(reader, { online: false, call: vi.fn() });
      const board = { projectById: vi.fn(async () => ({ machineId: null, repoPath: null, agentConfig: null })) };
      (svc as never as { board: unknown }).board = board;
      svc.start('p');
      await settle();
      expect(svc.state('p')).toMatchObject({ status: 'done', repo: { status: 'skipped', fallbackReason: 'kein Token' } });
    });
  });
});
