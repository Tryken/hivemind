import { describe, expect, it } from 'vitest';
import { DocsService } from './docs.service';
import { HashEmbedder } from './embedder';
import { FakeGraph } from './fake-graph';
import { buildToc, topicOfPath, topicOfPaths, topicPathOf } from './topic-map';

const setup = () => {
  const graph = new FakeGraph();
  return { graph, svc: new DocsService(graph, new HashEmbedder()) };
};
const ticket = (key: string, files: string[]) => ({
  key,
  title: `Ticket ${key}`,
  description: 'Beschreibung',
  comments: [],
  affectedFiles: files,
  featureIds: [],
}) as never;

describe('topic mapping', () => {
  it('maps paths by prefix, also with backslashes and ./', () => {
    expect(topicOfPath('apps/server/src/a.ts')).toBe('Server');
    expect(topicOfPath('.\\apps\\web\\x.tsx')).toBe('Web');
    expect(topicOfPath('docs/spec.md')).toBe('Projektdoku');
    expect(topicOfPath('README.md')).toBeNull();
  });
  it('picks the majority topic, unclear → Allgemein', () => {
    expect(topicOfPaths(['apps/web/a', 'apps/server/b', 'apps/server/c'])).toBe('Server');
    expect(topicOfPaths(['apps/web/a', 'apps/server/b'])).toBe('Web');
    expect(topicOfPaths(['x.txt'])).toBe('Allgemein');
    expect(topicOfPaths([])).toBe('Allgemein');
  });
});

describe('topic tree', () => {
  it('hangs repo docs below topic → file → headings and cuts the toc by depth', async () => {
    const { svc } = setup();
    await svc.index('p1', [
      { path: 'docs/spec.md', content: '# Spec\nText\n## F-1\nDetails\n' },
      { path: 'documentation/guide.md', content: 'Nur Text' },
    ]);
    const d4 = await svc.toc('p1', 4);
    expect(d4.total).toBe(3);
    const proj = d4.topics.find((t) => t.title === 'Projektdoku')!;
    expect(proj).toMatchObject({ type: 'topic', count: 2 });
    const file = proj.children[0]!;
    expect(file).toMatchObject({ type: 'subtopic', title: 'spec' });
    expect(file.children[0]).toMatchObject({ type: 'entry', entryKind: 'DocSection', title: 'Spec' });
    expect(file.children[0]!.children[0]!.title).toBe('F-1');

    const d1 = await svc.toc('p1', 1);
    expect(d1.topics.every((t) => t.children.length === 0)).toBe(true);
    const d2 = await svc.toc('p1', 2);
    expect(d2.topics[0]!.children[0]!.children).toEqual([]);
    expect((await svc.toc('p1')).depth).toBe(2);
  });

  it('assigns tickets by paths and decisions, unclear → Allgemein', async () => {
    const { svc } = setup();
    await svc.upsertTicketDoc('p1', ticket('A-1', ['apps/server/src/x.ts']));
    await svc.upsertTicketDoc('p1', ticket('A-2', ['foo.txt']));
    await svc.recordDecision('p1', 'A-1', {
      title: 'Wahl',
      summary: 'Warum',
      symbols: [{ path: 'apps/web/a.tsx' }],
      affects: [],
      fundamental: false,
    });
    const toc = await svc.toc('p1', 3);
    const by = (t: string) => toc.topics.find((x) => x.title === t)!;
    expect(by('Server').children[0]).toMatchObject({ title: 'Tickets', count: 1 });
    expect(by('Allgemein').children[0]!.children[0]!.title).toMatch(/A-2/);
    expect(by('Web').children[0]).toMatchObject({ title: 'Entscheidungen', count: 1 });
  });

  it('is project scoped and drops emptied subtopics after a file is re-indexed without content', async () => {
    const { svc } = setup();
    await svc.index('p1', [{ path: 'docs/a.md', content: '# A\nx' }]);
    expect((await svc.toc('p2')).total).toBe(0);
    await svc.index('p1', [{ path: 'docs/a.md', content: '' }]);
    expect((await svc.toc('p1')).topics).toEqual([]);
  });

  it('search and expand return the topic path', async () => {
    const { svc } = setup();
    await svc.index('p1', [{ path: 'docs/spec.md', content: '# Spec\n## Warteschlange\nPriorität der Agenten' }]);
    const hits = await svc.search('p1', 'Warteschlange Agenten');
    const hit = hits.find((h) => h.title === 'Warteschlange')!;
    expect(hit.path).toEqual(['Projektdoku', 'spec', 'Spec']);
    const r = await svc.expand('p1', hit.id);
    expect(r!.topicPath).toEqual(['Projektdoku', 'spec', 'Spec']);
  });

  it('topicPathOf stops on unknown parents and cycles', () => {
    const rows = [
      { id: 'a', kind: 'X', title: 'A', parent: 'b' },
      { id: 'b', kind: 'X', title: 'B', parent: 'a' },
      { id: 'c', kind: 'X', title: 'C', parent: 'zzz' },
    ];
    expect(topicPathOf(rows, 'a')).toEqual(['B', 'A']);
    expect(topicPathOf(rows, 'c')).toEqual([]);
    expect(buildToc([], 2)).toEqual({ depth: 2, total: 0, topics: [] });
  });
});
