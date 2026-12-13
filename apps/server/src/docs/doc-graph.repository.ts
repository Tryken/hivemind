import type { DecisionItem, DocEdgeKind, DocNodeKind } from '@ab/shared';
import type { PartOfRow } from './topic-map';

export type Row = Record<string, unknown>;

/** Thin port to Neo4j so the repository is testable without a database. */
export interface GraphPort {
  run(statement: string, params: Row): Promise<Row[]>;
}
export const GRAPH = Symbol('GRAPH');

export interface NodeInput {
  kind: DocNodeKind | 'CodeSymbol' | 'Topic' | 'Project';
  id: string;
  title: string;
  summary?: string;
  text?: string;
  path?: string;
  embedding?: number[];
}
export interface NodeRow {
  id: string;
  kind: string;
  title: string;
  summary: string;
  text: string;
  path: string;
}
export interface Neighbour extends NodeRow {
  relation: string;
  direction: 'out' | 'in';
}
export interface EmbeddedRow {
  id: string;
  kind: DocNodeKind;
  title: string;
  summary: string;
  embedding: number[];
}

const LABELS = ['Feature', 'Decision', 'Ticket', 'DocSection', 'CodeSymbol', 'Topic', 'Project'];
const KINDS = new Set(LABELS);
const EDGES = new Set<string>(['AFFECTS', 'SUPERSEDES', 'BELONGS_TO', 'REFERS_TO_CODE', 'PART_OF']);
const SCOPE = 'projectId: $projectId';

/**
 * Multi-tenancy guard (Neo4j Community has no multi-database): every node and relationship pattern of every
 * statement must carry `projectId: $projectId`. A bare `(a)` is only allowed for a variable that was bound
 * by a scoped pattern. Throws instead of running an unscoped statement.
 */
export function assertScoped(statement: string): void {
  const bound = new Set<string>();
  const patterns = statement.matchAll(/(?<!\w)\(\s*(\w*)\s*(?::\w+)?\s*(\{[^}]*\})?\s*\)/g);
  for (const [, v, props] of patterns) {
    if (props !== undefined) {
      if (!props.includes(SCOPE)) throw new Error(`Graph-Abfrage ohne projectId-Filter: ${statement}`);
      if (v) bound.add(v);
    } else if (!v || !bound.has(v)) {
      // `(a)` without props: fine only if bound earlier; label-only `(n:X)` never is (matched below)
      throw new Error(`Graph-Abfrage ohne projectId-Filter: ${statement}`);
    }
  }
  for (const [, props] of statement.matchAll(/(?<=-)\[\s*\w*\s*(?::\w+)?\s*(\{[^}]*\})?\s*\]/g)) {
    if (props === undefined || !props.includes(SCOPE)) throw new Error(`Graph-Beziehung ohne projectId-Filter: ${statement}`);
  }
}

const str = (v: unknown) => (typeof v === 'string' ? v : '');
const toNode = (r: Row): NodeRow => ({
  id: str(r.id),
  kind: str(r.kind),
  title: str(r.title),
  summary: str(r.summary),
  text: str(r.text),
  path: str(r.path),
});

/** All doc-graph access. `projectId` is a required first argument and is forced into every statement. */
export class DocGraphRepository {
  constructor(private readonly graph: GraphPort) {}

  /** Constraints and indexes (idempotent). Schema statements are the only ones without projectId patterns. */
  async ensureSchema(): Promise<void> {
    const stmts = LABELS.flatMap((l) => [
      `CREATE CONSTRAINT ${l.toLowerCase()}_uid IF NOT EXISTS FOR (n:${l}) REQUIRE n.uid IS UNIQUE`,
      `CREATE INDEX ${l.toLowerCase()}_project IF NOT EXISTS FOR (n:${l}) ON (n.projectId)`,
    ]);
    // HIVE-72: cosine vector indexes (384 dims, multilingual-e5-small) for docs, tickets, decisions, features
    for (const l of ['DocSection', 'Ticket', 'Decision', 'Feature'])
      stmts.push(
        `CREATE VECTOR INDEX ${l.toLowerCase()}_embedding IF NOT EXISTS FOR (n:${l}) ON (n.embedding) ` +
          `OPTIONS {indexConfig: {\`vector.dimensions\`: 384, \`vector.similarity_function\`: 'cosine'}}`,
      );
    for (const s of stmts) await this.graph.run(s, {});
  }

  private exec(projectId: string, statement: string, params: Row = {}): Promise<Row[]> {
    if (!projectId) throw new Error('projectId fehlt');
    assertScoped(statement);
    return this.graph.run(statement, { ...params, projectId });
  }

  async upsertNode(projectId: string, n: NodeInput): Promise<void> {
    if (!KINDS.has(n.kind)) throw new Error(`Unbekannter Knotentyp ${n.kind}`);
    await this.exec(
      projectId,
      `MERGE (n:${n.kind} {projectId: $projectId, uid: $uid}) SET n += $props`,
      {
        uid: `${projectId}:${n.id}`,
        props: {
          id: n.id,
          title: n.title,
          summary: n.summary ?? '',
          text: n.text ?? '',
          path: n.path ?? '',
          ...(n.embedding ? { embedding: n.embedding } : {}),
        },
      },
    );
  }

