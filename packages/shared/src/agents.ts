import { z } from 'zod';
import { ReportProgressInputSchema, RunLiveSchema,RunProgressSchema, RunUsageSchema } from './activity';
import { STORY_POINTS } from './tickets';
import { DocToolSchemas } from './docs';

/** F-02: per-role agent settings. Stored on the project, overridable by `.hivemind/agents.yaml` in the repo. */
/** Roles that work on a ticket (column triggers, manual start). */
export const RunnableRoleSchema = z.enum(['consultant', 'developer', 'reviewer']);
export type RunnableRole = z.infer<typeof RunnableRoleSchema>;
/** Every role that can have a run; the orchestrator works on the chat, not on a ticket (F-15). */
export const RunRoleSchema = z.enum(['consultant', 'developer', 'reviewer', 'orchestrator']);
export type RunRole = z.infer<typeof RunRoleSchema>;

/** HIVE-29: from `minPoints` story points on, the run uses `model` instead of the role default. */
export const ModelTierSchema = z.object({
  minPoints: z
    .number()
    .int()
    .min(1)
    .refine((n) => (STORY_POINTS as readonly number[]).includes(n), 'Schwelle muss ein Storypunkt-Wert sein'),
  model: z.string().min(1),
});
export type ModelTier = z.infer<typeof ModelTierSchema>;

export const RoleConfigSchema = z.object({
  model: z.string().min(1),
  /** Stronger models for bigger tickets; empty = always `model`. Thresholds are unique. */
  modelTiers: z
    .array(ModelTierSchema)
    .default([])
    .refine((l) => new Set(l.map((t) => t.minPoints)).size === l.length, 'Doppelte Schwellen'),
  /** Extra instructions appended to the built-in role prompt. Keep short: every run pays for it. */
  prompt: z.string().max(4000).default(''),
  /** Claude Code tools besides the board tools, e.g. Read, Grep, Edit, Bash */
  tools: z.array(z.string()).default([]),
  maxTurns: z.number().int().min(1).max(500).default(40),
  /** Soft budget: the run is stopped when a ticket used more (0 = no limit). */
  maxTokensPerTicket: z.number().int().min(0).default(0),
  /** Bash command prefixes the developer may run, e.g. "pnpm test". Empty = no Bash. Grows via request_permission (human approves). */
  commands: z.array(z.string()).default([]),
  /** Deprecated: developers never merge or push to the base branch (only the reviewer does). Forced to false. */
  autoMerge: z.boolean().default(false),
});
export type RoleConfig = z.infer<typeof RoleConfigSchema>;

export const AgentConfigSchema = z.object({
  orchestrator: RoleConfigSchema,
  consultant: RoleConfigSchema,
  developer: RoleConfigSchema,
  reviewer: RoleConfigSchema,
  /** Base branch for ticket branches */
  baseBranch: z.string().min(1).default('dev'),
});
export type AgentConfig = z.infer<typeof AgentConfigSchema>;

export const DEFAULT_AGENT_CONFIG: AgentConfig = {
  orchestrator: {
    model: 'opus',
    modelTiers: [],
    prompt: '',
    tools: [],
    maxTurns: 20,
    maxTokensPerTicket: 0,
    commands: [],
    autoMerge: false,
  },
  consultant: {
    model: 'haiku',
    modelTiers: [],
    prompt: '',
    tools: ['Read', 'Glob', 'Grep'],
    maxTurns: 10,
    maxTokensPerTicket: 0,
    commands: [],
    autoMerge: false,
  },
  developer: {
    model: 'sonnet',
    modelTiers: [],
    prompt: '',
    tools: ['Read', 'Glob', 'Grep', 'Edit', 'Write', 'Bash'],
    maxTurns: 80,
    maxTokensPerTicket: 0,
    commands: [
      'pnpm test',
      'pnpm test:cov',
      'pnpm lint',
      'pnpm typecheck',
      'pnpm --filter',
      'git status',
      'git diff',
      'git add',
      'git commit',
      'git fetch',
      'git merge',
      'git log',
      'pnpm install',
      'pnpm i',
      'pnpm add',
      'pnpm build',
      'pnpm test:cov',
      'pnpm db:generate',
      'pnpm exec playwright',
    ],
    autoMerge: false,
  },
  reviewer: {
    model: 'sonnet',
    modelTiers: [],
    prompt: '',
    tools: ['Read', 'Glob', 'Grep', 'Bash'],
    maxTurns: 40,
    maxTokensPerTicket: 500_000,
    commands: [
      'pnpm test',
      'pnpm test:cov',
      'pnpm lint',
      'pnpm typecheck',
      'pnpm --filter',
      'git status',
      'git diff',
      'git log',
      'git fetch',
      'git merge',
    ],
    autoMerge: false,
  },
  baseBranch: 'dev',
};

