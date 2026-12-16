import { z } from 'zod';

// ---------- doc graph (F-21, F-22) ----------
export const DOC_NODE_KINDS = ['Feature', 'Decision', 'Ticket', 'DocSection'] as const;
export type DocNodeKind = (typeof DOC_NODE_KINDS)[number];

export const DOC_EDGE_KINDS = ['AFFECTS', 'SUPERSEDES', 'BELONGS_TO', 'REFERS_TO_CODE', 'PART_OF'] as const;
export type DocEdgeKind = (typeof DOC_EDGE_KINDS)[number];

/** Token budget: results are capped so expand_doc cannot flood the agent's context. */
export const DOC_LIMITS = { topK: 8, defaultK: 5, summaryChars: 300, textChars: 1500, neighbours: 20 } as const;

export const CodeRefSchema = z.object({
  path: z.string().trim().min(1).max(300),
  symbol: z.string().trim().max(200).optional(),
});
export type CodeRef = z.infer<typeof CodeRefSchema>;

export const RecordDecisionInputSchema = z.object({
  title: z.string().trim().min(1).max(200),
  /** What was decided and why, short. */
  summary: z.string().trim().min(1).max(2000),
  symbols: z.array(CodeRefSchema).max(30).default([]),
  /** Feature names or doc node ids this decision affects. */
  affects: z.array(z.string().trim().min(1).max(200)).max(20).default([]),
  /** Id of an earlier decision this one replaces. */
  supersedes: z.string().trim().min(1).max(100).optional(),
  /** Fundamental change: also appended to the project document. */
  fundamental: z.boolean().default(false),
});
export type RecordDecisionInput = z.infer<typeof RecordDecisionInputSchema>;

export const DocToolSchemas = {
  'docs.search': z.object({
    runId: z.string(),
    query: z.string().trim().min(1).max(500),
    limit: z.number().int().min(1).max(DOC_LIMITS.topK).optional(),
  }),
  'docs.expand': z.object({
    runId: z.string(),
    id: z.string().trim().min(1).max(200),
    /** HIVE-189: character offset to continue reading a cut section (default 0) */
    offset: z.number().optional(),
  }),
  /** HIVE-71: table of contents (topic tree) cut at `depth`. */
  'docs.toc': z.object({ runId: z.string(), depth: z.number().int().min(1).max(4).optional() }),
  'docs.record_decision': RecordDecisionInputSchema.extend({ runId: z.string() }),
  /** Sent by the local app: markdown files of documentation/ and docs/ to (re)index. */
  'docs.index': z.object({
    runId: z.string(),
    files: z
      .array(z.object({ path: z.string().min(1).max(300), content: z.string().max(400_000) }))
      .min(1)
      .max(300),
  }),
} as const;

/** HIVE-58: files the machine read from the repo (answer of the server → machine command `docs.collect`). */
export const DocsCollectResultSchema = z.object({
  files: z.array(z.object({ path: z.string().min(1).max(300), content: z.string().max(400_000) })).max(2000),
  skipped: z.number().int().min(0).default(0),
});
export type DocsCollectResult = z.infer<typeof DocsCollectResultSchema>;

/** HIVE-58: progress of the one-off docs rebuild (tickets, then repo docs from the machine). */
export interface DocsRebuildState {
  status: 'idle' | 'running' | 'done' | 'failed';
  done: number;
  total: number;
  error?: string;
  /** repo docs: `waiting` = the project's machine is offline */
  repo: {
    status: 'idle' | 'skipped' | 'waiting' | 'running' | 'done' | 'failed';
    done: number;
    total: number;
    /** HIVE-133: where the files came from, with branch and commit (stand line) */
    source?: 'github' | 'machine';
    ref?: string;
    commit?: string;
    /** why GitHub was not used (machine fallback) */
    fallbackReason?: string;
  };
}

export const DocHitSchema =z.object({
  id: z.string(),
  kind: z.enum(DOC_NODE_KINDS),
  title: z.string(),
  summary: z.string(),
  score: z.number(),
  /** HIVE-71: topic path (topic → subtopic → parent entries) */
  path: z.array(z.string()).optional(),
});
export type DocHit =z.infer<typeof DocHitSchema>;

// ---------- topic tree, table of contents (HIVE-70) ----------
export const TOPIC_NODE_TYPES = ['project', 'topic', 'subtopic', 'entry'] as const;
export type TopicNodeType = (typeof TOPIC_NODE_TYPES)[number];

