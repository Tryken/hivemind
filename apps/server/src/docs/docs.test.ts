import { describe, expect, it, vi } from 'vitest';
import { DocGraphRepository, assertScoped } from './doc-graph.repository';
import { DocsService, TOC_MAX_DEPTH, dedupeRelated } from './docs.service';
import { HashEmbedder, cosine } from './embedder';
import { FakeGraph } from './fake-graph';
import { splitMarkdown } from './markdown';
import { Neo4jHttp } from './neo4j-http';

const setup = () => {
  const graph = new FakeGraph();
  return { graph, svc: new DocsService(graph, new HashEmbedder()) };
};
const dec = { title: 'Wir nutzen Neo4j', summary: 'Graph für Entscheidungen', symbols: [], affects: [], fundamental: false };

describe('assertScoped (project isolation guard)', () => {
  it('accepts scoped statements', () => {
    expect(() =>
      assertScoped('MATCH (a {projectId: $projectId, uid: $f}) MATCH (b {projectId: $projectId}) MERGE (a)-[r:X {projectId: $projectId}]->(b)'),
    ).not.toThrow();
  });
  it.each([
    'MATCH (n:Decision) RETURN n',
    'MATCH (n {uid: $uid}) RETURN n',
    'MATCH (n {projectId: $projectId})-[r]-(m {projectId: $projectId}) RETURN m',
    'MATCH (n {projectId: $projectId})-[r {projectId: $projectId}]-(m) RETURN m',
    'MATCH (n {projectId: $projectId}) MATCH (x)-[r {projectId: $projectId}]-(n) RETURN x',
    'MATCH (n {projectId: $other}) RETURN n',
  ])('rejects %s', (q) => {
    expect(() => assertScoped(q)).toThrow(/projectId/);
  });
});

describe('DocGraphRepository', () => {
  it('forces projectId into every statement and refuses an empty one', async () => {
    const run = vi.fn().mockResolvedValue([]);
    const repo = new DocGraphRepository({ run });
    await repo.node('p1', 'x');
    expect(run.mock.calls[0]![1]).toMatchObject({ projectId: 'p1', uid: 'p1:x' });
    await expect(repo.node('', 'x')).rejects.toThrow('projectId fehlt');
    await expect(repo.embedded('')).rejects.toThrow();
  });
  it('rejects unknown kinds and edges', async () => {
    const repo = new DocGraphRepository(new FakeGraph());
    await expect(repo.upsertNode('p', { kind: 'Evil) DETACH DELETE (x' as never, id: 'a', title: 'a' })).rejects.toThrow();
    await expect(repo.link('p', 'a', 'EVIL' as never, 'b')).rejects.toThrow();
  });
  it('creates constraints and indexes', async () => {
    const g = new FakeGraph();
    await new DocGraphRepository(g).ensureSchema();
    expect(g.statements.filter((s) => s.includes('CONSTRAINT')).length).toBe(7);
    expect(g.statements.some((s) => s.includes('INDEX') && s.includes('projectId'))).toBe(true);
  });
  it('every statement the service issues passes the guard', async () => {
    const { graph, svc } = setup();
    await svc.index('p', [{ path: 'docs/a.md', content: '# A\ntext\n## B\nmore' }]);
    await svc.recordDecision('p', 'HIVE-1', {
      ...dec,
      affects: ['Login'],
      symbols: [{ path: 'a.ts', symbol: 'f' }],
    });
    await svc.search('p', 'neo4j');
    await svc.expand('p', 'ticket:HIVE-1');
    for (const s of graph.statements.filter((x) => !x.startsWith('CREATE'))) expect(() => assertScoped(s)).not.toThrow();
  });
});

