import { z } from 'zod';
import {
  RATE_WINDOW_KEYS,
  RateWindowsSchema,
  ReportProgressInputSchema,
  RunLiveSchema,
  RunProgressSchema,
  RunUsageSchema,
} from './activity';
import { STORY_POINTS, TicketTypeSchema } from './tickets';
import { DocToolSchemas } from './docs';
import { EpicNameSchema } from './epics';

/** F-02: per-role agent settings. Stored on the project, overridable by `.hivemind/agents.yaml` in the repo. */
/** Roles that work on a ticket (column triggers, manual start). */
export const RunnableRoleSchema = z.enum(['consultant', 'developer', 'reviewer', 'designer']);
export type RunnableRole = z.infer<typeof RunnableRoleSchema>;
/** Every role that can have a run; the orchestrator works on the chat, not on a ticket (F-15). */
export const RunRoleSchema = z.enum(['consultant', 'developer', 'reviewer', 'designer', 'orchestrator']);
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
  /** HIVE-91: false = the role starts no runs in this project (missing = active) */
  enabled: z.boolean().optional(),
  /** HIVE-91: where this role runs; only orchestrator and consultant can run on the server. Missing = project runLocation */
  runLocation: z.enum(['local', 'server']).optional(),
  /** HIVE-209: slots reserved for this role (0/missing = none) */
  reservedSlots: z.number().int().min(0).max(8).optional(),
  /** HIVE-209: at most this many runs of this role at once (null/missing = only the project limit) */
  maxSlots: z.number().int().min(1).max(8).nullable().optional(),
});
export type RoleConfig= z.infer<typeof RoleConfigSchema>;

/** HIVE-91: what the settings page edits per role. `triggerColumn` is the column name whose entry starts the role. */
export const AgentRoleSettingsSchema = z.object({
  enabled: z.boolean(),
  runLocation: z.enum(['local', 'server']),
  triggerColumn: z.string().min(1).nullable(),
  maxTurns: z.number().int().min(1).max(500),
  maxTokensPerTicket: z.number().int().min(0),
  reservedSlots: z.number().int().min(0).max(8).optional(),
  maxSlots: z.number().int().min(1).max(8).nullable().optional(),
});
export type AgentRoleSettings = z.infer<typeof AgentRoleSettingsSchema>;
export const SETTINGS_ROLES = ['orchestrator', 'consultant', 'developer', 'reviewer', 'designer'] as const;
export type SettingsRole = (typeof SETTINGS_ROLES)[number];

export const AgentSettingsSchema = z.object({
  columns: z.array(z.string()),
  roles: z.object({
    orchestrator: AgentRoleSettingsSchema,
    consultant: AgentRoleSettingsSchema,
    developer: AgentRoleSettingsSchema,
    reviewer: AgentRoleSettingsSchema,
    designer: AgentRoleSettingsSchema,
  }),
});
export type AgentSettings = z.infer<typeof AgentSettingsSchema>;

/** HIVE-91: effective run location of a role; only orchestrator and consultant ever run on the server. */
export function roleRunsOnServer(projectLocation: string, stored: unknown, role: string): boolean {
  if (role !== 'orchestrator' && role !== 'consultant') return false;
  const own = ((stored ?? {}) as Record<string, { runLocation?: string } | undefined>)[role]?.runLocation;
  return (own ?? projectLocation) === 'server';
}

export const UpdateAgentSettingsSchema = z.object({
  roles: z
    .object({
      orchestrator: AgentRoleSettingsSchema.partial(),
      consultant: AgentRoleSettingsSchema.partial(),
      developer: AgentRoleSettingsSchema.partial(),
      reviewer: AgentRoleSettingsSchema.partial(),
      designer: AgentRoleSettingsSchema.partial(),
    })
    .partial(),
});
export type UpdateAgentSettings = z.infer<typeof UpdateAgentSettingsSchema>;

export const AgentConfigSchema = z.object({
  orchestrator: RoleConfigSchema,
  consultant: RoleConfigSchema,
  developer: RoleConfigSchema,
  reviewer: RoleConfigSchema,
  /** HIVE-34: the only agent (besides the human) that may change design files */
  designer: RoleConfigSchema,
  /** Base branch for ticket branches */
  baseBranch: z.string().min(1).default('dev'),
  /** HIVE-159: same agent error this many times in a row stops the ticket (default 3) */
  loopThreshold: z.number().int().min(1).max(20).optional(),
});
export type AgentConfig =z.infer<typeof AgentConfigSchema>;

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
      'pnpm --filter @ab/web shot',
      'pnpm verify',
    ],
    autoMerge: false,
  },
  reviewer: {
    model: 'sonnet',
    modelTiers: [],
    prompt: '',
    tools: ['Read', 'Grep', 'Bash'],
    maxTurns: 40,
    maxTokensPerTicket: 500_000,
    commands: [
      'pnpm verify',
      'pnpm install --filter',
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
  designer: {
    model: 'sonnet',
    modelTiers: [],
    prompt: '',
    tools: ['Read', 'Glob', 'Grep', 'Edit', 'Write', 'Bash'],
    maxTurns: 40,
    maxTokensPerTicket: 0,
    commands: ['pnpm lint', 'pnpm typecheck', 'pnpm --filter', 'pnpm --filter @ab/web shot', 'git status', 'git diff', 'git add', 'git commit', 'git log'],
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
    designer: RoleConfigSchema.partial(),
    baseBranch: z.string().min(1),
    loopThreshold: z.number().int().min(1).max(20),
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
      designer: { ...out.designer, ...o.data.designer, autoMerge: false },
      baseBranch: o.data.baseBranch ?? out.baseBranch,
      ...((o.data.loopThreshold ?? out.loopThreshold) !== undefined
        ? { loopThreshold: o.data.loopThreshold ?? out.loopThreshold }
        : {}),
    };
  }
  return out;
}

