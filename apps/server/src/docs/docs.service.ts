import { BadRequestException, Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { DOC_LIMITS, type DocHit, type RecordDecisionInput, type TocResult } from '@ab/shared';
import {
  GENERAL_TOPIC,
  PROJECT_NODE_ID,
  buildToc,
  subtopicId,
  topicId,
  topicOfPath,
  topicOfPaths,
  topicPathOf,
} from './topic-map';
import { randomBytes } from 'node:crypto';
import { DocGraphRepository, GRAPH, type GraphPort, type Neighbour, type NodeRow } from './doc-graph.repository';
import { cosine, EMBEDDER, type Embedder } from './embedder';
import { splitMarkdown } from './markdown';
import { buildTicketDoc, type TicketDocInput } from './ticket-doc';

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80);

export interface ExpandResult {
  node: NodeRow;
  /** titles from the topic down to the node's parent */
  topicPath: string[];
  related: (Omit<Neighbour, 'text' | 'path'> & { path?: string })[];
  /** true when this chunk is not the whole text (cut at the end or started at `offset` > 0) */
  truncated: boolean;
  /** length of the whole section text, lets the reader notice a changed text */
  totalLength: number;
  /** offset of the next chunk, null when the text is complete */
  nextOffset: number | null;
  /** direct subsections (max 20) */
  children: { id: string; title: string }[];
}

/** true when `i` points at the second half of a surrogate pair (a cut there would split a character). */
const isLowSurrogate = (s: string, i: number) => {
  const c = s.charCodeAt(i);
  return c >= 0xdc00 && c <= 0xdfff && i > 0 && s.charCodeAt(i - 1) >= 0xd800 && s.charCodeAt(i - 1) <= 0xdbff;
};

/** Neighbours shown in the web view (agents keep `DOC_LIMITS.neighbours`; a section file can have dozens of subsections). */
const WEB_NEIGHBOURS = 200;
/** The web view reads a whole page, so the TOC may go as deep as markdown headings (h1..h6 below topic and subtopic). */
export const TOC_MAX_DEPTH = 8;

/**
 * A child section is linked twice (BELONGS_TO heading tree and PART_OF topic tree); the web list shows it once.
 * BELONGS_TO wins because it names the real relation.
 */
export function dedupeRelated<T extends { id: string; direction: string; relation: string }>(rows: T[]): T[] {
  const seen = new Map<string, T>();
  for (const r of rows) {
    const key = `${r.id}|${r.direction}`;
    const old = seen.get(key);
    if (!old || (old.relation === 'PART_OF' && r.relation === 'BELONGS_TO')) seen.set(key, r);
  }
  return [...seen.values()];
}

/** F-21/F-22: search_docs, expand_doc, record_decision. Every call is scoped to one project. */
@Injectable()
export class DocsService implements OnModuleInit {
  readonly repo: DocGraphRepository;

  constructor(
    @Inject(GRAPH) graph: GraphPort,
    @Inject(EMBEDDER) private readonly embedder: Embedder,
  ) {
    this.repo = new DocGraphRepository(graph);
  }

  private schemaReady = false;
  private schemaPending: Promise<void> | null = null;

  async onModuleInit(): Promise<void> {
    // Neo4j may start later than the server: never fail the start, `ensureReady` retries on the next access.
    await this.ensureReady().catch((e: unknown) => {
      console.warn(`Doc-Graph nicht bereit: ${e instanceof Error ? e.message : String(e)}`);
    });
  }

  /** Sets the schema once; a failed attempt is retried by the next caller. Concurrent callers share one attempt. */
  ensureReady(): Promise<void> {
    if (this.schemaReady) return Promise.resolve();
    this.schemaPending ??= this.repo
      .ensureSchema()
      .then(() => {
        this.schemaReady = true;
      })
      .finally(() => {
        this.schemaPending = null;
      });
    return this.schemaPending;
  }

  /**
   * HIVE-71: makes sure Project → Topic → Subtopic exist (PART_OF) and returns the subtopic id.
   * `key` keeps subtopics apart that share a title (e.g. files with the same name in different folders).
   */
  async ensureSubtopic(projectId: string, topic: string, name: string, key: string = name): Promise<string> {
    const tid = topicId(topic);
    const sid = subtopicId(topic, key);
    await this.repo.upsertNode(projectId, { kind: 'Project', id: PROJECT_NODE_ID, title: 'Projekt' });
    await this.repo.upsertNode(projectId, { kind: 'Topic', id: tid, title: topic });
    await this.repo.upsertNode(projectId, { kind: 'Topic', id: sid, title: name });
    await this.repo.link(projectId, tid, 'PART_OF', PROJECT_NODE_ID);
    await this.repo.link(projectId, sid, 'PART_OF', tid);
    return sid;
  }

