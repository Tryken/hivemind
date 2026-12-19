import {
  type AnyPgColumn,
  boolean,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { USER_ROLES, type MachineHealth, type RunLive } from '@ab/shared';

const id = () => uuid('id').primaryKey().defaultRandom();
const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();

export const agentRole = pgEnum('agent_role', ['orchestrator', 'consultant', 'developer', 'human', 'reviewer', 'designer']);
export const ticketType = pgEnum('ticket_type', ['story', 'bug']);
export const runStatus = pgEnum('run_status', ['queued', 'running', 'waiting', 'done', 'failed', 'stopped']);

export const userRole = pgEnum('user_role', USER_ROLES);

/** F-32 */
export const users = pgTable('users', {
  id: id(),
  role: userRole('role').notNull().default('member'),
  username: text('username').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  totpSecret: text('totp_secret'), // AES-GCM encrypted
  totpPendingSecret: text('totp_pending_secret'), // encrypted, during setup only
  totpEnabled: boolean('totp_enabled').notNull().default(false),
  createdAt: createdAt(),
});

/** Session id = sha256(cookie token); the raw token is never stored. */
export const sessions = pgTable(
  'sessions',
  {
    id: text('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    mfaPassed: boolean('mfa_passed').notNull().default(false),
    createdAt: createdAt(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (t) => [index('sessions_user_idx').on(t.userId)],
);

/** F-31: one row per connected computer; token stored as sha256. */
export const machines = pgTable('machines', {
  id: id(),
  name: text('name').notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  appVersion: text('app_version'),
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true }),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  /** HIVE-36: per machine opt-in for receiving the server's Claude token over the tunnel */
  claudeTokenEnabled: boolean('claude_token_enabled').notNull().default(false),
  /** HIVE-129: last health the app reported (shown while the machine is offline) */
  health: jsonb('health').$type<MachineHealth>(),
  createdAt: createdAt(),
});

/** HIVE-155: log the app sent (option "Protokoll an den Server senden"), at most 10 MB per machine */
export const machineLogs = pgTable('machine_logs', {
  machineId: uuid('machine_id')
    .primaryKey()
    .references(() => machines.id, { onDelete: 'cascade' }),
  text: text('text').notNull().default(''),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** F-16: one row per instance (id = 1). The Claude token is stored AES-GCM encrypted, never in clear. */
export const serverSettings = pgTable('server_settings', {
  id: integer('id').primaryKey().default(1),
  claudeTokenEnc: text('claude_token_enc'),
  claudeTokenUpdatedAt: timestamp('claude_token_updated_at', { withTimezone: true }),
  /** HIVE-49 developer setting: install new releases automatically once no agent runs */
  autoUpdate: boolean('auto_update').notNull().default(false),
  /** HIVE-65: agents pause from this weekly utilization (percent); null = off */
  weeklyBudget: integer('weekly_budget'),
  /** HIVE-65: daily budget switch (only effective with a weekly cap) and the day's baseline/override as JSON */
  dailyEnabled: boolean('daily_enabled').notNull().default(true),
  dailyState: text('daily_state'),
});

/** HIVE-135: GitHub accounts; the token is AES-GCM encrypted (`encrypt`), only its last 4 chars are stored in clear */
export const githubAccounts = pgTable('github_accounts', {
  id: id(),
  label: text('label').notNull(),
  login: text('login').notNull(),
  tokenEnc: text('token_enc').notNull(),
  tokenTail: text('token_tail').notNull(),
  /** unchecked | ok | failed */
  checkStatus: text('check_status').notNull().default('unchecked'),
  checkedAt: timestamp('checked_at', { withTimezone: true }),
  /** HIVE-141: expiry from the `github-authentication-token-expiration` header at the last check; null = none */
  tokenExpiresAt: timestamp('token_expires_at', { withTimezone: true }),
  createdAt: createdAt(),
});

/** F-01, F-02 */
export const projects = pgTable('projects', {
  id: id(),
  /** HIVE-135: GitHub link; account removal nulls it */
  githubAccountId: uuid('github_account_id').references(() => githubAccounts.id, { onDelete: 'set null' }),
  githubRepo: text('github_repo'),
  githubBaseBranch: text('github_base_branch'),
  key: text('key').notNull().unique(), // ticket prefix, e.g. COZY
  name: text('name').notNull(),
  machineId: uuid('machine_id').references(() => machines.id, { onDelete: 'set null' }),
  repoPath: text('repo_path'),
  repoUrl: text('repo_url'),
  projectDoc: text('project_doc').notNull().default(''),
  agentConfig: jsonb('agent_config').notNull().default({}),
  /** HIVE-38: what the app found in agents.yaml at the last run (AgentsFileState + readAt); null = never reported */
  agentsFile: jsonb('agents_file'),
  maxParallelAgents: integer('max_parallel_agents').notNull().default(1),
  /** HIVE-77: lower bound of the agent count; the migration sets it to the old max */
  minParallelAgents: integer('min_parallel_agents').notNull().default(1),
  /** HIVE-77: manual override of the current count, valid on `overrideDay` (YYYY-MM-DD, server time) only */
  overrideParallelAgents: integer('override_parallel_agents'),
  overrideDay: text('override_day'),
  /** HIVE-77: daily token budget (input + output) of the project; null = no budget data, the count stays at max */
  dailyTokenBudget: integer('daily_token_budget'),
  paused: boolean('paused').notNull().default(false),
  /** HIVE-76: keep one agent slot free for reviews while other roles wait (only with 2+ slots) */
  reserveReviewSlot: boolean('reserve_review_slot').notNull().default(false),
  /** HIVE-253: orchestrator approves harmless permission requests itself */
  orchestratorApproval: boolean('orchestrator_approval').notNull().default(true),
  /** HIVE-59: since when the project is paused ("Angehalten seit …"); null while not paused */
  pausedAt: timestamp('paused_at', { withTimezone: true }),
  /** F-16: where orchestrator and consultant run (local | server); developers always run locally */
  runLocation: text('run_location').notNull().default('local'),
  /** HIVE-3: project override for the global archive delay (days); null = use global */
  archiveAfterDays: integer('archive_after_days'),
  ticketCounter: integer('ticket_counter').notNull().default(0),
  createdAt: createdAt(),
});

/** F-03: dynamic columns */
export const boardColumns = pgTable(
  'board_columns',
  {
    id: id(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    position: integer('position').notNull(),
    triggerRole: agentRole('trigger_role'),
    /** HIVE-76: queue rank of the agent runs of this column; higher starts first (default: position) */
    queuePriority: integer('queue_priority').notNull().default(0),
    /** HIVE-76: max agents of this column's role running at once; null = only the project limit */
    agentLimit: integer('agent_limit'),
    /** HIVE-131: 'backlog' = draft list left of "Neu" (no agent, no queue, no inbox); 'normal' otherwise */
    kind: text('kind').notNull().default('normal'),
  },
  (t) => [index('columns_project_idx').on(t.projectId)],
);

/** HIVE-185: epics group tickets of a project; deleting an epic only clears `tickets.epic_id`. */
export const epics = pgTable(
  'epics',
  {
    id: id(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('epics_project_idx').on(t.projectId)],
);

/** F-04 */
export const tickets = pgTable(
  'tickets',
  {
    id: id(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    number: integer('number').notNull(),
    columnId: uuid('column_id')
      .notNull()
      .references(() => boardColumns.id),
    position: integer('position').notNull().default(0),
    title: text('title').notNull(),
    description: text('description').notNull().default(''),
    type: ticketType('type').notNull().default('story'),
    priority: integer('priority').notNull().default(2),
    storyPoints: integer('story_points'),
    assignedRole: agentRole('assigned_role'),
    affectedFiles: jsonb('affected_files').$type<string[]>().notNull().default([]),
    dependsOn: jsonb('depends_on').$type<string[]>().notNull().default([]),
    /** HIVE-39: the umbrella ticket this one was split off from (null = normal ticket) */
    parentId: uuid('parent_id').references((): AnyPgColumn => tickets.id, { onDelete: 'set null' }),
    /** HIVE-185: epic of this ticket (null = none); the ticket survives deleting the epic */
    epicId: uuid('epic_id').references(() => epics.id, { onDelete: 'set null' }),
    branch: text('branch'),
    tokensUsed: integer('tokens_used').notNull().default(0),
    /** HIVE-22: custom tags and server-set system tags */
    tags: jsonb('tags').$type<string[]>().notNull().default([]),
    systemTags: jsonb('system_tags').$type<string[]>().notNull().default([]),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    /** HIVE-3: set while the ticket sits in "Fertig"; archivedAt set by the archive job */
    doneAt: timestamp('done_at', { withTimezone: true }),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    /** HIVE-31: one-time override of the dependency lock; reset when the next run starts */
    forceStart: boolean('force_start').notNull().default(false),
    /** HIVE-159: loop brake: branch HEAD at the last hand-over/return, last agent error and how often in a row */
    lastHeadSha: text('last_head_sha'),
    lastError: text('last_error'),
    errorCount: integer('error_count').notNull().default(0),
    /** set while the brake holds the ticket; "Fortsetzen" clears it */
    loopReason: text('loop_reason'),
    loopSha: text('loop_sha'),
    loopSince: timestamp('loop_since', { withTimezone: true }),
    /** HIVE-125: acceptance marks (criterion text → checked | skipped) */
    acceptance: jsonb('acceptance').$type<Record<string, 'checked' | 'skipped'>>().notNull().default({}),
    /** HIVE-158a: state "Wartet auf CI" – branch and commit being checked, start of the 45-min limit */
    ciBranch: text('ci_branch'),
    ciSha: text('ci_sha'),
    ciWaitStartedAt: timestamp('ci_wait_started_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('tickets_project_number_idx').on(t.projectId, t.number),
    index('tickets_column_idx').on(t.columnId),
  ],
);

/** HIVE-231: ticket snapshot per release; `tag` null = recorded at release start, not yet bound to a published version. */
export const releaseTickets = pgTable(
  'release_tickets',
  {
    id: id(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    tag: text('tag'),
    key: text('key').notNull(),
    title: text('title').notNull().default(''),
    type: ticketType('type').notNull().default('story'),
    storyPoints: integer('story_points'),
    /** backfilled from git: assignment not certain */
    incomplete: boolean('incomplete').notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [index('release_tickets_tag_idx').on(t.projectId, t.tag)],
);

/** HIVE-31: `ticketId` is blocked by `blockedById` (n:m); rows vanish with either ticket. */
export const ticketDependencies = pgTable(
  'ticket_dependencies',
  {
    ticketId: uuid('ticket_id')
      .notNull()
      .references(() => tickets.id, { onDelete: 'cascade' }),
    blockedById: uuid('blocked_by_id')
      .notNull()
      .references(() => tickets.id, { onDelete: 'cascade' }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.ticketId, t.blockedById] }), index('ticket_deps_blocker_idx').on(t.blockedById)],
);

/** HIVE-3: global key/value settings (e.g. archiveAfterDays) */
export const appSettings = pgTable('app_settings', {
  key: text('key').primaryKey(),
  value: jsonb('value').notNull(),
});

/** HIVE-206: server-wide agent library. `builtinRole` links the four default agents to the old role keys. */
export const agents = pgTable('agents', {
  id: id(),
  name: text('name').notNull().unique(),
  builtinRole: text('builtin_role').unique(),
  /** current base prompt; earlier versions live in `agent_prompt_versions` */
  basePrompt: text('base_prompt').notNull().default(''),
  /** model rule: { model, modelTiers: [{ minPoints, model }] } */
  modelRule: jsonb('model_rule').$type<{ model: string; modelTiers: { minPoints: number; model: string }[] }>().notNull(),
  /** permission levels: { tools, commands, maxTurns, maxTokensPerTicket } */
  permissions: jsonb('permissions')
    .$type<{ tools: string[]; commands: string[]; maxTurns: number; maxTokensPerTicket: number }>()
    .notNull(),
  runLocation: text('run_location').notNull().default('local'),
  /** slots kept free for this agent / maximum parallel runs (null = no maximum) */
  slotReserve: integer('slot_reserve').notNull().default(0),
  slotMax: integer('slot_max'),
  createdAt: createdAt(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** HIVE-206: every saved base prompt; earlier versions are kept */
export const agentPromptVersions = pgTable(
  'agent_prompt_versions',
  {
    id: id(),
    agentId: uuid('agent_id')
      .notNull()
      .references(() => agents.id, { onDelete: 'cascade' }),
    version: integer('version').notNull(),
    prompt: text('prompt').notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('agent_prompt_versions_idx').on(t.agentId, t.version)],
);

/** HIVE-206: an agent used in a project */
export const projectAgents = pgTable(
  'project_agents',
  {
    id: id(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    agentId: uuid('agent_id')
      .notNull()
      .references(() => agents.id, { onDelete: 'cascade' }),
    enabled: boolean('enabled').notNull().default(true),
  },
  (t) => [uniqueIndex('project_agents_idx').on(t.projectId, t.agentId)],
);

/** HIVE-206: column prompt of a project agent (one per column) */
export const projectAgentColumnPrompts = pgTable(
  'project_agent_column_prompts',
  {
    id: id(),
    projectAgentId: uuid('project_agent_id')
      .notNull()
      .references(() => projectAgents.id, { onDelete: 'cascade' }),
    columnId: uuid('column_id')
      .notNull()
      .references(() => boardColumns.id, { onDelete: 'cascade' }),
    prompt: text('prompt').notNull().default(''),
  },
  (t) => [uniqueIndex('project_agent_column_prompts_idx').on(t.projectAgentId, t.columnId)],
);

export const comments = pgTable(
  'comments',
  {
    id: id(),
    ticketId: uuid('ticket_id')
      .notNull()
      .references(() => tickets.id, { onDelete: 'cascade' }),
    authorRole: agentRole('author_role').notNull(),
    authorName: text('author_name').notNull(),
    body: text('body').notNull(),
    /** HIVE-60: one-line summary written by the agent; older agent comments reach the context as this line */
    summary: text('summary'),
    /** F-08: structured question form, answers stored alongside */
    question: jsonb('question'),
    answers: jsonb('answers'),
    createdAt: createdAt(),
    /** HIVE-153: soft delete; after the undo window the text is wiped, the row stays as log entry */
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: text('deleted_by'),
    purgedAt: timestamp('purged_at', { withTimezone: true }),
  },
  (t) => [index('comments_ticket_idx').on(t.ticketId)],
);

export const attachments = pgTable(
  'attachments',
  {
    id: id(),
    ticketId: uuid('ticket_id')
      .notNull()
      .references(() => tickets.id, { onDelete: 'cascade' }),
    fileName: text('file_name').notNull(),
    mimeType: text('mime_type').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    storagePath: text('storage_path').notNull(),
    /** HIVE-179: server-side thumbnail (max 320 px wide), null if none was made */
    thumbPath: text('thumb_path'),
    createdAt: createdAt(),
  },
  (t) => [index('attachments_ticket_idx').on(t.ticketId)],
);

/** F-14: one row per agent run, token usage per run */
export const agentRuns = pgTable(
  'agent_runs',
  {
    id: id(),
    ticketId: uuid('ticket_id').references(() => tickets.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    role: agentRole('role').notNull(),
    model: text('model').notNull(),
    status: runStatus('status').notNull().default('queued'),
    location: text('location').notNull().default('local'),
    machineId: uuid('machine_id').references(() => machines.id, { onDelete: 'set null' }),
    error: text('error'),
    inputTokens: integer('input_tokens').notNull().default(0),
    outputTokens: integer('output_tokens').notNull().default(0),
    cacheTokens: integer('cache_tokens').notNull().default(0),
    /** HIVE-182: model turns of the run (all attempts); old rows = 0 */
    turns: integer('turns').notNull().default(0),
    /** HIVE-24: numbers of the running attempt (cleared when it ends; the totals above get the final usage) */
    live: jsonb('live').$type<RunLive | null>(),
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index('agent_runs_ticket_idx').on(t.ticketId)],
);

/** HIVE-24: what a run did, step by step (capped per run, purged 30 days after it ended). */
export const runActivity = pgTable(
  'run_activity',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    runId: uuid('run_id')
      .notNull()
      .references(() => agentRuns.id, { onDelete: 'cascade' }),
    at: timestamp('at', { withTimezone: true }).notNull(),
    kind: text('kind').notNull(),
    tool: text('tool'),
    summary: text('summary').notNull(),
    detail: text('detail'),
    ok: boolean('ok'),
  },
  (t) => [index('run_activity_run_idx').on(t.runId, t.id)],
);

/** F-07 */
export const notifications = pgTable(
  'notifications',
  {
    id: id(),
    kind: text('kind').notNull(), // question | reply | ready | failed | limit
    title: text('title').notNull(),
    ticketId: uuid('ticket_id').references(() => tickets.id, { onDelete: 'cascade' }),
    readAt: timestamp('read_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index('notifications_unread_idx').on(t.readAt)],
);

/** F-15: orchestrator chat per project */
export const chatMessages = pgTable(
  'chat_messages',
  {
    id: id(),
    /** HIVE-210: context project, nullable; the chat is server-wide */
    projectId: uuid('project_id').references(() => projects.id, { onDelete: 'set null' }),
    role: text('role').notNull(), // user | orchestrator
    body: text('body').notNull(),
    runId: uuid('run_id').references(() => agentRuns.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [index('chat_project_idx').on(t.projectId, t.createdAt)],
);

/** M9-A: OAuth clients registered by MCP clients (Claude) via Dynamic Client Registration (RFC 7591). */
export const oauthClients = pgTable('oauth_clients', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  redirectUris: jsonb('redirect_uris').$type<string[]>().notNull(),
  createdAt: createdAt(),
});

/** Authorization codes: sha256 only, single use, short-lived; PKCE S256 challenge stored alongside. */
export const oauthCodes = pgTable('oauth_codes', {
  codeHash: text('code_hash').primaryKey(),
  clientId: text('client_id')
    .notNull()
    .references(() => oauthClients.id, { onDelete: 'cascade' }),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  redirectUri: text('redirect_uri').notNull(),
  codeChallenge: text('code_challenge').notNull(),
  /** null = all projects */
  projectIds: jsonb('project_ids').$type<string[] | null>(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
});

/** One row per connected app (consent); access + refresh token stored as sha256, refresh rotates. */
export const oauthGrants = pgTable(
  'oauth_grants',
  {
    id: id(),
    clientId: text('client_id')
      .notNull()
      .references(() => oauthClients.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    projectIds: jsonb('project_ids').$type<string[] | null>(),
    accessHash: text('access_hash').notNull().unique(),
    accessExpiresAt: timestamp('access_expires_at', { withTimezone: true }).notNull(),
    refreshHash: text('refresh_hash').notNull().unique(),
    refreshExpiresAt: timestamp('refresh_expires_at', { withTimezone: true }).notNull(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index('oauth_grants_user_idx').on(t.userId)],
);