// ---------- HIVE-38: agents.yaml ----------
/** Where a value of the effective config comes from. Order of precedence: default < file < project. */
export const CONFIG_SOURCES = ['default', 'file', 'project'] as const;
export type ConfigSource = (typeof CONFIG_SOURCES)[number];
export const CONFIG_ROLES = ['orchestrator', 'consultant', 'developer', 'reviewer', 'designer'] as const;
export const ROLE_CONFIG_FIELDS = ['model', 'prompt', 'tools', 'maxTurns', 'maxTokensPerTicket', 'commands'] as const;
export const AGENTS_FILE_NAME = 'agents.yaml';
export const AGENTS_FILE_MAX_BYTES = 64 * 1024;

/** The one place that decides the order of the sources: default < agents.yaml < project settings. */
export function resolveAgentConfig(file?: unknown, project?: unknown): AgentConfig {
  return mergeAgentConfig(DEFAULT_AGENT_CONFIG, file, project);
}

const parsedOverride = (raw: unknown): AgentConfigOverride => {
  const o = AgentConfigOverrideSchema.safeParse(raw ?? {});
  return o.success ? o.data : {};
};

/** Source per value: `baseBranch` and `<role>.<field>`. Project settings win over the file, the file over the default. */
export function configSources(file?: unknown, project?: unknown): Record<string, ConfigSource> {
  const f = parsedOverride(file);
  const p = parsedOverride(project);
  const pick = (inFile: boolean, inProject: boolean): ConfigSource => (inProject ? 'project' : inFile ? 'file' : 'default');
  const out: Record<string, ConfigSource> = { baseBranch: pick(f.baseBranch !== undefined, p.baseBranch !== undefined) };
  for (const role of CONFIG_ROLES)
    for (const field of ROLE_CONFIG_FIELDS)
      out[`${role}.${field}`] = pick(f[role]?.[field] !== undefined, p[role]?.[field] !== undefined);
  return out;
}

/** What the app found in the repo; it reports this to the server so the settings page can show it. */
export const AgentsFileStateSchema = z.object({
  status: z.enum(['ok', 'missing', 'invalid']),
  /** validated override (status ok) */
  config: AgentConfigOverrideSchema.optional(),
  /** German message with file, line and field path (status invalid); never contains values */
  error: z.string().max(2000).optional(),
});
export type AgentsFileState = z.infer<typeof AgentsFileStateSchema>;
/** as stored on the project and shown in the settings */
export const StoredAgentsFileSchema = AgentsFileStateSchema.extend({ readAt: z.string() });

/** System prompt = role template (with `{{BASE}}`) + the base branch + the project's extra rules. */
export function renderSystemPrompt(template: string, baseBranch: string, extra: string): string {
  const base = template.replaceAll('{{BASE}}', baseBranch);
  return extra.trim() ? `${base}\n\nProject rules:\n${extra.trim()}` : base;
}

/** HIVE-29: model settings per ticket role as shown and edited in the project settings. */
const RoleModelSchema = RoleConfigSchema.pick({ model: true, modelTiers: true });
export const ModelSettingsSchema = z.object({
  consultant: RoleModelSchema,
  developer: RoleModelSchema,
  reviewer: RoleModelSchema,
  designer: RoleModelSchema,
});
export type ModelSettings = z.infer<typeof ModelSettingsSchema>;

/** HIVE-29: highest tier with `minPoints <= points` wins, else the role default; no points = default. */
export function pickModelByRule(
  rule: { model: string; modelTiers?: ModelTier[] },
  points: number | null | undefined,
): string {
  if (points == null) return rule.model;
  let best: ModelTier | undefined;
  for (const t of rule.modelTiers ?? []) if (t.minPoints <= points && (!best || t.minPoints > best.minPoints)) best = t;
  return best?.model ?? rule.model;
}

export function pickModel(config: AgentConfig, role: RunRole, points: number | null | undefined): string {
  return pickModelByRule(config[role], points);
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
  /** HIVE-182: model turns of the run (0 for old runs) */
  turns: z.number().int().nonnegative().default(0),
  error: z.string().nullable(),
  startedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
  createdAt: z.string(),
  /** HIVE-24: live numbers of the running attempt */
  live: RunLiveSchema.nullable().optional(),
  /** HIVE-178: the log of this run is still stored (only set in `GET /tickets/:key/runs`) */
  activityAvailable: z.boolean().optional(),
});
export type AgentRun= z.infer<typeof AgentRunSchema>;

/** HIVE-24: one line of the "Agenten" overview (all projects). */
export const ActiveRunSchema = AgentRunSchema.extend({
  ticketKey: z.string().nullable(),
  ticketTitle: z.string().nullable(),
  projectKey: z.string(),
  machineName: z.string().nullable(),
  /** why a queued run does not start yet */
  waitReason: z.string().nullable(),
  /** HIVE-76: place in the start order (1 = next) and why it is ahead of the following runs; null if not queued */
  queueRank: z.number().int().nullable().default(null),
  queueReason: z.string().nullable().default(null),
});
export type ActiveRun = z.infer<typeof ActiveRunSchema>;