  /** HIVE-71: table of contents, topic tree cut at `depth` (1 = topics only). */
  async toc(projectId: string, depth = 2): Promise<TocResult> {
    return buildToc(await this.repo.partOf(projectId), Math.min(TOC_MAX_DEPTH, Math.max(1, depth)));
  }

  /** Entry points: top-k by vector similarity, summaries only, with their topic path. */
  async search(projectId: string, query: string, limit: number = DOC_LIMITS.defaultK): Promise<DocHit[]> {
    const q = await this.embedder.embed(query, 'query');
    const rows = await this.repo.embedded(projectId);
    const top = rows
      .map((r) => ({ r, score: cosine(q, r.embedding) }))
      .filter((x) => x.score > 0.05)
      .sort((a, b) => b.score - a.score)
      .slice(0, Math.min(limit, DOC_LIMITS.topK));
    const tree = top.length ? await this.repo.partOf(projectId) : [];
    return top.map(({ r, score }) => ({
      id: r.id,
      kind: r.kind,
      title: r.title,
      summary: clip(r.summary, DOC_LIMITS.summaryChars),
      score: Math.round(score * 1000) / 1000,
      path: topicPathOf(tree, r.id),
    }));
  }

  /**
   * One level deeper: the node's text and its direct neighbours. Agents get a capped text (token budget); the
   * web view (`full`) gets the whole text and every neighbour once.
   */
  async expand(
    projectId: string,
    id: string,
    opts: { full?: boolean; offset?: number } = {},
  ): Promise<ExpandResult | null> {
    const offset = opts.offset ?? 0;
    if (!Number.isInteger(offset) || offset < 0) throw new BadRequestException('offset muss eine ganze Zahl ≥ 0 sein');
    const node = await this.repo.node(projectId, id);
    if (!node) return null;
    const full = opts.full === true;
    const total = node.text.length;
    if (offset > total) throw new BadRequestException(`offset ${offset} liegt hinter dem Ende des Textes (Länge ${total})`);
    if (offset > 0 && offset < total && isLowSurrogate(node.text, offset))
      throw new BadRequestException(`offset ${offset} liegt mitten in einem Unicode-Zeichen`);
    const found = await this.repo.neighbours(projectId, id, WEB_NEIGHBOURS);
    const children = found
      .filter((n) => n.direction === 'in' && n.kind === 'DocSection' && (n.relation === 'BELONGS_TO' || n.relation === 'PART_OF'))
      .filter((n, i, all) => all.findIndex((m) => m.id === n.id) === i)
      .slice(0, DOC_LIMITS.neighbours)
      .map((n) => ({ id: n.id, title: clip(n.title, 80) }));
    const related = full ? dedupeRelated(found) : found.slice(0, DOC_LIMITS.neighbours);
    let text = node.text;
    let nextOffset: number | null = null;
    if (!full) {
      let end = Math.min(total, offset + DOC_LIMITS.textChars);
      if (end < total && isLowSurrogate(node.text, end)) end -= 1;
      text = node.text.slice(offset, end);
      nextOffset = end < total ? end : null;
    }
    return {
      topicPath: topicPathOf(await this.repo.partOf(projectId), id),
      node: { ...node, text, summary: clip(node.summary, DOC_LIMITS.summaryChars) },
      related: related.map(({ text: _t, ...r }) => ({ ...r, summary: clip(r.summary, DOC_LIMITS.summaryChars) })),
      truncated: nextOffset !== null || offset > 0,
      totalLength: total,
      nextOffset,
      children,
    };
  }