describe('two projects never see each other', () => {
  it('search, expand and node lookup are scoped', async () => {
    const { svc } = setup();
    await svc.index('A', [{ path: 'documentation/x.md', content: '# Geheim A\nDas Passwort-Konzept von Projekt A' }]);
    await svc.index('B', [{ path: 'documentation/x.md', content: '# Offen B\nBanane Obst' }]);
    const a = await svc.recordDecision('A', 'A-1', { ...dec, title: 'Passwort-Konzept A', summary: 'Argon2 für A' });
    const hitsB = await svc.search('B', 'Passwort-Konzept Argon2');
    expect(JSON.stringify(hitsB)).not.toContain('Geheim A');
    expect(hitsB.every((h) => !h.id.includes(a.id))).toBe(true);
    expect(await svc.expand('B', a.id)).toBeNull();
    expect(await svc.expand('A', a.id)).not.toBeNull();
    expect((await svc.search('A', 'Passwort')).length).toBeGreaterThan(0);
  });
  it('edges across projects are not created', async () => {
    const { svc, graph } = setup();
    const d = await svc.recordDecision('A', 'A-1', dec);
    await svc.repo.link('B', d.id, 'AFFECTS', d.id);
    expect(graph.edges.filter((e) => e.projectId === 'B')).toHaveLength(0);
  });
});

describe('search_docs / expand_doc', () => {
  it('finds a decision about X in two calls and caps the result size', async () => {
    const { svc } = setup();
    const d = await svc.recordDecision('p', 'HIVE-3', {
      ...dec,
      title: 'Tunnel reconnect',
      summary: 'Tunnel '.repeat(300),
      affects: ['Tunnel'],
      symbols: [{ path: 'tunnel.ts', symbol: 'connect' }],
    });
    const hits = await svc.search('p', 'Tunnel', 99);
    expect(hits[0]!.kind).toBeDefined();
    expect(hits.length).toBeLessThanOrEqual(8);
    expect(hits.find((h) => h.id === d.id)!.summary.length).toBeLessThanOrEqual(300);
    const ex = await svc.expand('p', 'feat:tunnel');
    expect(ex!.related.map((r) => r.id)).toContain(d.id);
    expect(ex!.related[0]!.direction).toBe('in');
    const exDec = await svc.expand('p', d.id);
    expect(exDec!.node.text.length).toBeLessThanOrEqual(1500);
    expect(exDec!.related.map((r) => r.relation).sort()).toEqual(['AFFECTS', 'BELONGS_TO', 'PART_OF', 'REFERS_TO_CODE']);
  });
  it('returns nothing for unrelated queries', async () => {
    const { svc } = setup();
    expect(await svc.search('p', 'zzz')).toEqual([]);
  });
});

describe('expand_doc chunked reading (HIVE-189)', () => {
  const body = 'Zeile 😀 mit Inhalt der API\n'.repeat(150);
  const id = 'doc:documentation/api.md#api';
  const subs = Array.from({ length: 3 }, (_, i) => `## Teil ${i}\nText ${i}\n`).join('');

  it('reads a long section chunk by chunk; the chunks join to the original', async () => {
    const { svc } = setup();
    await svc.index('p', [{ path: 'documentation/api.md', content: `# API\n${body}${subs}` }]);
    const first = (await svc.expand('p', id))!;
    expect(first.truncated).toBe(true);
    expect(first.totalLength).toBe(body.trim().length);
    expect(first.children.map((c) => c.title)).toEqual(['Teil 0', 'Teil 1', 'Teil 2']);
    let text = '';
    let next: number | null = 0;
    while (next !== null) {
      const r: NonNullable<Awaited<ReturnType<typeof svc.expand>>> = (await svc.expand('p', id, { offset: next }))!;
      expect(r.node.text.length).toBeLessThanOrEqual(1500);
      text += r.node.text;
      next = r.nextOffset;
    }
    expect(text).toBe(body.trim());
  });

  it('is not truncated for short sections and rejects invalid offsets', async () => {
    const { svc } = setup();
    await svc.index('p', [{ path: 'documentation/api.md', content: `# API\nkurz\n` }]);
    const r = (await svc.expand('p', id))!;
    expect(r).toMatchObject({ truncated: false, nextOffset: null, totalLength: 4, children: [] });
    await expect(svc.expand('p', id, { offset: -1 })).rejects.toThrow(/offset/);
    await expect(svc.expand('p', id, { offset: 5 })).rejects.toThrow(/offset/);
    await expect(svc.expand('p', id, { offset: 1.5 })).rejects.toThrow(/offset/);
  });

  it('rejects an offset inside a surrogate pair', async () => {
    const { svc } = setup();
    await svc.index('p', [{ path: 'documentation/api.md', content: `# API\nab😀cd\n` }]);
    await expect(svc.expand('p', id, { offset: 3 })).rejects.toThrow(/Unicode/);
  });
});