/** HIVE-256: reference screenshot for the designer (PNG, long edge already scaled down), base64 */
export const RunImageSchema = z.object({
  name: z.string().min(1).max(120),
  mediaType: z.literal('image/png'),
  data: z.string().max(14_000_000),
});
export type RunImage = z.infer<typeof RunImageSchema>;

/** server → machine `run.start` */
export const RunStartSchema = z.object({
  /** HIVE-256: images for the first message; only designer runs ever get any (max 4) */
  images: z.array(RunImageSchema).max(4).optional(),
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
  /** HIVE-25: token budget of this run; it stops at BUDGET_STOP_FACTOR × budget. Absent = no budget. */
  budget: z.number().int().positive().optional(),
  /** HIVE-38: raw project override. With it the app merges default < agents.yaml < project itself. */
  projectConfig: AgentConfigOverrideSchema.optional(),
  /** HIVE-90: "Nur dieses Mal" commands of this ticket; they survive the agents.yaml merge of `config` */
  onceCommands: z.array(z.string()).optional(),
  /** HIVE-113: the human allowed this run to read images (tag `bild-ansehen` or comment "schau dir das Bild an") */
  viewImages: z.boolean().optional(),
  /** HIVE-38: system prompt without project rules, `{{BASE}}` not yet replaced (rebuilt after the merge) */
  systemPromptTemplate: z.string().optional(),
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
  /** `budget`: stopped at a step boundary because of the token budget (HIVE-25); the run waits for a decision */
  status: z.enum(['done', 'failed', 'waiting', 'stopped', 'limited', 'budget']),
  usage: RunUsageSchema,
  /** HIVE-25: budget the run was measured against (status budget) */
  budget: z.number().int().positive().optional(),
  error: z.string().max(2000).optional(),
  /** HIVE-159: HEAD of the ticket branch in the agent's worktree (absent for server runs) */
  headSha: z.string().max(64).optional(),
  /** epoch ms when the 5h window reopens (status limited) */
  resetsAt: z.number().int().optional(),
  /** HIVE-65: latest known rate windows; with status limited, `limitedWindow` says which one is used up */
  windows: RateWindowsSchema.optional(),
  limitedWindow: z.enum(RATE_WINDOW_KEYS).optional(),
  /** orchestrator: final answer for the chat */
  reply: z.string().max(40_000).optional(),
});
export type RunFinished = z.infer<typeof RunFinishedSchema>;

/** HIVE-64: machine → server `runs.sync`: the run ids the app considers active; the server answers `{ stale }` */
export const RunsSyncSchema = z.object({ runIds: z.array(z.string()).max(200) });

export const QueueStateSchema = z.object({
  pausedUntil: z.string().nullable(),
  /** why the queue is paused; `update` has no end (pausedUntil stays null) */
  pausedReason: z.enum(['limit', 'weekly', 'budget', 'daily', 'update']).nullable().optional(),
  running: z.number().int(),
  queued: z.number().int(),
  /** HIVE-65: last known rate windows of the Claude account */
  windows: RateWindowsSchema.optional(),
  /** when a machine last reported known values (ISO); the server keeps the last values across restarts */
  windowsUpdatedAt: z.string().nullable().optional(),
  /** HIVE-87: why no usage is available (e.g. token without profile scope); null/absent = fine */
  usageNote: z.string().nullable().optional(),
  /** HIVE-65: agents pause from this weekly percentage on (weekly cap); null = off */
  weeklyBudget: z.number().int().min(1).max(100).nullable().optional(),
  /** HIVE-65: daily budget derived from the weekly cap; null while the cap is off or no weekly value is known */
  daily: z
    .object({
      /** false = feature switched off completely */
      enabled: z.boolean(),
      /** percentage points of weekly utilization agents may use today (incl. a raise) */
      allowance: z.number(),
      /** percentage points used since the start of the day */
      used: z.number(),
      /** weekly utilization at the start of the day */
      base: z.number(),
      /** today's override: `off` = no daily limit today, `raise` = allowance raised by `raisedBy` */
      override: z.enum(['off', 'raise']).nullable(),
      raisedBy: z.number().nullable(),
    })
    .nullable()
    .optional(),
});
export type QueueState = z.infer<typeof QueueStateSchema>;
/** HIVE-65: override of the daily budget (UI and connector); `off`/`raise` hold for today only */
export const DailyBudgetActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('today_off') }),
  z.object({ action: z.literal('raise'), percent: z.number().min(0.5).max(100) }),
  z.object({ action: z.literal('reset') }),
  z.object({ action: z.literal('disable') }),
  z.object({ action: z.literal('enable') }),
]);
export type DailyBudgetAction = z.infer<typeof DailyBudgetActionSchema>;
/** HIVE-65: `percent: null` switches the weekly budget off */
export const SetWeeklyBudgetInputSchema = z.object({ percent: z.number().int().min(1).max(100).nullable() });

