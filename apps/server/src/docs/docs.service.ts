import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { DOC_LIMITS, type DocHit, type RecordDecisionInput } from '@ab/shared';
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
  related: (Omit<Neighbour, 'text' | 'path'> & { path?: string })[];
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

  /** Entry points: top-k by vector similarity, summaries only. */
  async search(projectId: string, query: string, limit: number = DOC_LIMITS.defaultK): Promise<DocHit[]> {
    const q = await this.embedder.embed(query, 'query');
    const rows = await this.repo.embedded(projectId);
    return rows
      .map((r) => ({ r, score: cosine(q, r.embedding) }))
      .filter((x) => x.score > 0.05)
      .sort((a, b) => b.score - a.score)
      .slice(0, Math.min(limit, DOC_LIMITS.topK))
      .map(({ r, score }) => ({
        id: r.id,
        kind: r.kind,
        title: r.title,
        summary: clip(r.summary, DOC_LIMITS.summaryChars),
        score: Math.round(score * 1000) / 1000,
      }));
  }

  /** One level deeper: the node's text (capped) and its direct neighbours. */
  async expand(projectId: string, id: string): Promise<ExpandResult | null> {
    const node = await this.repo.node(projectId, id);
    if (!node) return null;
    const related = await this.repo.neighbours(projectId, id, DOC_LIMITS.neighbours);
    return {
      node: { ...node, text: clip(node.text, DOC_LIMITS.textChars), summary: clip(node.summary, DOC_LIMITS.summaryChars) },
      related: related.map(({ text: _t, ...r }) => ({ ...r, summary: clip(r.summary, DOC_LIMITS.summaryChars) })),
    };
  }

  /** (Re)indexes markdown files; each file replaces its earlier sections. */
  async index(projectId: string, files: { path: string; content: string }[]): Promise<{ sections: number }> {
    let count = 0;
    for (const f of files) {
      const path = f.path.replace(/\\/g, '/');
      await this.repo.deleteSectionsOf(projectId, path);
      const sections = splitMarkdown(path, f.content);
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