/** Partial override (project settings, agents.yaml) over defaults; unknown keys are ignored. */
export const AgentConfigOverrideSchema = z
  .object({
    orchestrator: RoleConfigSchema.partial(),
    consultant: RoleConfigSchema.partial(),
    developer: RoleConfigSchema.partial(),
    reviewer: RoleConfigSchema.partial(),
    baseBranch: z.string().min(1),
  })
  .partial();
export type AgentConfigOverride = z.infer<typeof AgentConfigOverrideSchema>;

export function mergeAgentConfig(base: AgentConfig, ...overrides: unknown[]): AgentConfig {
  let out = base;
  for (const raw of overrides) {
    const o = AgentConfigOverrideSchema.safeParse(raw ?? {});
    if (!o.success) continue;
    out = {
      orchestrator: { ...out.orchestrator, ...o.data.orchestrator },
      consultant: { ...out.consultant, ...o.data.consultant },
      developer: { ...out.developer, ...o.data.developer, autoMerge: false },
      reviewer: { ...out.reviewer, ...o.data.reviewer, autoMerge: false },
      baseBranch: o.data.baseBranch ?? out.baseBranch,
    };
  }
  return out;
}

/** HIVE-29: highest tier with `minPoints <= points` wins, else the role default; no points = default. */
export function pickModel(config: AgentConfig, role: RunRole, points: number | null | undefined): string {
  const r = config[role];
  if (points == null) return r.model;
  let best: ModelTier | undefined;
  for (const t of r.modelTiers ?? []) if (t.minPoints <= points && (!best || t.minPoints > best.minPoints)) best = t;
  return best?.model ?? r.model;
}

/** F-06: `<KEY>-<n>-<slug>`, ASCII, max ~60 chars */
export function ticketBranch(ticketKey: string, title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
  return slug ? `${ticketKey}-${slug}` : ticketKey;
}

// ---------- runs (F-11, F-14) ----------
export const RunStatusSchema = z.enum(['queued', 'running', 'waiting', 'done', 'failed', 'stopped']);
export type RunStatus = z.infer<typeof RunStatusSchema>;
export const ACTIVE_RUN_STATUSES: RunStatus[] = ['queued', 'running'];


export const AgentRunSchema = z.object({
  id: z.string(),
  ticketId: z.string().nullable(),
  projectId: z.string(),
  role: RunRoleSchema,
  model: z.string(),
  status: RunStatusSchema,
  inputTokens: z.number().int(),
  outputTokens: z.number().int(),
  cacheTokens: z.number().int(),
  error: z.string().nullable(),
  startedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
  createdAt: z.string(),
  /** HIVE-24: live numbers of the running attempt */
  live: RunLiveSchema.nullable().optional(),
});
export type AgentRun = z.infer<typeof AgentRunSchema>;

/** HIVE-24: one line of the "Agenten" overview (all projects). */
export const ActiveRunSchema = AgentRunSchema.extend({
  ticketKey: z.string().nullable(),
  ticketTitle: z.string().nullable(),
  projectKey: z.string(),
  machineName: z.string().nullable(),
  /** why a queued run does not start yet */
  waitReason: z.string().nullable(),
});
export type ActiveRun = z.infer<typeof ActiveRunSchema>;

/** server → machine `run.start` */
export const RunStartSchema = z.object({
  runId: z.string(),
  role: RunRoleSchema,
  /** empty for orchestrator runs */
  ticketKey: z.string(),
  config: RoleConfigSchema,
  baseBranch: z.string(),
  branch: z.string(),
  repoPath: z.string().min(1),
  systemPrompt: z.string(),
  prompt: z.string(),
});
export type RunStart = z.infer<typeof RunStartSchema>;

// RunUsage lives in activity.ts (no import cycle); re-exported for existing imports
export { RunUsageSchema, type RunUsage } from './activity';