/** HIVE-228: weekly cap via connector/orchestrator; `until_reset` falls back to the previous value at the weekly reset */
export const WeeklyCapScopeSchema = z.enum(['permanent', 'until_reset']);
export type WeeklyCapScope = z.infer<typeof WeeklyCapScopeSchema>;
export const SetWeeklyCapInputSchema = z.object({ value: z.number().int().min(1).max(100), scope: WeeklyCapScopeSchema });
export type SetWeeklyCapInput = z.infer<typeof SetWeeklyCapInputSchema>;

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

/** Options that take a value in the next word (kept in the prefix, they are not the subcommand). */
const VALUE_FLAGS = new Set(['--filter', '-F', '-C', '--dir', '--cwd', '--prefix']);
/** Options that carry inline code; the code itself is never part of a prefix. */
const CODE_FLAGS = new Set(['-e', '-c', '-p', '--eval', '--print']);
/** Programs that run arbitrary code or shell strings: only ever "Nur dieses Mal". */
const NEVER_PROGRAMS = new Set(['npx', 'pnpx', 'bunx', 'sh', 'bash', 'zsh', 'dash', 'cmd', 'powershell', 'pwsh', 'eval']);
const PACKAGE_MANAGERS = new Set(['pnpm', 'npm', 'yarn', 'bun']);
const INTERPRETERS = new Set(['node', 'python', 'python3', 'deno', 'ruby', 'perl']);

/**
 * Narrowest prefix of a command: program, its leading options (with their values) and the first
 * subcommand, e.g. "pnpm --filter @ab/local-agent add". Package names and later arguments are left out.
 * `run` also keeps the script name. Inline code (`node -e <code>`) is never part of it.
 */
export function commandPrefix(command: string): string {
  const t = command.trim().split(/\s+/);
  if (!t[0]) return '';
  const out = [t[0]];
  for (let i = 1; i < t.length; i++) {
    const w = t[i]!;
    if (w.startsWith('-')) {
      out.push(w);
      if (CODE_FLAGS.has(w)) break;
      if (VALUE_FLAGS.has(w) && i + 1 < t.length) out.push(t[++i]!);
      continue;
    }
    out.push(w);
    if (w === 'run' && PACKAGE_MANAGERS.has(t[0]) && i + 1 < t.length && !t[i + 1]!.startsWith('-')) out.push(t[i + 1]!);
    break;
  }
  return out.join(' ');
}

/** True when a command may be remembered for the project ("Immer"); false = only "Nur dieses Mal". */
export function isPersistentGrantable(command: string): boolean {
  const prefix = commandPrefix(command).split(' ');
  const program = prefix[0] ?? '';
  if (prefix.length < 2) return false; // never just the program
  if (NEVER_PROGRAMS.has(program)) return false;
  const rest = prefix.slice(1);
  if (PACKAGE_MANAGERS.has(program) && rest.some((w) => w === 'exec' || w === 'dlx' || w === 'x')) return false;
  if (INTERPRETERS.has(program) && rest.some((w) => CODE_FLAGS.has(w))) return false;
  return true;
}

/** Marks a stored question as a permission request. */
export const PermissionRequestSchema = RequestPermissionInputSchema.extend({ prefix: z.string() });
export type PermissionRequest = z.infer<typeof PermissionRequestSchema>;

/** Question form of a permission request: once, always (when allowed for this command) or deny. */
export function permissionQuestion(input: RequestPermissionInput): AskUserInput {
  const prefix = commandPrefix(input.command);
  const always = isPersistentGrantable(input.command);
  return {
    title: `Freigabe für ${prefix}`,
    questions: [
      {
        id: 'decision',
        type: 'single',
        label: `Darf der Entwickler „${input.command}“ ausführen? ${input.reason}`,
        options: [
          { value: 'once', label: 'Nur dieses Mal', description: `Erlaubt „${input.command}“ nur für diesen Lauf` },
          ...(always
            ? [{ value: 'always', label: 'Immer für dieses Projekt', description: `Gibt „${prefix}“ (mit beliebigen weiteren Argumenten) frei` }]
            : []),
          { value: 'deny', label: 'Ablehnen' },
        ],
        allowOther: false,
      },
    ],
  };
}

/**
 * HIVE-63 migration: one-word entries (e.g. "pnpm") came from the old, too broad approval. Each is replaced by
 * the prefixes of the commands that were actually requested for it (when still grantable); otherwise removed.
 */
export function narrowLegacyCommands(
  commands: string[],
  requested: string[],
): { commands: string[]; narrowed: Record<string, string[]>; removed: string[] } {
  const out: string[] = [];
  const narrowed: Record<string, string[]> = {};
  const removed: string[] = [];
  const add = (p: string) => {
    if (!out.includes(p)) out.push(p);
  };
  for (const entry of commands) {
    if (entry.trim().includes(' ')) {
      add(entry);
      continue;
    }
    const prefixes = [
      ...new Set(
        requested
          .filter((c) => c.trim().split(/\s+/)[0] === entry && isPersistentGrantable(c))
          .map((c) => commandPrefix(c)),
      ),
    ];
    if (prefixes.length === 0) removed.push(entry);
    else {
      narrowed[entry] = prefixes;
      prefixes.forEach(add);
    }
  }
  return { commands: out, narrowed, removed };
}

