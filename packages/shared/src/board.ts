import { z } from 'zod';
import type { MachineEvent } from './machines';
import {
  AgentConfigSchema,
  StoredAgentsFileSchema,
  AnswersSchema,
  CONFIG_SOURCES,
  StoredQuestionSchema,
  type AgentRun, type ChatMessage, type QueueState } from './agents';
import type { RunActivityEvent } from './activity';
import { AgentRoleSchema, StoryPointsSchema, TicketTypeSchema, type TicketType } from './tickets';
import { RunLocationSchema } from './server-settings';

const iso = z.string();

/** HIVE-3: tickets rest this many days in "Fertig" before they are archived (whole number ≥ 1). */
export const DEFAULT_ARCHIVE_AFTER_DAYS = 14;
/** HIVE-152: manual archive; `stopRuns` confirms stopping an active agent. */
export const ArchiveTicketInputSchema = z.object({ stopRuns: z.boolean().optional() });
export type ArchiveTicketInput = z.infer<typeof ArchiveTicketInputSchema>;
/** HIVE-152: restore; `position` puts the ticket back exactly (undo of archiving). */
export const RestoreTicketInputSchema = z.object({ position: z.number().int().min(0).max(1_000_000).optional() });
/** The server answers 409 with this message while an agent works on the ticket and `stopRuns` is not set. */
export const ARCHIVE_RUN_ACTIVE_MESSAGE = 'Ein Agent arbeitet noch an diesem Ticket';
export const ArchiveAfterDaysSchema = z.number().int('Ganze Zahl eingeben').min(1, 'Mindestens 1 Tag').max(3650);
export const GlobalSettingsSchema = z.object({ archiveAfterDays: ArchiveAfterDaysSchema });
export type GlobalSettings = z.infer<typeof GlobalSettingsSchema>;
export const UpdateGlobalSettingsInputSchema = GlobalSettingsSchema.partial().refine(
  (v) => Object.keys(v).length > 0,
  'Nichts zu ändern',
);
export type UpdateGlobalSettingsInput = z.infer<typeof UpdateGlobalSettingsInputSchema>;
/** Name of the done column; tickets get `doneAt` when they enter it. */
export const DONE_COLUMN_NAME = 'Fertig';
export const isDoneColumn = (name: string): boolean => name.trim().toLowerCase() === DONE_COLUMN_NAME.toLowerCase();

/** F-01 */
export const ProjectKeySchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z][A-Z0-9]{1,9}$/, 'Kürzel: 2 bis 10 Zeichen, Buchstaben und Ziffern, beginnt mit Buchstabe');
export const ProjectSchema = z.object({
  id: z.string(),
  key: z.string(),
  name: z.string(),
  paused: z.boolean(),
  /** HIVE-59: ISO time the pause started; null when not paused */
  pausedAt: z.string().nullable().optional(),
  machineId: z.string().nullable(),
  repoPath: z.string().nullable(),
  /** HIVE-77: upper bound of parallel agents (Max) */
  maxParallelAgents: z.number().int(),
  /** HIVE-77: lower bound (Min, ≤ Max) */
  minParallelAgents: z.number().int().optional(),
  /** HIVE-77: daily token budget (input + output) the automatic count measures against; null = none */
  dailyTokenBudget: z.number().int().nullable().optional(),
  /** HIVE-77: current count within Min..Max */
  effectiveAgents: z.number().int().optional(),
  /** HIVE-77: manual override of today is active */
  agentsOverridden: z.boolean().optional(),
  /** HIVE-77: German reason when the count is throttled */
  throttleReason: z.string().nullable().optional(),
  runLocation: RunLocationSchema,
  /** HIVE-76: keep one slot free for reviews */
  reserveReviewSlot: z.boolean().optional(),
  /** HIVE-253: the orchestrator approves harmless commands "Nur dieses Mal" before the human is asked (default on) */
  orchestratorApproval: z.boolean().optional(),
  /** HIVE-3: project override of the archive delay in days; null = global value */
  archiveAfterDays: z.number().int().min(1).nullable().optional(),
  /** HIVE-139: GitHub assignment (account, `owner/name`, base branch); never a token */
  githubAccountId: z.string().nullable().optional(),
  githubRepo: z.string().nullable().optional(),
  githubBaseBranch: z.string().nullable().optional(),
  createdAt: iso,
});
export type Project =z.infer<typeof ProjectSchema>;
/** P-08: the wizard sends everything in one request; machine, repo and limits are optional. */
export const CreateProjectInputSchema = z.object({
  name: z.string().trim().min(1, 'Gib einen Projektnamen ein').max(80, 'Der Name darf höchstens 80 Zeichen haben'),
  key: ProjectKeySchema,
  machineId: z.string().uuid('Ungültige Rechner-ID').nullish(),
  repoPath: z.string().trim().max(500, 'Der Pfad ist zu lang').nullish(),
  repoUrl: z.string().trim().max(500, 'Die URL ist zu lang').nullish(),
  maxParallelAgents: z
    .number({ invalid_type_error: 'Gib eine Zahl ein' })
    .int('Gib eine ganze Zahl ein')
    .min(1, 'Mindestens 1 Agent')
    .max(8, 'Höchstens 8 Agenten')
    .optional(),
});
export type CreateProjectInput = z.infer<typeof CreateProjectInputSchema>;