describe('expand for the web view (full)', () => {
  const intro = 'Zeile mit Inhalt der API\n'.repeat(120); // far above the 1500 characters agents get
  const subs = Array.from({ length: 15 }, (_, i) => `## Teil ${i}\nTabelle ${i}\n`).join('');
  const id = 'doc:documentation/api.md#api';

  it('returns the whole text and every subsection once; agents keep the capped text and limit', async () => {
    const { svc } = setup();
    await svc.index('p', [{ path: 'documentation/api.md', content: `# API\n${intro}${subs}` }]);

    const agent = await svc.expand('p', id);
    expect(agent!.node.text.length).toBeLessThanOrEqual(1500);
    expect(agent!.related.length).toBeLessThanOrEqual(20); // 15 subsections x 2 edges would be 30

    const web = await svc.expand('p', id, { full: true });
    expect(web!.node.text).toBe(intro.trim());
    const children = web!.related.filter((r) => r.direction === 'in');
    expect(children).toHaveLength(15);
    expect(children.every((r) => r.relation === 'BELONGS_TO')).toBe(true);
    expect(new Set(web!.related.map((r) => `${r.id}|${r.direction}`)).size).toBe(web!.related.length);
  });

  it('dedupeRelated prefers BELONGS_TO and keeps different directions apart', () => {
    const rows = [
      { id: 'a', direction: 'in', relation: 'PART_OF' },
      { id: 'a', direction: 'in', relation: 'BELONGS_TO' },
      { id: 'b', direction: 'in', relation: 'BELONGS_TO' },
      { id: 'b', direction: 'in', relation: 'PART_OF' },
      { id: 'b', direction: 'out', relation: 'AFFECTS' },
    ];
    expect(dedupeRelated(rows)).toEqual([
      { id: 'a', direction: 'in', relation: 'BELONGS_TO' },
      { id: 'b', direction: 'in', relation: 'BELONGS_TO' },
      { id: 'b', direction: 'out', relation: 'AFFECTS' },
    ]);
  });

  it('the toc reaches heading level 6 for the web (depth 8) and clamps further', async () => {
    const { svc } = setup();
    await svc.index('p', [{ path: 'documentation/x.md', content: '# A\na\n## B\nb\n### C\nc\n#### D\nd\n##### E\ne\n###### F\nf\n' }]);
    const deepest = (n: { children: unknown[] }): number =>
      1 + Math.max(0, ...(n.children as { children: unknown[] }[]).map(deepest));
    const four = await svc.toc('p', 4);
    const eight = await svc.toc('p', 99);
    expect(eight.depth).toBe(TOC_MAX_DEPTH);
    expect(deepest(four.topics[0]!)).toBe(4);
    expect(deepest(eight.topics[0]!)).toBe(8); // topic, subtopic, then six heading levels
  });
});