/** Commands approved with "Nur dieses Mal" on a ticket; the next run of that ticket may use them. */
/** HIVE-113: ticket tag that lets a run read images */
export const VIEW_IMAGES_TAG = 'bild-ansehen';
/** HIVE-113: images may be read when the human set the tag or wrote "schau dir das Bild an" (case-insensitive) */
export function wantsImages(
  tags: ReadonlyArray<string | { name?: string }> | undefined,
  comments: ReadonlyArray<{ authorRole?: string; body?: string }>,
): boolean {
  if ((tags ?? []).some((t) => (typeof t === 'string' ? t : t.name) === VIEW_IMAGES_TAG)) return true;
  return comments.some((c) => c.authorRole === 'human' && /schau dir das bild an/i.test(c.body ?? ''));
}

export function onceCommands(
  comments: ReadonlyArray<{ question?: { permission?: { command: string } } | null; answers?: Record<string, unknown> | null }>,
  runId?: string,
  lostRuns: ReadonlySet<string> = new Set(),
): string[] {
  const out: string[] = [];
  for (const c of comments) {
    const p = c.question?.permission;
    // HIVE-90: a grant is used up by the first run that received it (`usedBy`); only that run may get it again (requeue).
    // HIVE-222: a run that failed or was stopped (restart) did not use it up, so the next run gets it again.
    const usedBy = c.answers?.usedBy;
    if (usedBy && usedBy !== runId && !lostRuns.has(String(usedBy))) continue;
    if (p && (c.answers?.decision === 'once' || c.answers?.decision === 'allow')) out.push(p.command);
  }
  return out;
}

// ---------- HIVE-25: hard token budget per ticket ----------
/** Rule of thumb: tokens a run may use per story point when the role has no explicit limit. One place to tune. */
export const TOKENS_PER_STORY_POINT = 40_000;
/** A run stops when it used this many times its budget. */
export const BUDGET_STOP_FACTOR = 2;
/** Prefix of the first answer value of the budget question: `budget:<new budget>` or `abort`. */
export const BUDGET_QUESTION_ID = 'budget_decision';
export const BUDGET_MULTIPLES = [1.5, 2, 3] as const;

/** Budget of a ticket: explicit role limit (> 0) first, else story points × rule of thumb, else none (null). */
export function ticketTokenBudget(maxTokensPerTicket: number, storyPoints: number | null | undefined): number | null {
  if (maxTokensPerTicket > 0) return Math.floor(maxTokensPerTicket);
  if (storyPoints && storyPoints > 0) return Math.round(storyPoints * TOKENS_PER_STORY_POINT);
  return null;
}

/** Usage at which the run stops. */
export const budgetStopLimit = (budget: number): number => budget * BUDGET_STOP_FACTOR;

/** Tokens that count against the budget (cache reads are cheap and would blow it up). */
export const budgetUsage = (u: { inputTokens: number; outputTokens: number }): number => u.inputTokens + u.outputTokens;

/** Question after a budget stop: continue with a larger budget (pick a multiple or type a number) or abort. */
export function budgetQuestion(budget: number, used: number): AskUserInput {
  const fmt = (n: number) => n.toLocaleString('de-DE');
  return {
    title: 'Token-Budget überschritten',
    questions: [
      {
        id: BUDGET_QUESTION_ID,
        type: 'single',
        label: `Der Lauf hat ${fmt(used)} Token verbraucht (Budget ${fmt(budget)}, Stopp ab ${fmt(budgetStopLimit(budget))}). Wie geht es weiter?`,
        options: [
          ...BUDGET_MULTIPLES.map((m) => ({
            value: `budget:${Math.round(budget * m)}`,
            label: `Mit mehr Budget weitermachen: ${fmt(Math.round(budget * m))} Token`,
            description: `${m}-faches Budget`,
          })),
          { value: 'abort', label: 'Abbrechen', description: 'Beendet den Lauf, es wird nichts weiter verbraucht' },
        ],
        recommended: `budget:${Math.round(budget * 2)}`,
        placeholder: 'Eigenes Budget als Zahl, z. B. 400000',
        allowOther: true,
      },
    ],
  };
}