/** HIVE-23: state saved by the app when a run ends early (WIP commit + push of the ticket branch) */
export const CheckpointSchema = z.object({
  /** WIP commit; absent when there was nothing to commit or committing failed */
  commit: z.string().max(64).optional(),
  files: z.array(z.string().max(300)).max(50),
  /** last tool the agent used, e.g. "Edit src/a.ts" */
  lastStep: z.string().max(300).optional(),
  pushed: z.boolean(),
  /** why commit or push did not work (German, for the hand-over comment) */
  error: z.string().max(500).optional(),
  /** files left out of the commit because they look like secrets */
  skipped: z.array(z.string().max(300)).max(20).optional(),
});
export type Checkpoint = z.infer<typeof CheckpointSchema>;

/** machine → server `run.finished` */
export const RunFinishedSchema = z.object({
  checkpoint: CheckpointSchema.optional(),
  runId: z.string(),
  status: z.enum(['done', 'failed', 'waiting', 'stopped', 'limited']),
  usage: RunUsageSchema,
  error: z.string().max(2000).optional(),
  /** epoch ms when the 5h window reopens (status limited) */
  resetsAt: z.number().int().optional(),
  /** orchestrator: final answer for the chat */
  reply: z.string().max(40_000).optional(),
});
export type RunFinished = z.infer<typeof RunFinishedSchema>;

export const QueueStateSchema = z.object({
  pausedUntil: z.string().nullable(),
  /** why the queue is paused; `update` has no end (pausedUntil stays null) */
  pausedReason: z.enum(['limit', 'update']).nullable().optional(),
  running: z.number().int(),
  queued: z.number().int(),
});
export type QueueState = z.infer<typeof QueueStateSchema>;

// ---------- question form (F-08) ----------
export const QuestionSchema = z.object({
  id: z.string().min(1).max(40),
  type: z.enum(['single', 'multi', 'select', 'text']),
  label: z.string().min(1).max(300),
  options: z
    .array(
      z.object({
        value: z.string().min(1).max(80),
        label: z.string().min(1).max(200),
        description: z.string().max(300).optional(),
      }),
    )
    .max(12)
    .optional(),
  recommended: z.string().optional(),
  placeholder: z.string().max(200).optional(),
  allowOther: z.boolean().optional(),
});
export type Question = z.infer<typeof QuestionSchema>;

export const AskUserInputSchema = z.object({
  title: z.string().min(1).max(200),
  questions: z.array(QuestionSchema).min(1).max(8),
});
export type AskUserInput = z.infer<typeof AskUserInputSchema>;

/** Developer asks for a blocked command (request_permission). The human answers allow or deny. */
export const RequestPermissionInputSchema = z.object({
  command: z.string().trim().min(1).max(500),
  reason: z.string().trim().min(1).max(2000),
});
export type RequestPermissionInput = z.infer<typeof RequestPermissionInputSchema>;