  /** (Re)indexes markdown files; each file replaces its earlier sections. */
  async index(projectId: string, files: { path: string; content: string }[]): Promise<{ sections: number }> {
    let count = 0;
    for (const f of files) {
      const path = f.path.replace(/\\/g, '/');
      await this.repo.deleteSectionsOf(projectId, path);
      const sections = splitMarkdown(path, f.content);
      // HIVE-71: file = subtopic of its topic, top-level headings hang below it
      const sub = await this.ensureSubtopic(
        projectId,
        topicOfPath(path) ?? GENERAL_TOPIC,
        path.split('/').pop()!.replace(/\.md$/i, ''),
        path,
      );
      for (const s of sections) {
        const summary = clip(s.text.replace(/\s+/g, ' '), DOC_LIMITS.summaryChars);
        await this.repo.upsertNode(projectId, {
          kind: 'DocSection',
          id: s.id,
          title: s.title,
          summary,
          text: s.text,
          path,
          embedding: await this.embedder.embed(`${s.title}\n${s.text}`),
        });
        if (s.parentId) await this.repo.link(projectId, s.id, 'BELONGS_TO', s.parentId);
        await this.repo.link(projectId, s.id, 'PART_OF', s.parentId ?? sub);
        count++;
      }
    }
    return { sections: count };
  }

  /** HIVE-58: doc entry of a finished ticket. Node id = ticket key, so repeated calls update the same node. */
  async upsertTicketDoc(projectId: string, input: TicketDocInput): Promise<{ id: string }> {
    const doc = buildTicketDoc(input);
    const id = `ticket:${input.key}`;
    await this.repo.upsertNode(projectId, {
      kind: 'Ticket',
      id,
      title: doc.title,
      summary: doc.summary,
      text: doc.text,
      embedding: await this.embedder.embed(`${doc.title}\n${doc.text}`),
    });
    // HIVE-71: mechanical topic from the affected paths, unclear → „Allgemein“
    const topic = topicOfPaths(input.affectedFiles);
    await this.repo.link(projectId, id, 'PART_OF', await this.ensureSubtopic(projectId, topic, 'Tickets'));
    for (const name of doc.featureIds) {
      const fid = `feat:${slug(name)}`;
      await this.repo.upsertNode(projectId, { kind: 'Feature', id: fid, title: name, summary: name, embedding: await this.embedder.embed(name) });
      await this.repo.link(projectId, id, 'AFFECTS', fid);
    }
    for (const path of input.affectedFiles.slice(0, 50)) {
      const sid = `code:${path}#`;
      await this.repo.upsertNode(projectId, { kind: 'CodeSymbol', id: sid, title: path, path });
      await this.repo.link(projectId, id, 'REFERS_TO_CODE', sid, { path, symbol: '' });
    }
    return { id };
  }

  /** F-22: Decision node linked to its ticket, symbols, affected features and an earlier decision it replaces. */
  async recordDecision(projectId: string, ticketKey: string, input: RecordDecisionInput): Promise<{ id: string }> {
    const id = `dec:${ticketKey}-${randomBytes(3).toString('hex')}`;
    const text = `${input.title}\n${input.summary}`;
    await this.repo.upsertNode(projectId, {
      kind: 'Decision',
      id,
      title: input.title,
      summary: input.summary,
      text: input.summary,
      embedding: await this.embedder.embed(text),
    });
    const topic = topicOfPaths(input.symbols.map((s) => s.path));
    await this.repo.link(projectId, id, 'PART_OF', await this.ensureSubtopic(projectId, topic, 'Entscheidungen'));
    const ticketId = `ticket:${ticketKey}`;
    // never overwrite a ticket doc entry (HIVE-58) with an empty placeholder
    if (!(await this.repo.node(projectId, ticketId)))
      await this.repo.upsertNode(projectId, { kind: 'Ticket', id: ticketId, title: ticketKey });
    await this.repo.link(projectId, id, 'BELONGS_TO', ticketId);
    for (const name of input.affects) {
      const fid = `feat:${slug(name)}`;
      if (!fid.slice(5)) continue;
      await this.repo.upsertNode(projectId, {
        kind: 'Feature',
        id: fid,
        title: name,
        summary: name,
        embedding: await this.embedder.embed(name),
      });
      await this.repo.link(projectId, id, 'AFFECTS', fid);
    }
    for (const s of input.symbols) {
      const sid = `code:${s.path}#${s.symbol ?? ''}`;
      await this.repo.upsertNode(projectId, { kind: 'CodeSymbol', id: sid, title: s.symbol ?? s.path, path: s.path });
      await this.repo.link(projectId, id, 'REFERS_TO_CODE', sid, { path: s.path, symbol: s.symbol ?? '' });
    }
    if (input.supersedes) {
      const old = await this.repo.node(projectId, input.supersedes);
      if (old?.kind === 'Decision') await this.repo.link(projectId, id, 'SUPERSEDES', old.id);
    }
    return { id };
  }
}