/** Reads the answer of the budget question: new budget, `abort`, or null when it is not a usable answer. */
export function budgetDecision(answers: Record<string, unknown>): { abort: true } | { budget: number } | null {
  const a = answers[BUDGET_QUESTION_ID];
  const other = answers[`${BUDGET_QUESTION_ID}_other`];
  if (typeof other === 'string' && other.trim()) {
    const n = Number(other.replace(/[.\s_]/g, ''));
    return Number.isFinite(n) && n > 0 ? { budget: Math.floor(n) } : null;
  }
  if (a === 'abort') return { abort: true };
  if (typeof a === 'string' && a.startsWith('budget:')) {
    const n = Number(a.slice(7));
    return Number.isFinite(n) && n > 0 ? { budget: Math.floor(n) } : null;
  }
  return null;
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

/** HIVE-39: limits of one split; the umbrella ticket needs at least two sub-tickets */
export const SPLIT_MIN = 2;
export const SPLIT_MAX = 10;
export const SplitTicketItemSchema = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().max(20_000).optional(),
  points: z.number().refine((n) => (STORY_POINTS as readonly number[]).includes(n), 'Ungültige Storypunkte'),
  /** 0-based indexes of sub-tickets in the same list that must be finished first */
  dependsOn: z.array(z.number().int().min(0)).max(SPLIT_MAX).optional(),
});
export type SplitTicketItem = z.infer<typeof SplitTicketItemSchema>;
/** Error text for a bad dependency graph (index out of range, self reference, cycle), else null. */
export function splitDependencyError(items: { dependsOn?: number[] }[]): string | null {
  for (const [i, it] of items.entries())
    for (const d of it.dependsOn ?? []) {
      if (d >= items.length) return `Abhängigkeit ${d} gibt es nicht (Unter-Ticket ${i})`;
      if (d === i) return `Unter-Ticket ${i} kann nicht von sich selbst abhängen`;
    }
  const state = items.map(() => 0); // 0 new, 1 visiting, 2 done
  const visit = (n: number): boolean => {
    if (state[n] === 1) return true;
    if (state[n] === 2) return false;
    state[n] = 1;
    const cyclic = (items[n]!.dependsOn ?? []).some(visit);
    state[n] = 2;
    return cyclic;
  };
  return items.some((_, i) => visit(i)) ? 'Die Abhängigkeiten der Unter-Tickets bilden einen Zyklus' : null;
}
export const SplitTicketInputSchema = z.object({
  /** HIVE-185: optional epic name; the split ticket and its sub-tickets are put into that epic (created if missing) */
  epic: EpicNameSchema.optional(),
  tickets: z
    .array(SplitTicketItemSchema)
    .min(SPLIT_MIN, `Eine Aufteilung braucht mindestens ${SPLIT_MIN} Unter-Tickets`)
    .max(SPLIT_MAX, `Eine Aufteilung erlaubt höchstens ${SPLIT_MAX} Unter-Tickets`)
    .superRefine((items, ctx) => {
      const err = splitDependencyError(items);
      if (err) ctx.addIssue({ code: 'custom', message: err });
    }),
});
export type SplitTicketInput = z.infer<typeof SplitTicketInputSchema>;

// ---------- HIVE-148: orchestrator tools shared with the MCP connector (same names, same server logic) ----------
/** HIVE-240: page size of get_column */
export const COLUMN_PAGE_DEFAULT = 20;
export const COLUMN_PAGE_MAX = 50;
const opTicket = z.string().max(40);
const opColumn = z.string().min(1).max(40);
const opAgents = z.number().int().min(1).max(8);
/**
 * Name → short description (model-facing, kept lean for tokens) and parameters without `runId`/`project`
 * (the project is always the run's own). The server runs them with the MCP tool code (`McpToolsService`).
 * Never in here: delete_ticket, delete_column, update_server, update_app, server_settings (they stay with the user).
 */
export const ORCHESTRATOR_OPS = {
  move_ticket: ['Move a ticket to a column by name; columns with an agent start it.', { ticket: opTicket, column: opColumn, position: z.number().int().min(0).optional() }],
  comment_ticket: ['Comment on a ticket (as Orchestrator).', { ticket: opTicket, text: z.string().trim().min(1).max(20_000) }],
  list_open_questions: ['Open agent questions of this project with their options.', {}],
  answer_question: ['Answer the open question of a ticket: answers = question id → value (list for multi). Permission and budget questions only the user answers.', { ticket: opTicket, answers: AnswersSchema }],
  list_runs: ['Running and waiting agent runs: ticket, role, step, tokens, wait reason.', {}],
  get_run_activity: ['Log of the last run of a ticket; detail=true adds diffs and outputs.', { ticket: opTicket, last: z.number().int().min(1).max(200).optional(), detail: z.boolean().optional() }],
  get_consumption: ['Token usage of a period (UTC days, default 30): new/cache/weighted, top tickets, per role, per day, tokens per story point.', { from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), top: z.number().int().min(1).max(10).optional() }],
  queue_state: ['Queue: running and waiting agents, pauses, 5h/week usage, daily budget.', {}],
  get_board: ['Columns with their tickets and agent state; optional tag filter. "Fertig" only as a count.', { tags: z.array(z.string().max(24)).max(10).optional() }],
  get_column: ['Tickets of one column page by page as short lines plus total (limit default 20, max 50).', { column: opColumn, offset: z.number().int().min(0).optional(), limit: z.number().int().min(1).max(COLUMN_PAGE_MAX).optional() }],
  get_project: ['Project state: paused, agent limits, run location, machine, project doc.', {}],
  search_tickets: ['Search tickets by text, also archived.', { query: z.string().trim().min(1).max(200), scope: z.enum(['all', 'active', 'archived']).optional() }],
  list_machines: ['Connected machines: name, online, app version.', {}],
  machine_info: ['Ask one machine (by name): version, system, app settings.', { machine: z.string().min(1).max(80) }],
  versions: ['Server and machine versions, update available.', {}],
  list_notifications: ['Notifications, newest first.', { unreadOnly: z.boolean().optional() }],
  set_parallel_agents: ['Max (count 1-8) and optional min parallel agents of the project.', { count: opAgents, min: opAgents.optional() }],
  set_agent_override: ['Override the agent count until end of day; no count lifts it.', { count: opAgents.optional() }],
  pause_project: ['Pause the project (no new agents) or resume it.', { paused: z.boolean() }],
  pause_all: ['Stop all agents with WIP commit and pause the project (for deploys).', {}],
  resume_all: ['Resume after pause_all and re-queue the stopped runs.', {}],
  create_column: ['New column at the end of the board.', { name: z.string().trim().min(1).max(40) }],
  update_column: ['Rename/move a column, set queuePriority (0-1000) or agentLimit (1-8, null = project limit).', { column: opColumn, name: z.string().trim().min(1).max(40).optional(), position: z.number().int().min(0).optional(), queuePriority: z.number().int().min(0).max(1000).optional(), agentLimit: opAgents.nullable().optional() }],
  set_daily_budget: ['Daily budget: today_off, raise (percent), reset, disable, enable.', { action: z.enum(['today_off', 'raise', 'reset', 'disable', 'enable']), percent: z.number().min(0.5).max(100).optional() }],
  set_weekly_budget: ['Weekly cap (percent, 1-100); scope permanent or until_reset. Re-checks a budget pause at once.', { value: z.number().int().min(1).max(100), scope: z.enum(['permanent', 'until_reset']) }],
  rebuild_docs: ['Rebuild the project docs graph.', {}],
} as const satisfies Record<string, readonly [string, z.ZodRawShape]>;
export type OrchestratorOp = keyof typeof ORCHESTRATOR_OPS;
export const orchestratorOpMethod = (op: string): string => `orch.${op}`;
const orchestratorOpSchemas = Object.fromEntries(
  Object.entries(ORCHESTRATOR_OPS).map(([name, [, shape]]) => [
    orchestratorOpMethod(name),
    z.object({ runId: z.string(), ...shape }),
  ]),
) as unknown as Record<`orch.${OrchestratorOp}`, z.ZodType>;

