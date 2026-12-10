import { z } from 'zod';

// ---------- doc graph (F-21, F-22) ----------
export const DOC_NODE_KINDS = ['Feature', 'Decision', 'Ticket', 'DocSection'] as const;
export type DocNodeKind = (typeof DOC_NODE_KINDS)[number];

export const DOC_EDGE_KINDS = ['AFFECTS', 'SUPERSEDES', 'BELONGS_TO', 'REFERS_TO_CODE'] as const;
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
  'docs.expand': z.object({ runId: z.string(), id: z.string().trim().min(1).max(200) }),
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

export const DocHitSchema = z.object({
  id: z.string(),
  kind: z.enum(DOC_NODE_KINDS),
  title: z.string(),
  summary: z.string(),
  score: z.number(),
});
export type DocHit = z.infer<typeof DocHitSchema>;