  async link(projectId: string, from: string, type: DocEdgeKind, to: string, props: Row = {}): Promise<void> {
    if (!EDGES.has(type)) throw new Error(`Unbekannter Kantentyp ${type}`);
    await this.exec(
      projectId,
      `MATCH (a {projectId: $projectId, uid: $from}) MATCH (b {projectId: $projectId, uid: $to}) ` +
        `MERGE (a)-[r:${type} {projectId: $projectId}]->(b) SET r += $props`,
      { from: `${projectId}:${from}`, to: `${projectId}:${to}`, props },
    );
  }

  /** Re-indexing a file replaces its sections. */
  async deleteSectionsOf(projectId: string, path: string): Promise<void> {
    await this.exec(projectId, `MATCH (n:DocSection {projectId: $projectId, path: $path}) DETACH DELETE n`, { path });
  }

  async node(projectId: string, id: string): Promise<NodeRow | null> {
    const rows = await this.exec(
      projectId,
      `MATCH (n {projectId: $projectId, uid: $uid}) RETURN n.id AS id, labels(n)[0] AS kind, n.title AS title, ` +
        `n.summary AS summary, n.text AS text, n.path AS path`,
      { uid: `${projectId}:${id}` },
    );
    return rows[0] ? toNode(rows[0]) : null;
  }

  async neighbours(projectId: string, id: string, limit: number): Promise<Neighbour[]> {
    const rows = await this.exec(
      projectId,
      `MATCH (n {projectId: $projectId, uid: $uid})-[r {projectId: $projectId}]-(m {projectId: $projectId}) ` +
        `RETURN m.id AS id, labels(m)[0] AS kind, m.title AS title, m.summary AS summary, '' AS text, ` +
        `m.path AS path, type(r) AS relation, startNode(r) = n AS out ORDER BY m.title LIMIT $limit`,
      { uid: `${projectId}:${id}`, limit },
    );
    return rows.map((r) => ({ ...toNode(r), relation: str(r.relation), direction: r.out ? 'out' : 'in' }));
  }

  /** HIVE-71: all PART_OF edges (child → parent) of the topic tree, entries in id order. */
  async partOf(projectId: string): Promise<PartOfRow[]> {
    const rows = await this.exec(
      projectId,
      `MATCH (c {projectId: $projectId})-[r:PART_OF {projectId: $projectId}]->(p {projectId: $projectId}) ` +
        `RETURN c.id AS id, labels(c)[0] AS kind, c.title AS title, p.id AS parent ORDER BY c.id LIMIT $limit`,
      { limit: 50000 },
    );
    return rows.map((r) => ({ id: str(r.id), kind: str(r.kind), title: str(r.title), parent: str(r.parent) }));
  }

  /** Decision nodes with their ticket key and referenced code symbols (F-22). */
  async decisions(projectId: string): Promise<DecisionItem[]> {
    const rows = await this.exec(
      projectId,
      `MATCH (d:Decision {projectId: $projectId}) ` +
        `OPTIONAL MATCH (d)-[:BELONGS_TO {projectId: $projectId}]->(t:Ticket {projectId: $projectId}) ` +
        `OPTIONAL MATCH (d)-[c:REFERS_TO_CODE {projectId: $projectId}]->(s:CodeSymbol {projectId: $projectId}) ` +
        `RETURN d.id AS id, d.title AS title, d.summary AS summary, t.title AS ticket, ` +
        `collect(DISTINCT c.path + '#' + coalesce(c.symbol, '')) AS symbols ORDER BY title LIMIT $limit`,
      { limit: 200 },
    );
    return rows.map((r) => ({
      id: str(r.id),
      title: str(r.title),
      summary: str(r.summary),
      ticketKey: str(r.ticket) || null,
      symbols: (Array.isArray(r.symbols) ? (r.symbols as unknown[]) : [])
        .filter((x): x is string => typeof x === 'string' && x.length > 1)
        .map((x) => {
          const i = x.indexOf('#');
          const symbol = x.slice(i + 1);
          return { path: x.slice(0, i), ...(symbol ? { symbol } : {}) };
        }),
    }));
  }

  /** HIVE-58: ticket doc entries (only those with a text, i.e. built from a finished ticket). */
  async ticketDocs(projectId: string): Promise<{ key: string; title: string; summary: string }[]> {
    const rows = await this.exec(
      projectId,
      `MATCH (t:Ticket {projectId: $projectId}) WHERE t.text <> '' ` +
        `RETURN t.id AS id, t.title AS title, t.summary AS summary ORDER BY t.id DESC LIMIT $limit`,
      { limit: 500 },
    );
    return rows.map((r) => ({ key: str(r.id).replace(/^ticket:/, ''), title: str(r.title), summary: str(r.summary) }));
  }

  /** All searchable nodes of the project with their vectors; ranking happens in the service. */
  async embedded(projectId: string): Promise<EmbeddedRow[]> {
    const rows = await this.exec(
      projectId,
      `MATCH (n {projectId: $projectId}) WHERE n.embedding IS NOT NULL ` +
        `RETURN n.id AS id, labels(n)[0] AS kind, n.title AS title, n.summary AS summary, n.embedding AS embedding`,
    );
    return rows.map((r) => ({ ...toNode(r), kind: r.kind as DocNodeKind, embedding: r.embedding as number[] }));
  }
}