// ---------- board tools (F-12), machine → server requests ----------
export const BoardToolSchemas = {
  ...orchestratorOpSchemas,
  'board.split_ticket': SplitTicketInputSchema.extend({ runId: z.string() }),
  'board.get_ticket': z.object({ runId: z.string() }),
  'board.comment': z.object({
    runId: z.string(),
    body: z.string().min(1).max(20_000),
    summary: z.string().trim().max(200).optional(),
  }),
  'board.get_comment': z.object({ runId: z.string(), id: z.string().min(1).max(100) }),
  'board.update_ticket': z.object({
    runId: z.string(),
    title: z.string().trim().min(1).max(200).optional(),
    description: z.string().max(40_000).optional(),
    type: TicketTypeSchema.optional(),
  }),
  'board.set_points': z.object({
    runId: z.string(),
    points: z.number().refine((n) => (STORY_POINTS as readonly number[]).includes(n)),
  }),
  'board.move_status': z.object({ runId: z.string(), column: z.string().min(1).max(40) }),
  /** HIVE-31: this ticket waits for `blockedBy` (consultant); `remove` lifts it again */
  'board.set_dependency': z.object({ runId: z.string(), blockedBy: z.string().max(40), remove: z.boolean().optional() }),
  /** HIVE-31 (orchestrator): same for any ticket of the project */
  'board.set_ticket_dependency': z.object({
    runId: z.string(),
    ticket: z.string().max(40),
    blockedBy: z.string().max(40),
    remove: z.boolean().optional(),
  }),
  'board.attach_file': z.object({
    runId: z.string(),
    fileName: z.string().min(1).max(200),
    mimeType: z.string().min(1).max(100),
    dataBase64: z.string().max(28_000_000),
  }),
  /** HIVE-256 (designer only): reload one reference screenshot of the base branch */
  'board.get_screenshot': z.object({ runId: z.string(), name: z.string().min(1).max(120) }),
  'board.ask_user': AskUserInputSchema.extend({ runId: z.string() }),
  'board.request_permission': RequestPermissionInputSchema.extend({ runId: z.string() }),
  'board.report_progress': ReportProgressInputSchema.extend({ runId: z.string() }),
  /** HIVE-65: idle poll of the app (usage API), no run needed */
  'usage.report': z.object({ windows: RateWindowsSchema, note: z.string().max(300).nullable().optional() }),
  /** HIVE-38: the app reports what it found in `agents.yaml` before every run */
  'agents.file': AgentsFileStateSchema.extend({ runId: z.string() }),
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
          type: TicketTypeSchema.optional(),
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
  // HIVE-32: orchestrator tools `get_ticket` / `update_ticket` (own method names, the agent ones are `board.get_ticket` …)
  'board.read_ticket': z.object({ runId: z.string(), ticket: z.string().max(40), full: z.boolean().optional() }),
  // the changed fields are validated on the server with UpdateTicketInputSchema (board.ts imports this file, no cycle)
  'board.edit_ticket': z.object({ runId: z.string(), ticket: z.string().max(40) }).passthrough(),
  'board.start_agent': z.object({ runId: z.string(), ticket: z.string(), role: RunnableRoleSchema }),
  'board.stop_agent': z.object({ runId: z.string(), ticket: z.string() }),
  /** HIVE-138: CI runs of a branch / start a workflow; the server checks role, ticket and branch, the token stays there */
  'ci.status': z.object({ runId: z.string(), branch: z.string().trim().min(1).max(200) }),
  /** HIVE-167: the run ends, the server watches the checks of the branch head and restarts the same role once they are done */
  'ci.wait': z.object({ runId: z.string(), branch: z.string().trim().min(1).max(200) }),
  'ci.run_workflow': z.object({
    runId: z.string(),
    name: z.string().trim().min(1).max(100),
    branch: z.string().trim().min(1).max(200),
    /** orchestrator only: the user explicitly asked for this (release workflow) */
    explicit: z.boolean().optional(),
    // HIVE-142: strict, so the tunnel refuses `inputs` (only the Hivemind connector may pass them)
  }).strict(),
  ...DocToolSchemas,
} as const;
export type BoardToolMethod = keyof typeof BoardToolSchemas;