/** Chaining, redirection and sub-shells can never be approved (the permission check enforces it, too). */
export const SHELL_META = /[;&|`<>\n\r]|\$\(/;
export const GIT_PUSH = /\bgit\s+push\b/;

/** Why a command can never be approved, or null when it may be requested. */
export function ungrantableReason(command: string): string | null {
  const c = command.trim();
  if (SHELL_META.test(c)) return 'Verkettung, Umleitung und Unterbefehle sind nicht erlaubt';
  if (GIT_PUSH.test(c)) return 'git push ist nicht freigebbar';
  return null;
}

/** Command start = program + subcommand ("pnpm add"), without package names or flags. */
export function commandPrefix(command: string): string {
  const [program, sub] = command.trim().split(/\s+/);
  if (!program) return '';
  return sub && !sub.startsWith('-') ? `${program} ${sub}` : program;
}

/** Marks a stored question as a permission request. */
export const PermissionRequestSchema = RequestPermissionInputSchema.extend({ prefix: z.string() });
export type PermissionRequest = z.infer<typeof PermissionRequestSchema>;

/** Question form of a permission request: one single choice, allow or deny. */
export function permissionQuestion(input: RequestPermissionInput): AskUserInput {
  const prefix = commandPrefix(input.command);
  return {
    title: `Freigabe für ${prefix}`,
    questions: [
      {
        id: 'decision',
        type: 'single',
        label: `Darf der Entwickler „${input.command}“ ausführen? ${input.reason}`,
        options: [
          { value: 'allow', label: 'Erlauben', description: `Gibt „${prefix}“ für dieses Projekt frei` },
          { value: 'deny', label: 'Ablehnen' },
        ],
        allowOther: false,
      },
    ],
  };
}

/** Stored on the comment; `returnColumnId` is where the ticket goes after the answer. */
export const StoredQuestionSchema = AskUserInputSchema.extend({
  returnColumnId: z.string().nullable(),
  permission: PermissionRequestSchema.optional(),
});
export type StoredQuestion = z.infer<typeof StoredQuestionSchema>;

export const AnswersSchema = z.record(
  z.string(),
  z.union([z.string().max(4000), z.array(z.string().max(200)).max(12)]),
);
export type Answers = z.infer<typeof AnswersSchema>;

/** Plain-text version of the answers for the agent's next run. */
export function answersAsText(q: AskUserInput, answers: Answers): string {
  return q.questions
    .map((question) => {
      const a = answers[question.id];
      const other = answers[`${question.id}_other`];
      const label = (v: string) => question.options?.find((o) => o.value === v)?.label ?? v;
      const value = Array.isArray(a) ? a.map(label).join(', ') : a ? label(a) : '';
      const parts = [value, typeof other === 'string' ? other : ''].filter(Boolean);
      return `- ${question.label}: ${parts.join(' / ') || '(keine Angabe)'}`;
    })
    .join('\n');
}

// ---------- board tools (F-12), machine → server requests ----------
export const BoardToolSchemas = {
  'board.get_ticket': z.object({ runId: z.string() }),
  'board.comment': z.object({ runId: z.string(), body: z.string().min(1).max(20_000) }),
  'board.update_ticket': z.object({
    runId: z.string(),
    title: z.string().trim().min(1).max(200).optional(),
    description: z.string().max(40_000).optional(),
  }),
  'board.set_points': z.object({
    runId: z.string(),
    points: z.number().refine((n) => (STORY_POINTS as readonly number[]).includes(n)),
  }),
  'board.move_status': z.object({ runId: z.string(), column: z.string().min(1).max(40) }),
  'board.attach_file': z.object({
    runId: z.string(),
    fileName: z.string().min(1).max(200),
    mimeType: z.string().min(1).max(100),
    dataBase64: z.string().max(28_000_000),
  }),
  'board.ask_user': AskUserInputSchema.extend({ runId: z.string() }),
  'board.request_permission': RequestPermissionInputSchema.extend({ runId: z.string() }),
  'board.report_progress': ReportProgressInputSchema.extend({ runId: z.string() }),
  'run.finished': RunFinishedSchema,
  'run.progress': RunProgressSchema,
  // orchestrator tools (F-15)
  'board.list_tickets': z.object({ runId: z.string(), column: z.string().max(40).optional() }),
  'board.create_tickets': z.object({
    runId: z.string(),
    tickets: z
      .array(
        z.object({
          title: z.string().trim().min(1).max(200),
          description: z.string().max(20_000).optional(),
          column: z.string().max(40).optional(),
          points: z
            .number()
            .refine((n) => (STORY_POINTS as readonly number[]).includes(n))
            .optional(),
        }),
      )
      .min(1)
      .max(40),
  }),
  'board.list_attachments': z.object({ runId: z.string(), ticket: z.string().max(40) }),
  'board.start_agent': z.object({ runId: z.string(), ticket: z.string(), role: RunnableRoleSchema }),
  'board.stop_agent': z.object({ runId: z.string(), ticket: z.string() }),
  ...DocToolSchemas,
} as const;
export type BoardToolMethod = keyof typeof BoardToolSchemas;

// ---------- orchestrator chat (F-15) ----------
export const ChatMessageSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  role: z.enum(['user', 'orchestrator']),
  body: z.string(),
  createdAt: z.string(),
});
export type ChatMessage = z.infer<typeof ChatMessageSchema>;
export const SendChatInputSchema = z.object({ body: z.string().trim().min(1).max(20_000) });
export const ChatStateSchema = z.object({ messages: z.array(ChatMessageSchema), busy: z.boolean() });
export type ChatState = z.infer<typeof ChatStateSchema>;