/** Kind of an entry: doc section, ticket or decision. */
export const TOPIC_ENTRY_KINDS = ['DocSection', 'Ticket', 'Decision'] as const;
export type TopicEntryKind = (typeof TOPIC_ENTRY_KINDS)[number];

export interface TopicNode {
  id: string;
  type: TopicNodeType;
  title: string;
  /** Only for `entry` nodes. */
  entryKind?: TopicEntryKind;
  /** Number of entries below this node (an entry counts 1). */
  count: number;
  children: TopicNode[];
}

export const TopicNodeSchema: z.ZodType<TopicNode> = z.lazy(() =>
  z.object({
    id: z.string(),
    type: z.enum(TOPIC_NODE_TYPES),
    title: z.string(),
    entryKind: z.enum(TOPIC_ENTRY_KINDS).optional(),
    count: z.number().int().min(0),
    children: z.array(TopicNodeSchema),
  }),
);

/** Web only: 8 = topic, subtopic and six heading levels. The agent tool `docs.toc` stays at 4. */
export const TocQuerySchema = z.object({ depth: z.coerce.number().int().min(1).max(8).default(2) });
export type TocQuery = z.infer<typeof TocQuerySchema>;

/** TOC response: topic tree cut at `depth` (1 = topics only). */
export const TocResultSchema = z.object({
  depth: z.number().int().min(1).max(8),
  /** Total number of entries in the project. */
  total: z.number().int().min(0),
  topics: z.array(TopicNodeSchema),
});
export type TocResult = z.infer<typeof TocResultSchema>;

/** Search hit with topic path (titles from topic down to the hit's parent) and score. */
export const TopicHitSchema = z.object({
  id: z.string(),
  kind: z.enum(DOC_NODE_KINDS),
  title: z.string(),
  summary: z.string(),
  path: z.array(z.string()),
  score: z.number(),
});
export type TopicHit = z.infer<typeof TopicHitSchema>;

export const TopicSearchResultSchema = z.object({ hits: z.array(TopicHitSchema) });
export type TopicSearchResult = z.infer<typeof TopicSearchResultSchema>;

// ---------- docs view (HIVE-10) ----------
export const DocsProjectDocSchema = z.object({ projectDoc: z.string() });
export type DocsProjectDoc = z.infer<typeof DocsProjectDocSchema>;

export const DecisionItemSchema = z.object({
  id: z.string(),
  title: z.string(),
  summary: z.string(),
  /** Ticket key the decision belongs to, e.g. HIVE-9. */
  ticketKey: z.string().nullable(),
  symbols: z.array(CodeRefSchema),
});
export type DecisionItem = z.infer<typeof DecisionItemSchema>;

/**
 * Decisions response. `unavailable`: the knowledge graph (Neo4j) cannot be reached or rejected the query
 * (cause is only in the server log); `empty`: graph reachable, no decisions yet.
 */
export const DecisionsResultSchema = z.object({
  state: z.enum(['ok', 'empty', 'unavailable']),
  items: z.array(DecisionItemSchema),
});
export type DecisionsResult = z.infer<typeof DecisionsResultSchema>;

/** HIVE-58: doc entry built from a finished ticket (links to the ticket by key). */
export const TicketDocItemSchema = z.object({ key: z.string(), title: z.string(), summary: z.string() });
export type TicketDocItem = z.infer<typeof TicketDocItemSchema>;
export const TicketDocsResultSchema = z.object({
  state: z.enum(['ok', 'empty', 'unavailable']),
  items: z.array(TicketDocItemSchema),
});
export type TicketDocsResult = z.infer<typeof TicketDocsResultSchema>;

/**
 * Search response. `stub: true` marks the placeholder implementation (hits always empty).
 * TODO(F-21): drop the flag once search_docs runs on the Neo4j graph with local embeddings.
 */
export const DocSearchResultSchema = z.object({ hits: z.array(DocHitSchema), stub: z.boolean() });
export type DocSearchResult = z.infer<typeof DocSearchResultSchema>;

export const DocDetailSchema = z.object({
  node: z.object({
    id: z.string(),
    kind: z.string(),
    title: z.string(),
    summary: z.string(),
    text: z.string(),
    path: z.string(),
  }),
  topicPath: z.array(z.string()).optional(),
  related: z.array(
    z.object({
      id: z.string(),
      kind: z.string(),
      title: z.string(),
      summary: z.string(),
      relation: z.string(),
      direction: z.enum(['out', 'in']),
    }),
  ),
});
export type DocDetail = z.infer<typeof DocDetailSchema>;

export const DocSearchQuerySchema = z.object({ q: z.string().trim().min(1).max(500) });