// ---------- orchestrator chat (F-15) ----------
export const ChatMessageSchema = z.object({
  id: z.string(),
  /** HIVE-210: context project of the message; null = no project named (the chat itself is server-wide). */
  projectId: z.string().nullable(),
  role: z.enum(['user', 'orchestrator']),
  body: z.string(),
  createdAt: z.string(),
});
export type ChatMessage = z.infer<typeof ChatMessageSchema>;
export const SendChatInputSchema = z.object({
  body: z.string().trim().min(1).max(20_000),
  /** HIVE-210: optional context project for the server-wide chat. */
  projectKey: z.string().trim().min(1).max(20).optional(),
});
export const ChatStateSchema = z.object({ messages: z.array(ChatMessageSchema), busy: z.boolean() });
export type ChatState = z.infer<typeof ChatStateSchema>;

// ---------- HIVE-77: agent count between min and max ----------

/** Daily budget data (HIVE-65); both values are fractions of the day's budget / of the elapsed day, 0..1. */
export interface DayBudgetUsage {
  used: number;
  elapsed: number;
}

export interface TargetAgentInput {
  min: number;
  max: number;
  /** Manual override of today (already checked against the day); wins over everything */
  override?: number | null;
  /** Count the scheduler used last time (for stepwise changes); defaults to max */
  current?: number | null;
  /** Without budget data the count is simply max */
  usage?: DayBudgetUsage | null;
  /** Queued runs waiting for a free slot */
  waiting?: number;
}

export interface TargetAgents {
  count: number;
  overridden: boolean;
  /** German reason when the count is below max, else null */
  throttleReason: string | null;
}

/** Budget use above plan by this margin steps the count down; below it by the margin (and waiting runs) steps up. */
export const AGENT_BUDGET_MARGIN = 0.1;

/** HIVE-77: pure target count; one step per call (hysteresis), always within min..max. Never stops running agents. */
export function targetAgentCount(i: TargetAgentInput): TargetAgents {
  const min = Math.max(1, Math.min(i.min, i.max));
  const max = Math.min(8, Math.max(i.min, i.max));
  const clamp = (n: number): number => Math.min(max, Math.max(min, n));
  if (i.override != null) return { count: clamp(i.override), overridden: true, throttleReason: null };
  const current = clamp(i.current ?? max);
  if (!i.usage || min === max) return { count: max, overridden: false, throttleReason: null };
  const { used, elapsed } = i.usage;
  let count = current;
  if (used > elapsed + AGENT_BUDGET_MARGIN) count = current - 1;
  else if (used < elapsed - AGENT_BUDGET_MARGIN && (i.waiting ?? 0) > 0) count = current + 1;
  count = clamp(count);
  const throttleReason =
    count < max ? `gedrosselt: Tagesbudget zu ${Math.round(Math.min(1, Math.max(0, used)) * 100)} % verbraucht` : null;
  return { count, overridden: false, throttleReason };
}

// ---------- HIVE-209: reserved and maximum slots per agent role ----------
export interface RoleSlots {
  /** slots only this role may use (0 = none) */
  reserved?: number | null;
  /** at most this many at once (null/undefined = no own limit) */
  max?: number | null;
}

/** German error when the reservations do not fit the project maximum (or a role reserves more than its maximum), else null. */
export function slotReservationError(roles: Record<string, RoleSlots | undefined>, projectMax: number): string | null {
  let sum = 0;
  for (const [role, s] of Object.entries(roles)) {
    const r = s?.reserved ?? 0;
    sum += r;
    if (s?.max != null && r > s.max) return `Reservierung von ${role} (${r}) ist größer als sein Maximum (${s.max})`;
  }
  return sum > projectMax ? `Die Reservierungen (${sum}) übersteigen das Projekt-Maximum (${projectMax})` : null;
}

/**
 * HIVE-209: may one more run of `role` start? `running` = running runs per role. Slots a role has reserved but not
 * yet used stay free for it; the remaining slots form a shared pool for everybody (order = column rank, as before).
 */
export function roleSlotAvailable(i: {
  role: string;
  limit: number;
  running: Record<string, number>;
  roles: Record<string, RoleSlots | undefined>;
}): boolean {
  const own = i.running[i.role] ?? 0;
  const s = i.roles[i.role];
  if (s?.max != null && own >= s.max) return false;
  const total = Object.values(i.running).reduce((a, b) => a + b, 0);
  if (total >= i.limit) return false;
  if (own < (s?.reserved ?? 0)) return true; // inside the own reservation
  let held = 0; // reserved slots of the other roles that are still unused
  for (const [r, o] of Object.entries(i.roles)) if (r !== i.role) held += Math.max(0, (o?.reserved ?? 0) - (i.running[r] ?? 0));
  return total + held < i.limit;
}

/** "3 von 1–8, gedrosselt: …" / "…, übersteuert" */
export function agentCountLabel(p: {
  effective: number;
  min: number;
  max: number;
  overridden: boolean;
  throttleReason: string | null;
}): string {
  const range = p.min === p.max ? `${p.max}` : `${p.min}–${p.max}`;
  const base = `${p.effective} von ${range}`;
  if (p.overridden) return `${base}, übersteuert`;
  return p.throttleReason ? `${base}, ${p.throttleReason}` : base;
}