describe('index', () => {
  it('replaces sections of a re-indexed file and links children to parents', async () => {
    const { svc } = setup();
    expect(await svc.index('p', [{ path: 'docs\\a.md', content: '# A\nalt\n## B\nneu' }])).toEqual({ sections: 2 });
    await svc.index('p', [{ path: 'docs/a.md', content: '# A\nnur noch das' }]);
    const hits = await svc.search('p', 'nur noch das');
    expect(hits).toHaveLength(1);
    const b = await svc.expand('p', 'doc:docs/a.md#b');
    expect(b).toBeNull();
  });
  it('splitMarkdown handles intro text, fences and duplicate headings', () => {
    const s = splitMarkdown('x/readme.md', 'intro\n# T\n```\n# not a heading\n```\n## U\na\n## U\nb\n');
    expect(s.map((x) => x.id)).toEqual(['doc:x/readme.md#readme', 'doc:x/readme.md#t', 'doc:x/readme.md#u', 'doc:x/readme.md#u-2']);
    expect(s[2]!.parentId).toBe('doc:x/readme.md#t');
    expect(splitMarkdown('a.md', '')).toEqual([]);
  });
});

describe('record_decision', () => {
  it('links ticket, supersedes an older decision but ignores non-decisions', async () => {
    const { svc, graph } = setup();
    const old = await svc.recordDecision('p', 'HIVE-1', dec);
    const nu = await svc.recordDecision('p', 'HIVE-2', { ...dec, supersedes: old.id });
    await svc.recordDecision('p', 'HIVE-2', { ...dec, supersedes: 'ticket:HIVE-1', affects: ['!!!'] });
    await svc.recordDecision('p', 'HIVE-2', { ...dec, symbols: [{ path: 'only-path.ts' }], supersedes: 'dec:missing' });
    const types = graph.edges.filter((e) => e.from === `p:${nu.id}`).map((e) => e.type);
    expect(types).toContain('SUPERSEDES');
    expect(graph.edges.filter((e) => e.type === 'SUPERSEDES')).toHaveLength(1);
    expect(graph.nodes.some((n) => n.kind === 'CodeSymbol')).toBe(true);
  });
});

describe('embedder', () => {
  it('is deterministic, normalised and ranks similar text higher', () => {
    const e = new HashEmbedder();
    const a = e.embed('Tunnel reconnect token');
    expect(e.embed('Tunnel reconnect token')).toEqual(a);
    expect(Math.hypot(...a)).toBeCloseTo(1);
    expect(cosine(a, e.embed('tunnel token reconnect'))).toBeGreaterThan(cosine(a, e.embed('banana bread recipe')));
    expect(e.embed('!!!').every((x) => x === 0)).toBe(true);
  });
});

describe('Neo4jHttp', () => {
  const reply = (body: unknown, ok = true, status = 200) =>
    vi.fn().mockResolvedValue({ ok, status, json: async () => body });
  it('maps columns to rows and sends basic auth without leaking it', async () => {
    const f = reply({ results: [{ columns: ['a', 'b'], data: [{ row: [1, 'x'] }] }], errors: [] });
    const g = new Neo4jHttp('http://n:7474/', 'neo4j', 'secret', f);
    expect(await g.run('RETURN 1', {})).toEqual([{ a: 1, b: 'x' }]);
    expect(f.mock.calls[0]![0]).toBe('http://n:7474/db/neo4j/tx/commit');
    expect(f.mock.calls[0]![1].headers.authorization).toBe(`Basic ${Buffer.from('neo4j:secret').toString('base64')}`);
  });
  it('throws readable errors without the password', async () => {
    const bad = new Neo4jHttp('http://n', 'u', 'secret', reply({}, false, 401));
    await expect(bad.run('x', {})).rejects.toThrow('401');
    const err = new Neo4jHttp('http://n', 'u', 'secret', reply({ errors: [{ code: 'c', message: 'kaputt' }] }));
    await expect(err.run('x', {})).rejects.toThrow('kaputt');
    expect(await new Neo4jHttp('http://n', 'u', 'secret', reply({})).run('x', {})).toEqual([]);
  });
});