/** F-03 */
export const ColumnSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  name: z.string(),
  position: z.number().int(),
  triggerRole: AgentRoleSchema.nullable(),
  /** HIVE-76: queue rank of this column's agent runs; higher starts first */
  queuePriority: z.number().int().default(0),
  /** HIVE-76: max agents of this column's role at once; null = only the project limit */
  agentLimit: z.number().int().nullable().default(null),
  /** HIVE-131: 'backlog' = draft list left of "Neu" (no agent, no queue, no inbox) */
  kind: z.enum(['normal', 'backlog']).optional(),
});
export type Column = z.infer<typeof ColumnSchema>;
export const BACKLOG_COLUMN_NAME = 'Backlog';
/** HIVE-131: a ticket may only leave the backlog for "Bereit" with a description and acceptance criteria. */
export const readyBlocker = (description: string): string | null => {
  if (description.trim() === '') return 'Beschreibung fehlt';
  if (!/^\s*[-*]\s*\[[ xX]\]/m.test(description)) return 'Akzeptanzkriterien fehlen';
  return null;
};
export const CreateColumnInputSchema = z.object({ name: z.string().trim().min(1).max(40) });
export const UpdateColumnInputSchema = z
  .object({
    name: z.string().trim().min(1).max(40),
    position: z.number().int().min(0),
    queuePriority: z.number().int().min(0).max(1000),
    agentLimit: z.number().int().min(1).max(8).nullable(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Nichts zu ändern');
export type CreateColumnInput = z.infer<typeof CreateColumnInputSchema>;
export type UpdateColumnInput = z.infer<typeof UpdateColumnInputSchema>;

/** HIVE-22: shared column for tickets waiting on an answer or approval; the old name stays a lookup fallback. */
export const WAIT_COLUMN_NAME = 'Rückfrage / Freigabe';
export const LEGACY_WAIT_COLUMN_NAME = 'Rückfrage';
/** HIVE-22: system tags are set by the server while an agent waits; users and the connector cannot set them. */
export const LOOP_TAG = 'Angehalten: Schleife';
/** HIVE-159: errors in a row / returns without a new commit before the ticket is stopped */
export const DEFAULT_LOOP_THRESHOLD = 3;
export const SYSTEM_TAGS = ['Rückfrage', 'Freigabe', 'Wartet auf CI', LOOP_TAG] as const;
/** HIVE-158a: system tag while a ticket waits for its CI run (time limit: CI_WAIT_LIMIT_MINUTES). */
export const CI_WAIT_TAG = 'Wartet auf CI' as const;
export const CI_WAIT_LIMIT_MINUTES = 45;
export type SystemTag = (typeof SYSTEM_TAGS)[number];
export const isWaitColumnName = (n: string): boolean =>
  [WAIT_COLUMN_NAME, LEGACY_WAIT_COLUMN_NAME].some((w) => w.toLowerCase() === n.trim().toLowerCase());
export const MAX_TAGS_PER_TICKET = 10;
export const isSystemTag = (t: string): boolean => SYSTEM_TAGS.some((s) => s.toLowerCase() === t.trim().toLowerCase());
/** One custom tag: trimmed, lower-cased, letters/digits/space/_ . -, 1–24 chars, not a system tag. */
export const TagSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(1, 'Gib einen Tag ein')
  .max(24, 'Ein Tag darf höchstens 24 Zeichen haben')
  .regex(/^[\p{L}\p{N}][\p{L}\p{N} _.-]*$/u, 'Erlaubt sind Buchstaben, Ziffern, Leerzeichen sowie _ . -')
  .refine((t) => !isSystemTag(t), 'Dieser Tag ist für das System reserviert');
/** Tag list without duplicates (order of first use kept). */
export const TagsSchema = z
  .array(TagSchema)
  .max(MAX_TAGS_PER_TICKET, `Höchstens ${MAX_TAGS_PER_TICKET} Tags pro Ticket`)
  .transform((l) => [...new Set(l)]);

/** Default board for a new project; the first and third columns start agents. */
export const DEFAULT_COLUMNS: {
  name: string;
  triggerRole: z.infer<typeof AgentRoleSchema> | null;
  kind?: 'normal' | 'backlog';
}[] = [
  { name: BACKLOG_COLUMN_NAME, triggerRole: null, kind: 'backlog' }, // HIVE-131
  { name: 'Neu', triggerRole: 'consultant' },
  { name: WAIT_COLUMN_NAME, triggerRole: null },
  { name: 'Design', triggerRole: 'designer' },
  { name: 'Freigabe', triggerRole: null }, // HIVE-34: you approve design changes here
  { name: 'Bereit', triggerRole: 'developer' },
  { name: 'In Arbeit', triggerRole: null },
  { name: 'Review', triggerRole: 'reviewer' },
  { name: 'Bereit zum Testen', triggerRole: null },
  { name: 'Fertig', triggerRole: null },
];

/** F-04 */
export const PrioritySchema = z.number().int().min(1).max(4); // 1 dringend … 4 niedrig
/** HIVE-31: a ticket that blocks another; `done` = it sits in "Fertig" (finished and merged). */
export const TicketBlockerSchema = z.object({
  id: z.string(),
  key: z.string(),
  title: z.string(),
  done: z.boolean(),
  /** HIVE-125: a bug ticket reported during acceptance blocks its origin */
  type: TicketTypeSchema.optional(),
  /** HIVE-181: name of the column the ticket currently sits in */
  column: z.string().optional(),
});
export type TicketBlocker = z.infer<typeof TicketBlockerSchema>;

/** HIVE-181: column in which a predecessor waits for Sven's acceptance */
export const ACCEPTANCE_COLUMN = 'Bereit zum Testen';
/** HIVE-181: "wartet auf" hint text for one open predecessor */
export const waitingHint = (b: Pick<TicketBlocker, 'key' | 'column'>): { text: string; acceptance: boolean } =>
  b.column === ACCEPTANCE_COLUMN
    ? { text: 'wartet auf Abnahme durch Sven', acceptance: true }
    : { text: `wartet auf ${b.key}${b.column ? ` (${b.column})` : ''}`, acceptance: false };

/** HIVE-125: acceptance checklist. Key = criterion text, value = ticked or knowingly skipped. */
export const AcceptanceStateSchema = z.record(z.string(), z.enum(['checked', 'skipped']));
export type AcceptanceState = z.infer<typeof AcceptanceStateSchema>;
export const SetAcceptanceInputSchema = z.object({
  criterion: z.string().trim().min(1).max(1000),
  /** null removes the mark */
  state: z.enum(['checked', 'skipped']).nullable(),
});
export type SetAcceptanceInput = z.infer<typeof SetAcceptanceInputSchema>;
/** Criteria = the `- [ ]` / `- [x]` items of the section "Akzeptanzkriterien" (whole text if there is no such heading). */
export const parseCriteria = (description: string): string[] => {
  const lines = description.split(/\r?\n/);
  const start = lines.findIndex((l) => /^#{1,6}\s*akzeptanzkriterien/i.test(l.trim()));
  let scope = lines;
  if (start >= 0) {
    const rest = lines.slice(start + 1);
    const end = rest.findIndex((l) => /^#{1,6}\s/.test(l.trim()));
    scope = end < 0 ? rest : rest.slice(0, end);
  }
  const out: string[] = [];
  for (const l of scope) {
    const m = /^\s*[-*]\s+\[[ xX]\]\s+(.+?)\s*$/.exec(l);
    if (m && !out.includes(m[1]!)) out.push(m[1]!);
  }
  return out;
};
/** All criteria ticked or skipped (an empty list counts as done). */
export const acceptanceComplete = (criteria: readonly string[], state: AcceptanceState | undefined): boolean =>
  criteria.every((c) => !!state?.[c]);
export const ReportBugInputSchema = z.object({
  happened: z.string().trim().min(1, 'Beschreibe, was passiert').max(10_000),
  expected: z.string().trim().min(1, 'Beschreibe, was du erwartest').max(10_000),
  /** true: no new bug, the origin goes back to development with the finding as comment */
  returnToDev: z.boolean().default(false),
});
export type ReportBugInput = z.input<typeof ReportBugInputSchema>;
/** `bug` = the new bug ticket; null if the origin went back to development */
export type ReportBugResult = { ticket: Ticket; bug: Ticket | null };
/** Wiederholungsschritte vorbefüllt aus der Eingabe */
export const bugDescription = (originKey: string, happened: string, expected: string): string =>
  `Gefunden in der Abnahme von ${originKey}.\n\n## Schritte zum Nachstellen\n\n${happened.trim()}\n\n## Erwartet\n\n${expected.trim()}\n\n## Tatsächlich\n`;
export const SetDependencyInputSchema = z.object({ blockedBy: z.string().trim().min(1).max(40) });
export type SetDependencyInput = z.infer<typeof SetDependencyInputSchema>;
/** Open blockers first: "wartet auf HIVE-12". */
export const openBlockers = (blockers: readonly TicketBlocker[] | undefined): TicketBlocker[] =>
  (blockers ?? []).filter((b) => !b.done);
/** HIVE-30 */
export const TICKET_TYPE_LABELS: Record<TicketType, string> = { story: 'Story', bug: 'Bug' };
export const BUG_TEMPLATE = '## Schritte zum Nachstellen\n\n\n## Erwartet\n\n\n## Tatsächlich\n';
/** Pre-fills an empty description for bugs; never overwrites existing text. */
export const applyBugTemplate = (type: TicketType, description: string): string =>
  type === 'bug' && description.trim() === '' ? BUG_TEMPLATE : description;

export const TicketSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  key: z.string(), // e.g. COZY-12
  number: z.number().int(),
  columnId: z.string(),
  position: z.number().int(),
  title: z.string(),
  description: z.string(),
  type: TicketTypeSchema.default('story'),
  priority: PrioritySchema,
  storyPoints: StoryPointsSchema.nullable(),
  assignedRole: AgentRoleSchema.nullable(),
  commentCount: z.number().int(),
  /** HIVE-22: custom tags (lower-case) */
  tags: z.array(z.string()).default([]),
  /** HIVE-22: server-managed tags while an agent waits */
  systemTags: z.array(z.string()).default([]),
  /** HIVE-159: why the loop brake stopped the ticket (null = not stopped) */
  loopReason: z.string().nullable().optional(),
  /** HIVE-159: branch HEAD the brake compared (short SHA) */
  loopSha: z.string().nullable().optional(),
  loopSince: iso.nullable().optional(),
  createdAt: iso,
  updatedAt: iso,
  /** HIVE-3: when the ticket entered "Fertig" (null elsewhere) */
  doneAt: iso.nullable().optional(),
  /** HIVE-3: set by the archive job; archived tickets are hidden from the board */
  archivedAt: iso.nullable().optional(),
  /** HIVE-31: tickets this one waits for (all, with status); omitted where not loaded */
  blockedBy: z.array(TicketBlockerSchema).optional(),
  /** HIVE-181: reverse direction, tickets that wait for this one */
  blocks: z.array(TicketBlockerSchema).optional(),
  /** HIVE-39: id of the umbrella ticket this one was split off from */
  parentId: z.string().nullable().optional(),
  /** HIVE-125: acceptance marks per criterion */
  acceptance: AcceptanceStateSchema.optional(),
  /** HIVE-184: epic this ticket belongs to; absent/null = none (old data) */
  epicId: z.string().nullable().optional(),
});
export type Ticket =z.infer<typeof TicketSchema>;

/** HIVE-39: sub-ticket as listed in the detail of its umbrella ticket */
export const TicketChildSchema = z.object({
  key: z.string(),
  title: z.string(),
  columnId: z.string(),
  columnName: z.string(),
  storyPoints: StoryPointsSchema.nullable(),
});
export type TicketChild = z.infer<typeof TicketChildSchema>;

export const CreateTicketInputSchema = z.object({
  title: z.string().trim().min(1, 'Gib einen Titel ein').max(200, 'Der Titel darf höchstens 200 Zeichen lang sein'),
  description: z.string().max(50_000).default(''),
  columnId: z.string().uuid().optional(),
  type: TicketTypeSchema.default('story'),
  priority: PrioritySchema.default(2),
  storyPoints: StoryPointsSchema.nullable().default(null),
});
export type CreateTicketInput = z.input<typeof CreateTicketInputSchema>;

/** HIVE-244: the editable ticket fields; the UI, the REST API and the connector all validate with these rules */
export const TicketFieldsSchema = z.object({
  title: z.string().trim().min(1, 'Gib einen Titel ein').max(200, 'Der Titel darf höchstens 200 Zeichen lang sein'),
  description: z.string().max(50_000),
  type: TicketTypeSchema,
  priority: PrioritySchema,
  storyPoints: StoryPointsSchema.nullable(),
  assignedRole: AgentRoleSchema.nullable(),
  tags: TagsSchema,
});
export const UpdateTicketInputSchema = TicketFieldsSchema.partial().refine(
  (v) => Object.keys(v).length > 0,
  'Nichts zu ändern',
);
export type UpdateTicketInput = z.infer<typeof UpdateTicketInputSchema>;
/** HIVE-244: the one validation function for ticket changes (throws ZodError); undefined values count as not set */
export const parseTicketUpdate = (input: Record<string, unknown>): UpdateTicketInput =>
  UpdateTicketInputSchema.parse(Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)));

export const MoveTicketInputSchema = z.object({
  columnId: z.string().uuid(),
  position: z.number().int().min(0),
  /** HIVE-125: move to "Fertig" although an open bug hangs on the ticket */
  confirmOpenBugs: z.boolean().optional(),
});
export type MoveTicketInput = z.infer<typeof MoveTicketInputSchema>;

export const CommentSchema = z.object({
  id: z.string(),
  ticketId: z.string(),
  authorRole: AgentRoleSchema,
  authorName: z.string(),
  body: z.string(),
  /** HIVE-60: one-line summary by the agent */
  summary: z.string().nullable().optional(),
  /** F-08: present when an agent asked via the question form */
  question: StoredQuestionSchema.nullable().optional(),
  answers: AnswersSchema.nullable().optional(),
  createdAt: iso,
  /** HIVE-153: set once removed (soft delete, later text wiped); body is then empty. Position stays (createdAt). */
  deletedAt: iso.nullable().optional(),
  /** HIVE-153: who removed it, for the log line "Kommentar entfernt" */
  deletedBy: z.string().nullable().optional(),
});
export type Comment = z.infer<typeof CommentSchema>;

/** HIVE-153: window in which a removed comment can be restored (matches the undo toast) */
export const COMMENT_UNDO_MS = 8000;
/** HIVE-153: log entry shown instead of a removed comment (no text) */
export const COMMENT_REMOVED_LABEL = 'Kommentar entfernt';
export type CommentDeleteDenial = 'deleted' | 'agent' | 'open-question' | 'foreign';
export const COMMENT_DELETE_DENIAL_TEXT: Record<CommentDeleteDenial, string> = {
  deleted: 'Der Kommentar ist bereits entfernt',
  agent: 'Kommentare von Agenten lassen sich nicht löschen',
  'open-question': 'Erst nach der Antwort löschbar',
  foreign: 'Du kannst nur eigene Kommentare löschen',
};
const CONNECTOR_NAME = 'Claude (Connector)';
/** HIVE-153: null = allowed; otherwise the reason. Connector comments count as the user's own. */
export function commentDeleteDenial(
  c: Pick<Comment, 'authorRole' | 'authorName' | 'question' | 'answers' | 'deletedAt'>,
  user: { username: string; role: string },
): CommentDeleteDenial | null {
  if (c.deletedAt) return 'deleted';
  if (c.authorRole !== 'human') return 'agent';
  if (c.question && !c.answers) return 'open-question';
  if (user.role === 'admin' || c.authorName === user.username || c.authorName === CONNECTOR_NAME) return null;
  return 'foreign';
}
export const CreateCommentInputSchema = z.object({ body: z.string().trim().min(1).max(20_000) });
export type CreateCommentInput = z.infer<typeof CreateCommentInputSchema>;

/** Tickets per column in the first board response; the rest loads on demand (M3b). */
export const BOARD_PAGE_SIZE = 100;
/** Comments per page in the ticket panel: the newest page comes with the detail, older ones on demand. */
export const COMMENT_PAGE_SIZE = 20;
export const BoardSchema = z.object({
  project: ProjectSchema,
  columns: z.array(ColumnSchema),
  tickets: z.array(TicketSchema),
  /** columnId → tickets not yet loaded (below the first page) */
  hidden: z.record(z.string(), z.number().int().nonnegative()).optional(),
});
export type Board = z.infer<typeof BoardSchema>;
/** Attachments (F-04): screenshots from agents or uploads from the UI. */
export const AttachmentSchema = z.object({
  id: z.string(),
  ticketId: z.string(),
  fileName: z.string(),
  mimeType: z.string(),
  sizeBytes: z.number().int(),
  /** HIVE-179: a server-made thumbnail exists */
  hasThumbnail: z.boolean().optional(),
  createdAt: iso,
});
export type Attachment = z.infer<typeof AttachmentSchema>;
export const attachmentUrl = (a: Pick<Attachment, 'id'>): string => `/api/attachments/${a.id}`;
export const attachmentThumbUrl = (a: Pick<Attachment, 'id'>): string => `/api/attachments/${a.id}/thumbnail`;
/** HIVE-179: stable anchor id of the attachments section in the ticket panel */
export const ATTACHMENTS_ANCHOR = 'anhaenge';
/** Chat image reference `attachment:<ticket>/<id>` (F-15); the model only ever sees this text. */
export const ATTACHMENT_REF_RE = /attachment:([A-Za-z][A-Za-z0-9]{1,9}-\d+)\/([0-9a-fA-F-]{36})/g;
export interface AttachmentRef {
  ticketKey: string;
  id: string;
}
export const parseAttachmentRef = (text: string): AttachmentRef | null => {
  const m = /^attachment:([A-Za-z][A-Za-z0-9]{1,9}-\d+)\/([0-9a-fA-F-]{36})$/.exec(text.trim());
  return m ? { ticketKey: m[1]!.toUpperCase(), id: m[2]!.toLowerCase() } : null;
};
export const formatAttachmentRef = (ticketKey: string, id: string): string => `attachment:${ticketKey}/${id}`;
export const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;

/** HIVE-89: token use of the ticket against its budget, plus the agent and branch of its latest work */
export const TicketUsageSchema = z.object({
  /** input + output tokens of all runs of the ticket */
  tokensUsed: z.number().int().nonnegative(),
  /** HIVE-182: cache tokens of all runs, kept apart from tokensUsed (never part of the budget) */
  cacheTokens: z.number().int().nonnegative().default(0),
  /** HIVE-182: model turns of all runs */
  turns: z.number().int().nonnegative().default(0),
  /** budget per ticket (HIVE-25); null = none set */
  tokenBudget: z.number().int().nullable(),
  /** role of the latest run; null = no run yet */
  agentRole: AgentRoleSchema.nullable(),
  agentStatus: z.string().nullable(),
  /** work branch once a developer or designer run exists */
  branch: z.string().nullable(),
});
export type TicketUsage = z.infer<typeof TicketUsageSchema>;

export const TicketDetailSchema = z.object({
  ticket: TicketSchema,
  usage: TicketUsageSchema.optional(),
  comments: z.array(CommentSchema),
  attachments: z.array(AttachmentSchema),
  /** HIVE-39: sub-tickets (empty for normal tickets) */
  children: z.array(TicketChildSchema).optional(),
  /** HIVE-39: key of the umbrella ticket, if this is a sub-ticket */
  parentKey: z.string().nullable().optional(),
});
export type TicketDetail = z.infer<typeof TicketDetailSchema>;

/** Live events pushed to browsers (WS `event` messages). Payloads are full objects so caches can be patched. */
export type BoardEvent =
  | { name: 'project.upserted'; data: Project }
  | { name: 'column.upserted'; data: Column }
  | { name: 'column.deleted'; data: { id: string; projectId: string } }
  | { name: 'ticket.upserted'; data: Ticket }
  | { name: 'ticket.deleted'; data: { id: string; projectId: string } }
  | { name: 'settings.changed'; data: GlobalSettings }
  | {
      name: 'tickets.reordered';
      data: { projectId: string; positions: { id: string; columnId: string; position: number }[] };
    }
  | { name: 'comment.created'; data: Comment & { projectId: string } }
  | { name: 'comment.updated'; data: Comment & { projectId: string } }
  | { name: 'attachment.created'; data: Attachment & { projectId: string } }
  | { name: 'notification.created'; data: Notification }
  | { name: 'notifications.read'; data: { ids: string[] | 'all' } }
  | MachineEvent
  | { name: 'run.upserted'; data: AgentRun }
  | { name: 'run.activity'; data: RunActivityEvent }
  | { name: 'queue.changed'; data: QueueState }
  | { name: 'chat.message'; data: ChatMessage }
  /** internal: agents of a deleted ticket must stop on their machines; browsers ignore it */
  | { name: 'runs.cancel'; data: { runs: { id: string; machineId: string | null }[] } }
  /** internal: a ticket was created in or moved into a column (queue trigger); browsers ignore it */
  | { name: 'ticket.entered'; data: { ticketId: string; projectId: string; columnId: string } };

export const ticketKey = (projectKey: string, n: number): string => `${projectKey}-${n}`;
export function parseTicketKey(key: string): { projectKey: string; number: number } | null {
  const m = /^([A-Z][A-Z0-9]{1,9})-(\d+)$/.exec(key);
  return m ? { projectKey: m[1]!, number: Number(m[2]) } : null;
}

/** F-07 */
export const NotificationKindSchema = z.enum(['question', 'reply', 'ready', 'failed', 'limit', 'offline', 'screenshot']);
export type NotificationKind = z.infer<typeof NotificationKindSchema>;
export const NotificationSchema = z.object({
  id: z.string(),
  kind: NotificationKindSchema,
  title: z.string(),
  ticketKey: z.string().nullable(),
  projectKey: z.string().nullable(),
  read: z.boolean(),
  createdAt: iso,
});
export type Notification = z.infer<typeof NotificationSchema>;

export const UpdateProjectInputSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    paused: z.boolean(),
    machineId: z.string().uuid().nullable(),
    repoPath: z.string().trim().max(500).nullable(),
    projectDoc: z.string().max(40_000),
    maxParallelAgents: z.number().int().min(1).max(8),
    minParallelAgents: z.number().int().min(1, 'Mindestens 1 Agent').max(8),
    runLocation: RunLocationSchema,
    reserveReviewSlot: z.boolean(),
    orchestratorApproval: z.boolean(),
    archiveAfterDays: ArchiveAfterDaysSchema.nullable(),
    dailyTokenBudget: z.number().int().min(10_000, 'Mindestens 10.000 Tokens').max(1_000_000_000).nullable(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Nichts zu ändern')
  .refine(
    (v) => v.minParallelAgents === undefined || v.maxParallelAgents === undefined || v.minParallelAgents <= v.maxParallelAgents,
    'Min darf nicht größer als Max sein',
  );
export type UpdateProjectInput = z.infer<typeof UpdateProjectInputSchema>;

/** HIVE-77: manual override of the current agent count (today only); null lifts it */
export const AgentOverrideInputSchema = z.object({ count: z.number().int().min(1).max(8).nullable() });
export type AgentOverrideInput = z.infer<typeof AgentOverrideInputSchema>;

/** HIVE-38: effective agent config with the source of every value (default | file | project) */
export const AgentConfigViewSchema = z.object({
  effective: AgentConfigSchema,
  sources: z.record(z.enum(CONFIG_SOURCES)),
  /** what the app found in agents.yaml at the last run; null = no run yet */
  file: StoredAgentsFileSchema.nullable(),
});
export type AgentConfigView = z.infer<typeof AgentConfigViewSchema>;

export const ProjectSettingsSchema = ProjectSchema.extend({ projectDoc: z.string(), agentConfig: AgentConfigViewSchema });
export type ProjectSettings = z.infer<typeof ProjectSettingsSchema>;
