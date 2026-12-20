import { existsSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { z } from 'zod';
import {
  ORCHESTRATOR_OPS,
  orchestratorOpMethod,
  RunStartSchema,
  budgetStopLimit,
  budgetUsage,
  renderSystemPrompt,
  resolveAgentConfig,
  type AgentsFileState,
  type Checkpoint,
  type RunFinished,
  type RunImage,
  type RunStart,
  type RunUsage,
} from './agents';
import { checkPath, decide, pushTargetFor } from './permissions';
import { AGENT_TEST_ENV, echoCommand, isInstallCommand, isNoisy, serializeTurbo, wrapCommand } from './output-filter';
import {
  describeToolResult,
  describeToolUse,
  isEnvFile,
  isCodegraphTool,
  relativePath,
  stepOf,
  clip,
  SUMMARY_MAX,
  RATE_WINDOW_KEYS,
  type RateWindows,
  type RunActivity,
  type RunProgress,
} from './activity';

/** F-11/F-20: CodeGraph MCP as extra stdio tool source next to the board MCP (local agent only). */
export const CODEGRAPH_SERVER = 'codegraph';
/** HIVE-69: the prompts only use codegraph_explore; the other CodeGraph tools are removed from the context */
export const codegraphToolNames = [`mcp__${CODEGRAPH_SERVER}__codegraph_explore`];
export const codegraphDisallowedTools = [
  'search',
  'context',
  'callers',
  'callees',
  'impact',
  'node',
  'status',
  'files',
  'trace',
  'overview',
].map((t) => `mcp__${CODEGRAPH_SERVER}__codegraph_${t}`);

/**
 * HIVE-256: the first message. Plain text, or text plus the reference images (designer only; the caller passes
 * `undefined` for every other role) as one streamed user message.
 */
export function promptInput(text: string, images: RunImage[] | undefined): string {
  if (!images?.length) return text;
  const content = [
    ...images.flatMap((i) => [
      { type: 'text', text: `Screenshot „${i.name}“ (aktueller Stand):` },
      { type: 'image', source: { type: 'base64', media_type: i.mediaType, data: i.data } },
    ]),
    { type: 'text', text },
  ];
  const message = { type: 'user', message: { role: 'user', content }, parent_tool_use_id: null, session_id: '' };
  return { [Symbol.asyncIterator]: async function* () { yield message; } } as unknown as string;
}

/** HIVE-69: tools to remove from the model's context (disallowed, not just not allowed) */
export function disallowedToolsFor(role: string, codegraphOk: boolean): string[] {
  if (role === 'orchestrator') return [];
  const board = ['request_permission', 'attach_file', 'record_decision', 'split_ticket', 'set_points', 'update_ticket']
    .concat(['get_ticket', 'get_comment', 'comment', 'move_status', 'ask_user', 'report_progress', 'search_docs', 'expand_doc'])
    .concat(['ci_status', 'run_workflow', 'wait_for_ci', 'get_screenshot'])
    .filter((t) => !boardToolsFor(role).includes(t))
    .map((t) => `mcp__board__${t}`);
  return [...board, ...(codegraphOk ? codegraphDisallowedTools : [])];
}

/** HIVE-69: one log line from SDK getContextUsage (categories with tokens), e.g. "System-Prompt 3000 · MCP-Werkzeuge 9000" */
/** HIVE-254: internal signal, the merge conflict already returned the ticket; the run ends without an agent */
class MergeReturned extends Error {}

export function contextUsageLine(u: unknown): { summary: string; detail?: string } {
  const r = (u ?? {}) as { totalTokens?: number; categories?: { name?: string; tokens?: number }[]; mcpTools?: { name?: string; serverName?: string; tokens?: number }[]; memoryFiles?: { path?: string; tokens?: number }[] };
  const cats = (r.categories ?? []).filter((c) => (c.tokens ?? 0) > 0).map((c) => `${c.name} ${c.tokens}`);
  const detail = [
    ...(r.mcpTools ?? []).map((t) => `MCP ${t.serverName ?? ''} ${t.name}: ${t.tokens}`),
    ...(r.memoryFiles ?? []).map((m) => `Memory ${m.path}: ${m.tokens}`),
  ].join('\n');
  return { summary: `Kontext (SDK): ${r.totalTokens ?? '?'} Token · ${cats.join(' · ')}`, detail: detail || undefined };
}
export type CodegraphResult =
  | { ok: true; server: { type: 'stdio'; command: string; args: string[]; cwd: string }; indexedAt?: string; note?: string }
  | { ok: false; warning: string };

/** HIVE-53: one log line about CodeGraph at run start. */
export function codegraphStatusLine(r: CodegraphResult): string {
  if (!r.ok) return `CodeGraph nicht verfügbar: ${r.warning}`;
  const at = r.indexedAt ? new Date(r.indexedAt).toLocaleString('de-DE') : null;
  return `CodeGraph bereit${at ? ` (Index vom ${at})` : ''}${r.note ? ` · ${r.note}` : ''}`;
}

/**
 * The Agent SDK run loop. Used by the local agent (all roles) and by the server for orchestrator and
 * consultant runs (F-16), so both run with the same tool set and permission policy (F-11).
 * Node-only: import via `@ab/shared/runner`, not from the browser-facing index.
 */

/** The parts of the Agent SDK the runner uses; injected so tests run without Claude. */
export interface SdkLike {
  query(params: { prompt: string; options: Record<string, unknown> }): AsyncIterable<Record<string, unknown>>;
  tool(
    name: string,
    description: string,
    shape: z.ZodRawShape,
    handler: (
      args: Record<string, unknown>,
    ) => Promise<{
      content: ({ type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string })[];
      isError?: boolean;
    }>,
  ): unknown;
  createSdkMcpServer(options: { name: string; version?: string; tools: unknown[] }): unknown;
}

/** Drops a leading `CI=true ` / `CI=1 ` (the agent env already sets CI) so permissions and rewrites see the command. */
export function withoutCiPrefix(input: Record<string, unknown>): Record<string, unknown> {
  const command = String(input.command);
  const stripped = command.replace(/^\s*CI=(?:true|1)\s+/, '');
  return stripped === command ? input : { ...input, command: stripped };
}

/** PreToolUse hook: route every Bash call through canUseTool, whatever the project's allow rules say. */
export const askBeforeBash = async (): Promise<Record<string, unknown>> => ({
  hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask' },
});

/** What the SDK hands a custom spawner (subset of its SpawnOptions). */
export interface SpawnOptionsLike {
  command: string;
  args: string[];
  cwd?: string;
  env: Record<string, string | undefined>;
  signal: AbortSignal;
}

/**
 * HIVE-78 (Claude Code docs, "Environment variables"): no auto-backgrounding of long commands, and a
 * 10 minute limit per Bash command (default and max).
 */
/** Turns the Artifact tool (Claude Design canvases) on for designer runs; the SDK has it off by default. */
export const DESIGNER_ENV: Record<string, string> = { CLAUDE_CODE_ARTIFACT: '1' };

export const AGENT_CLI_ENV: Record<string, string> = {
  CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: '1',
  // pnpm never waits for a TTY answer (ERR_PNPM_ABORTED_REMOVE_MODULES_DIR_NO_TTY)
  CI: 'true',
  // no claude.ai connectors in agent runs (see strictMcpConfig)
  ENABLE_CLAUDEAI_MCP_SERVERS: 'false',
  BASH_DEFAULT_TIMEOUT_MS: '600000',
  BASH_MAX_TIMEOUT_MS: '600000',
};
/** HIVE-78: silence after the ticket was moved that ends the run as done */
const IDLE_DONE_MS = 3 * 60_000;
/** HIVE-270: no log entry and no agent message for this long ends the run with an error */
export const WATCHDOG_MS = 15 * 60_000;

export interface RunnerDeps {
  /** HIVE-78: override of the idle-after-move limit (tests) */
  idleDoneMs?: number;
  sdk: () => Promise<SdkLike>;
  /** HIVE-54: spawn the Claude process (local app), so its process tree can be tracked per run */
  spawnProcess?: (options: SpawnOptionsLike, runId: string) => unknown;
  /** HIVE-54: kill every process the run left behind */
  cleanupProcesses?: (runId: string) => Promise<void>;
  /** HIVE-82: runs an agent's `pnpm install/add` under the app's install lock (local app only); returns what the agent sees */
  agentInstall?: (
    cwd: string,
    command: string,
    note: (text: string) => void,
    signal: AbortSignal,
  ) => Promise<{ code: number; text: string }>;
  /** machine → server request through the tunnel */
  request: (method: string, params: unknown, timeoutMs?: number) => Promise<unknown>;
  /** `note` reports slow setup steps (e.g. installing dependencies) into the run log */
  ensureWorktree: (
    repoPath: string,
    branch: string,
    base: string,
    note?: (text: string) => void,
    /** HIVE-55: aborted when the run is stopped; setup steps must end their child processes */
    signal?: AbortSignal,
  ) => Promise<string>;
  /** HIVE-254: reviewer: the app merges origin/<base> into the ticket branch (and pushes) before the agent starts */
  mergeBase?: (
    worktree: string,
    branch: string,
    base: string,
    signal?: AbortSignal,
    /** HIVE-270: one run log line per step (fetch, merge, push) */
    note?: (text: string) => void,
  ) => Promise<{ status: 'up-to-date' } | { status: 'merged'; pushed: true } | { status: 'conflict'; files: string[] }>;
  /** HIVE-270: override of the no-progress limit (tests); default 15 min */
  watchdogMs?: number;
  /** consultant: a read-only checkout of the freshly fetched origin/<base>, so it never sees stale code (HIVE-43) */
  baseWorktree?: (
    repoPath: string,
    base: string,
    note?: (text: string) => void,
    signal?: AbortSignal,
  ) => Promise<string>;
  readFile: (path: string) => Promise<Buffer>;
  /** HIVE-23: saves unfinished work of an interrupted developer run (WIP commit + push); must not throw */
  checkpoint?: (
    worktree: string,
    ticketKey: string,
    branch: string,
    baseBranch: string,
    lastStep?: string,
  ) => Promise<Checkpoint>;
  /** HIVE-159: HEAD SHA of the worktree for the loop brake; must not throw, undefined if unknown */
  headSha?: (worktree: string) => Promise<string | undefined>;
  /** after a finished reviewer run: remove worktree and branch if the branch is merged into the base */
  cleanupWorktree?: (repoPath: string, branch: string, base: string) => Promise<unknown>;
  /** HIVE-58: after a finished reviewer run: send changed repo docs to the doc graph; must not throw */
  syncDocs?: (p: { repoPath: string; baseBranch: string; runId: string }) => Promise<unknown>;
  /** HIVE-38: reads `agents.yaml` from the repo root (local app only; server runs have no repo) */
  loadAgentsFile?: (repoPath: string) => Promise<AgentsFileState>;
  /** waits between delivery attempts of the final result */
  sleep?: (ms: number) => Promise<void>;
  onChange?: (running: number) => void;
  /** native Claude Code binary to use (packaged app: app.asar.unpacked) */
  claudePath?: () => string | undefined;
  /** CodeGraph availability check; without it no CodeGraph server is offered (server runs have no repo) */
  codegraph?: (cwd: string, repoPath: string) => Promise<CodegraphResult>;
  /** clock for the progress throttle (tests) */
  now?: () => number;
  /** HIVE-79: log line sink (e.g. usage poll failures) */
  log?: (message: string) => void;
  /** HIVE-155: one line per run event (start, end, error) for the app log; never agent output */
  event?: (message: string, level?: 'INFO' | 'WARN' | 'ERROR') => void;
  /** HIVE-40: path of the output filter script (written by the local app); noisy commands run through it */
  filterScript?: () => string | undefined;
}

export const PROGRESS_INTERVAL_MS = 1500;

/**
 * HIVE-24: turns the SDK message stream into a readable log plus live numbers and sends them to the server
 * as `run.progress`, throttled and in order, without ever blocking the agent. Observation only.
 */
export class ActivityRecorder {
  private buffer: RunActivity[] = [];
  private readonly toolsById = new Map<string, { name: string; hidden: boolean }>();
  /** per API message the latest usage: the SDK repeats a message once per content block, early copies undercount */
  private readonly usageById = new Map<string, RawUsage>();
  private step: string | null = 'startet';
  private codegraphCalls = 0;
  private readonly edits = new Map<string, number>();
  private lastSent = Number.NEGATIVE_INFINITY;
  private queue: Promise<unknown> = Promise.resolve();
  /** HIVE-65: latest rate windows, sent along with every progress message once known */
  windows: RateWindows = {};

  constructor(
    private readonly runId: string,
    private root: string,
    private readonly send: (p: RunProgress) => Promise<unknown>,
    private readonly now: () => number = Date.now,
  ) {}

  /** the work folder is known only after the worktree exists; paths are shown relative to it */
  setRoot(root: string): void {
    this.root = root;
  }

  private push(e: Omit<RunActivity, 'at'>): void {
    this.buffer.push({ at: new Date(this.now()).toISOString(), ...e });
  }

  system(summary: string, detail?: string): void {
    this.push({ kind: 'system', summary: summary.slice(0, SUMMARY_MAX), detail });
    this.step = summary.slice(0, 200);
  }

  denied(name: string, input: Record<string, unknown>, reason: string): void {
    const d = describeToolUse(name, input, this.root);
    this.push({
      kind: 'denied',
      tool: name,
      summary: `abgelehnt: ${d.summary}`.slice(0, SUMMARY_MAX),
      detail: clip(reason),
      ok: false,
    });
  }

  feed(m: Record<string, unknown>): void {
    const message = m.message as { id?: string; content?: unknown; usage?: RawUsage } | undefined;
    const blocks = Array.isArray(message?.content) ? (message!.content as Record<string, unknown>[]) : [];
    if (m.type === 'assistant') {
      const id = message?.id;
      if (id && message?.usage) this.usageById.set(id, message.usage);
      for (const b of blocks) {
        if (b.type === 'text' && typeof b.text === 'string' && b.text.trim()) {
          const text = b.text.trim();
          this.push({
            kind: 'text',
            summary: clip(text.split('\n')[0]!, SUMMARY_MAX),
            detail: text.includes('\n') || text.length > SUMMARY_MAX ? clip(text) : undefined,
          });
          this.step = stepOf('text', '');
        }
        if (b.type === 'tool_use' && typeof b.name === 'string') {
          const input = (b.input ?? {}) as Record<string, unknown>;
          const d = describeToolUse(b.name, input, this.root);
          const file = relativePath(input.file_path ?? input.path, this.root);
          if (isCodegraphTool(b.name)) this.codegraphCalls++;
          if (b.name === 'Edit' || b.name === 'MultiEdit' || b.name === 'Write') this.edits.set(file, (this.edits.get(file) ?? 0) + 1);
          this.toolsById.set(String(b.id), { name: b.name, hidden: b.name === 'Read' && isEnvFile(file) });
          this.push({ kind: d.kind, tool: b.name, summary: d.summary, detail: d.detail });
          this.step = stepOf(d.kind, d.summary);
        }
      }
    }
    if (m.type === 'user') {
      for (const b of blocks) {
        if (b.type !== 'tool_result') continue;
        const info = this.toolsById.get(String(b.tool_use_id));
        const r = describeToolResult(b.content, b.is_error === true, info?.hidden ?? false);
        this.push({ kind: 'result', tool: info?.name, ok: b.is_error !== true, ...r });
      }
    }
  }

  /** HIVE-69: turns, edits and edits per file as one log line */
  editStats(): { summary: string; detail?: string } {
    const total = [...this.edits.values()].reduce((s, n) => s + n, 0);
    const perFile = [...this.edits.entries()].sort((a, b) => b[1] - a[1]).map(([f, n]) => `${f}: ${n}`);
    return {
      summary: `Züge: ${this.usageById.size} · Edits: ${total} in ${this.edits.size} Dateien`,
      detail: perFile.length ? perFile.join('\n') : undefined,
    };
  }

  /** HIVE-25: tokens used so far (latest usage per API message, so repeated copies are not counted twice) */
  totals(): RunUsage {
    const usage = { inputTokens: 0, outputTokens: 0, cacheTokens: 0 };
    for (const u of this.usageById.values()) addUsage(usage, u);
    return usage;
  }

  /** Sends what piled up, at most every PROGRESS_INTERVAL_MS unless forced; ordered, errors ignored. */
  flush(force = false): Promise<unknown> {
    const t = this.now();
    if (!force && t - this.lastSent < PROGRESS_INTERVAL_MS) return this.queue;
    this.lastSent = t;
    const progress: RunProgress = {
      runId: this.runId,
      usage: this.totals(),
      turns: this.usageById.size,
      step: this.step,
      codegraphCalls: this.codegraphCalls,
      entries: this.buffer.splice(0, 500),
      ...(Object.keys(this.windows).length ? { windows: { ...this.windows } } : {}),
    };
    this.queue = this.queue.then(() => this.send(progress)).catch(() => undefined);
    return this.queue;
  }
}

const BOARD_TOOLS = [
  'get_ticket',
  'get_comment',
  'comment',
  'update_ticket',
  'set_points',
  'set_dependency',
  'move_status',
  'attach_file',
  'ask_user',
  'request_permission',
  'report_progress',
  'search_docs',
  'expand_doc',
  'record_decision',
  'ci_status',
  'run_workflow',
  'wait_for_ci',
];
export const boardToolNames = BOARD_TOOLS.map((t) => `mcp__board__${t}`);
/** HIVE-60: each role only gets the board tools it needs; the developer gets all */
const ROLE_BOARD_TOOLS: Record<string, string[]> = {
  consultant: [
    'get_ticket',
    'get_comment',
    'comment',
    'update_ticket',
    'set_points',
    'split_ticket', // HIVE-39: consultant only, not part of BOARD_TOOLS
    'move_status',
    'ask_user',
    'report_progress',
    'search_docs',
    'expand_doc',
  ],
  reviewer: ['get_ticket', 'get_comment', 'comment', 'move_status', 'ask_user', 'request_permission', 'report_progress', 'ci_status', 'run_workflow', 'wait_for_ci'],
  // HIVE-256: only the designer may load reference screenshots
  designer: [...BOARD_TOOLS, 'get_screenshot'],
};
export const boardToolsFor = (role: string): string[] => ROLE_BOARD_TOOLS[role] ?? BOARD_TOOLS;
export const boardToolNamesFor = (role: string): string[] => boardToolsFor(role).map((t) => `mcp__board__${t}`);

/** HIVE-60: rough token estimate (about 4 characters per token) */
const tokensOfChars = (n: number): number => Math.ceil(n / 4);

/** HIVE-68: setup note text that says the run continues without `pnpm install` */
export const DEPS_MISSING_MARKER = 'ohne Install weiter';
export const DEPS_MISSING_HINT =
  'Hinweis: Die Einrichtung konnte die Abhängigkeiten nicht installieren, sie könnten fehlen. Du darfst `pnpm install --frozen-lockfile` selbst ausführen.';

/**
 * HIVE-60: what the base context of a run is made of, as one log line (estimate, chars / 4).
 * The prompt is split at its headings: project doc, ticket, thread of comments.
 */

export function contextBreakdown(p: { systemPrompt: string; prompt: string }, toolChars: number): { summary: string; detail: string } {
  const at = (marker: string): number => {
    const i = p.prompt.indexOf(marker);
    return i < 0 ? p.prompt.length : i;
  };
  const ticketAt = at('\n\n# Ticket ');
  const threadAt = Math.max(ticketAt, at('\n\n# Verlauf'));
  const parts: [string, number][] = [
    ['System-Prompt', p.systemPrompt.length],
    ['Werkzeuge (Board)', toolChars],
    ['Projektdoku', ticketAt],
    ['Ticket', threadAt - ticketAt],
    ['Kommentare', p.prompt.length - threadAt],
  ];
  const tokens = parts.map(([name, n]) => [name, tokensOfChars(n)] as const);
  const total = tokens.reduce((s, [, n]) => s + n, 0);
  return {
    summary: `Grundkontext: ca. ${total} Token`,
    detail: tokens.map(([name, n]) => `${name}: ca. ${n} Token`).join('\n') + '\n(ohne eingebaute Werkzeuge und CodeGraph)',
  };
}
const ORCHESTRATOR_TOOLS = [
  'list_tickets',
  'list_attachments',
  'get_ticket',
  'update_ticket',
  'create_tickets',
  'set_ticket_dependency',
  'start_agent',
  'stop_agent',
  'search_docs',
  'expand_doc',
  'doc_toc',
  'ci_status',
  'run_workflow',
  ...Object.keys(ORCHESTRATOR_OPS), // HIVE-148: same tools as the MCP connector
];
export const orchestratorToolNames = ORCHESTRATOR_TOOLS.map((t) => `mcp__board__${t}`);

const MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  txt: 'text/plain',
  log: 'text/plain',
  pdf: 'application/pdf',
};
export const mimeOf = (file: string): string =>
  MIME[file.split('.').pop()!.toLowerCase()] ?? 'application/octet-stream';

/** rate limit resets come as epoch seconds; accept ms too */
export const toMs = (t: number | undefined): number | undefined =>
  t === undefined ? undefined : t < 1e12 ? t * 1000 : t;

type RateWindowKey = (typeof RATE_WINDOW_KEYS)[number];

/** HIVE-65: remembers the latest utilization of a rate window from a `rate_limit_info`; returns the key if it was one. */
export function noteRateLimit(windows: RateWindows, info: Record<string, unknown>): RateWindowKey | null {
  const type = info.rateLimitType;
  if (typeof type !== 'string' || !(RATE_WINDOW_KEYS as readonly string[]).includes(type)) return null;
  const key = type as RateWindowKey;
  const util = info.utilization;
  const resets = typeof info.resetsAt === 'number' ? toMs(info.resetsAt) : undefined;
  const prev = windows[key];
  if (typeof util !== 'number' && resets === undefined) return key;
  windows[key] = {
    // HIVE-79: unknown stays null, never 0
    utilization: typeof util === 'number' ? Math.round(util) : (prev?.utilization ?? null),
    resetsAt: resets ?? prev?.resetsAt ?? null,
  };
  return key;
}

/** HIVE-65: reads the experimental `query.usage` result ({ rate_limits: { five_hour: { utilization, resets_at } } }). */
export function windowsFromUsage(usage: unknown): RateWindows {
  const out: RateWindows = {};
  const limits = (usage as { rate_limits?: Record<string, { utilization?: unknown; resets_at?: unknown } | null> } | null)?.rate_limits;
  for (const key of RATE_WINDOW_KEYS) {
    const w = limits?.[key];
    if (!w) continue;
    const at = typeof w.resets_at === 'number' ? toMs(w.resets_at) : typeof w.resets_at === 'string' ? Date.parse(w.resets_at) : NaN;
    out[key] = { utilization: typeof w.utilization === 'number' ? Math.round(w.utilization) : null, resetsAt: Number.isFinite(at) ? (at as number) : null };
  }
  return out;
}

/** server error text when a run is not running on the calling machine (HIVE-64) */
export const RUN_NOT_ACTIVE = 'Lauf ist nicht aktiv';
type Stop = 'stopped' | 'waiting' | 'limited' | 'budget';

/**
 * HIVE-25: true once the run used the stop limit of its budget. Without budget never.
 * Checked only at step boundaries (after a tool result, or after a message without tool call).
 */
export function overBudget(budget: number | undefined, usage: RunUsage): boolean {
  return budget !== undefined && budgetUsage(usage) >= budgetStopLimit(budget);
}

/** A step is complete: a tool result came back, or the assistant answered without calling a tool. */
export function atStepBoundary(m: Record<string, unknown>): boolean {
  if (m.type === 'user') return true;
  if (m.type !== 'assistant') return false;
  const content = (m.message as { content?: unknown } | undefined)?.content;
  return !Array.isArray(content) || !content.some((b) => (b as { type?: string }).type === 'tool_use');
}

const STATUS_TEXT: Record<RunFinished['status'], string> = {
  done: 'fertig',
  failed: 'fehlgeschlagen',
  waiting: 'wartet auf Antwort',
  stopped: 'gestoppt',
  limited: '5h-Limit erreicht',
  budget: 'Token-Budget erreicht',
};

/** HIVE-200: one running run as the app's agent list shows it */
export interface ActiveRunInfo {
  runId: string;
  ticketKey: string;
  role: string;
  step: string;
  startedAt: number;
}

/** HIVE-55: a setup step that ignores the signal must not keep a stopped run alive. */
export function untilAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    work.catch(() => undefined);
    return Promise.reject(new Error('Lauf abgebrochen'));
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new Error('Lauf abgebrochen'));
    signal.addEventListener('abort', onAbort, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
}

/** F-11: one fresh Agent SDK session per run. Results always go back to the server, also after errors. */
export class RunManager {
  private readonly active = new Map<
    string,
    { abort: AbortController; reason: Stop | null; dropped?: boolean; label: string; info?: ActiveRunInfo }
  >();

  /** HIVE-200: what the app lists as running (ticket, role, latest step, start time) */
  list(): ActiveRunInfo[] {
    return [...this.active.values()].flatMap((e) => (e.info ? [{ ...e.info }] : []));
  }

  /** HIVE-64: ticket keys (orchestrator: role) of the active runs, for the "busy" answer */
  get activeTickets(): string[] {
    return [...this.active.values()].map((e) => e.label);
  }

  constructor(private readonly deps: RunnerDeps) {}

  get running(): number {
    return this.active.size;
  }

  /** HIVE-64: ids of the runs this app considers active (sent to the server for the reconcile) */
  get activeIds(): string[] {
    return [...this.active.keys()];
  }

  /**
   * HIVE-64: the server says these runs are not running on this machine (any more). End them here:
   * abort, clean up the process tree, drop them from `active`, never deliver a result nobody waits for.
   */
  drop(runIds: string[]): string[] {
    const dropped: string[] = [];
    for (const runId of runIds) {
      const entry = this.active.get(runId);
      if (!entry) continue;
      entry.dropped = true;
      entry.reason ??= 'stopped';
      entry.abort.abort();
      this.active.delete(runId);
      void this.deps.cleanupProcesses?.(runId).catch(() => undefined);
      dropped.push(runId);
    }
    if (dropped.length) this.deps.onChange?.(this.active.size);
    return dropped;
  }

  /** HIVE-64: asks the server which of our runs it no longer knows as running here, and ends those. */
  async reconcile(): Promise<string[]> {
    const runIds = this.activeIds;
    if (runIds.length === 0) return [];
    const r = (await this.deps.request('runs.sync', { runIds })) as { stale?: unknown };
    const stale = Array.isArray(r?.stale) ? r.stale.filter((x): x is string => typeof x === 'string') : [];
    return this.drop(stale);
  }

  /** `run.start` handler: accepts at once, works in the background. */
  start(params: unknown): { accepted: true } {
    const p = RunStartSchema.parse(params);
    if (this.active.has(p.runId)) throw new Error('Lauf läuft bereits');
    const entry = {
      abort: new AbortController(),
      reason: null as Stop | null,
      label: p.ticketKey || p.role,
      info: { runId: p.runId, ticketKey: p.ticketKey || '', role: p.role, step: 'startet', startedAt: (this.deps.now ?? Date.now)() },
    };
    this.active.set(p.runId, entry);
    this.deps.onChange?.(this.active.size);
    const t0 = (this.deps.now ?? Date.now)();
    this.deps.event?.(`Lauf gestartet: ${p.ticketKey || '-'} · ${p.role} · ${p.runId}`);
    void this.execute(p, entry, (status, error) => {
      const secs = Math.round(((this.deps.now ?? Date.now)() - t0) / 1000);
      const what = status === 'stopped' ? 'gestoppt' : status === 'failed' ? 'Fehler' : status === 'done' ? 'beendet' : `abgebrochen (${status})`;
      this.deps.event?.(
        `Lauf ${what}: ${p.ticketKey || '-'} · ${p.role} · ${secs}s · Ergebnis ${status}${error ? ` · ${error.split('\n')[0]}` : ''}`,
        status === 'failed' ? 'ERROR' : 'INFO',
      );
    })
      .catch((e: unknown) => {
        this.deps.event?.(`Lauf abgestürzt: ${p.ticketKey || '-'} · ${p.role}: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`, 'ERROR');
        console.warn(`[runner ${p.runId}]`, e);
      })
      .finally(() => {
        // HIVE-64: a dropped run was removed already; a re-queued run with the same id must stay
        if (this.active.get(p.runId) !== entry) return;
        this.active.delete(p.runId);
        this.deps.onChange?.(this.active.size);
      });
    return { accepted: true };
  }

  /**
   * HIVE-65: idle check of the rate windows via the experimental SDK usage call and report to the server.
   * Never throws: the API may change or be missing. Returns the windows that were sent.
   */
  private lastUsagePoll = -Infinity;

  /** `force`: ignore the 5-minute gate (e.g. right after (re)connecting, when the server has no windows). */
  async pollUsage(force = false): Promise<RateWindows | null> {
    const now = (this.deps.now ?? Date.now)();
    // HIVE-79: also while agents run, but at most every 5 minutes
    if (!force && this.active.size > 0 && now - this.lastUsagePoll < 5 * 60_000) return null;
    this.lastUsagePoll = now;
    try {
      const { windows, note } = await this.fetchUsage();
      if (!Object.keys(windows).length) {
        this.deps.log?.('Usage-Abfrage: keine Fenster in der Antwort');
        // always tell the server why, so the reason is visible without the app log
        await this.deps.request('usage.report', { windows: {}, note: note ?? 'Nutzung nicht abrufbar: Antwort ohne Fenster' });
        return null;
      }
      await this.deps.request('usage.report', { windows });
      return windows;
    } catch (e) {
      const msg = clip(e instanceof Error ? e.message : String(e), 200);
      this.deps.log?.(`Usage-Abfrage fehlgeschlagen: ${msg}`);
      try {
        await this.deps.request('usage.report', { windows: {}, note: `Nutzung nicht abrufbar: ${msg}` });
      } catch {
        // the server is unreachable too; the log line above is all we can do
      }
      return null;
    }
  }

  private async fetchUsage(): Promise<{ windows: RateWindows; note: string | null }> {
    const sdk = await this.deps.sdk();
    // keeps the input open, no turn is ever started
    const idle = { [Symbol.asyncIterator]: () => ({ next: () => new Promise<IteratorResult<never>>(() => undefined) }) };
    // same executable as the runs: inside the packaged app the SDK's default claude.exe sits in app.asar and cannot start
    const options = this.deps.claudePath?.() ? { pathToClaudeCodeExecutable: this.deps.claudePath() } : {};
    const q = sdk.query({ prompt: idle as unknown as string, options }) as unknown as {
      usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET?: (o: { skipBehaviors: boolean }) => Promise<unknown>;
      close?: () => void;
    };
    try {
      const fn = q.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET;
      if (typeof fn !== 'function') throw new Error('SDK bietet keine usage-Abfrage');
      const usage = await fn.call(q, { skipBehaviors: true });
      const u = (usage ?? {}) as { rate_limits_available?: unknown; subscription_type?: unknown };
      const windows = windowsFromUsage(usage);
      // HIVE-87: this query runs without the central token (no token env) = the local Claude login; never log a token
      this.deps.log?.(`Usage-Abfrage: Login=lokal, rate_limits_available=${String(u.rate_limits_available)}, subscription_type=${String(u.subscription_type ?? 'unbekannt')}`);
      const note =
        u.rate_limits_available === false && !Object.keys(windows).length
          ? 'Nutzung nicht abrufbar: Token ohne Profilrecht, `claude login` auf einem Rechner ausführen'
          : Object.keys(windows).length
            ? null
            : `Nutzung nicht abrufbar: keine Fenster (rate_limits_available=${String(u.rate_limits_available)}, Abo=${String(u.subscription_type ?? 'unbekannt')})`;
      return { windows, note };
    } finally {
      q.close?.();
    }
  }

  /** `run.stop` handler */
  stop(params: unknown): { stopped: boolean } {
    const { runId } = z.object({ runId: z.string() }).parse(params);
    const entry = this.active.get(runId);
    if (!entry) return { stopped: false };
    entry.reason = 'stopped';
    entry.abort.abort();
    return { stopped: true };
  }

  /**
   * HIVE-38: reads agents.yaml fresh, reports it to the server and merges default < file < project.
   * An invalid file throws (the run does not start); the message names file, line and field.
   */
  private async withAgentsFile(p: RunStart): Promise<RunStart> {
    if (!this.deps.loadAgentsFile || !p.projectConfig) return p;
    const file = await this.deps.loadAgentsFile(p.repoPath);
    await this.deps.request('agents.file', { runId: p.runId, ...file }, 10_000).catch(() => undefined);
    if (file.status === 'invalid') throw new Error(file.error ?? 'agents.yaml ist ungültig');
    const merged = resolveAgentConfig(file.config, p.projectConfig);
    const base = merged[p.role];
    // HIVE-90: one-time approvals of the ticket are not part of the merge inputs, add them back
    const once = (p.onceCommands ?? []).filter((c) => !base.commands.includes(c));
    const config = once.length ? { ...base, commands: [...base.commands, ...once] } : base;
    return {
      ...p,
      config,
      baseBranch: merged.baseBranch,
      systemPrompt: p.systemPromptTemplate
        ? renderSystemPrompt(p.systemPromptTemplate, merged.baseBranch, config.prompt)
        : p.systemPrompt,
    };
  }

  private async execute(
    start: RunStart,
    entry: { abort: AbortController; reason: Stop | null; dropped?: boolean; label: string; info?: ActiveRunInfo },
    ended?: (status: RunFinished['status'], error?: string) => void,
  ): Promise<void> {
    let p = start;
    const usage: RunUsage = { inputTokens: 0, outputTokens: 0, cacheTokens: 0 };
    let status: RunFinished['status'] = 'done';
    let error: string | undefined;
    let resetsAt: number | undefined;
    let limitedWindow: RateWindowKey | undefined;
    let resultSeen = false;
    let reply: string | undefined;
    let worktree: string | undefined;
    let lastStep: string | undefined;
    let budgetNote: string | undefined;
    let rec: ActivityRecorder | undefined;
    let moved = false;
    let returnedToDev = false;
    let idleDone = false;
    let idleTimer: ReturnType<typeof setTimeout> | undefined;
    // HIVE-270: watchdog: no log entry and no agent message for 15 min → the run ends with an error naming the last step
    const clock = this.deps.now ?? Date.now;
    const watchdogMs = this.deps.watchdogMs ?? WATCHDOG_MS;
    let lastProgress = clock();
    let lastLabel = 'Lauf gestartet';
    let stalled: string | undefined;
    const touch = (label?: string) => {
      lastProgress = clock();
      if (label) lastLabel = label;
    };
    const watchdog = setInterval(() => {
      if (stalled || clock() - lastProgress < watchdogMs) return;
      stalled = `Kein Fortschritt seit ${Math.round(watchdogMs / 60_000)} Min, letzter Schritt: ${lastLabel}`;
      entry.abort.abort();
    }, Math.max(10, Math.min(30_000, watchdogMs / 4)));
    try {
      // the log starts right away, before the (possibly slow) worktree setup
      rec = new ActivityRecorder(
        p.runId,
        p.repoPath,
        (progress) => {
          if (entry.info && progress.step) entry.info.step = progress.step;
          return this.deps.request('run.progress', progress, 10_000);
        },
        this.deps.now,
      );
      const log = rec;
      const writeSystem = log.system.bind(log);
      log.system = (...a: Parameters<typeof writeSystem>) => {
        touch(String(a[0]).split('\n')[0]);
        return writeSystem(...a);
      };
      p = await this.withAgentsFile(p);
      log.system(`Lauf gestartet · ${p.config.model}${p.role === 'developer' || p.role === 'designer' ? ` · ${p.branch}` : ''}`);
      void log.flush(true);
      const sdk = await this.deps.sdk();
      let cwd = p.repoPath;
      let depsMissing = false;
      if (p.role === 'developer' || p.role === 'reviewer' || p.role === 'designer') {
        log.system('richtet den Arbeitsordner ein');
        void log.flush(true);
        cwd = await untilAborted(
          this.deps.ensureWorktree(
            p.repoPath,
            p.branch,
            p.baseBranch,
            (text) => {
              if (text.includes(DEPS_MISSING_MARKER)) depsMissing = true;
              log.system(text);
              void log.flush(true);
            },
            entry.abort.signal,
          ),
          entry.abort.signal,
        );
        log.setRoot(cwd);
        if (p.role === 'developer' || p.role === 'designer') worktree = cwd;
        if (p.role === 'reviewer' && this.deps.mergeBase) {
          log.system(`mischt origin/${p.baseBranch} in den Ticket-Branch`);
          void log.flush(true);
          const merge = await untilAborted(
            this.deps.mergeBase(cwd, p.branch, p.baseBranch, entry.abort.signal, (text) => {
              log.system(text);
              void log.flush(true);
            }),
            entry.abort.signal,
          );
          if (merge.status === 'conflict') {
            const list = merge.files.map((f) => `- ${f}`).join('\n');
            await this.deps.request('board.comment', {
              runId: p.runId,
              body: `Merge von origin/${p.baseBranch} hat Konflikte in Code-Dateien. Der Merge wurde abgebrochen, der Reviewer-Lauf nicht gestartet. Bitte lösen:\n${list}`,
              summary: `Merge-Konflikt mit ${p.baseBranch}: ${merge.files.length} Datei(en), zurück an Entwickler`,
            });
            await this.deps.request('board.move_status', { runId: p.runId, column: 'Bereit' });
            returnedToDev = true;
            throw new MergeReturned();
          }
          if (merge.status === 'merged') {
            log.system(`origin/${p.baseBranch} eingemischt und gepusht`);
            await this.deps.request('ci.run_workflow', { runId: p.runId, name: 'Update screenshots', branch: p.branch });
          }
        }
      } else if (p.role === 'consultant' && this.deps.baseWorktree) {
        log.system('holt den aktuellen Stand');
        void log.flush(true);
        cwd = await untilAborted(
          this.deps.baseWorktree(
            p.repoPath,
            p.baseBranch,
            (text) => {
              log.system(text);
              void log.flush(true);
            },
            entry.abort.signal,
          ),
          entry.abort.signal,
        );
        log.setRoot(cwd);
      }
      const orchestrator = p.role === 'orchestrator';
      const toolSize = { chars: 0 };
      const tools = orchestrator ? this.orchestratorTools(sdk, p) : this.tools(sdk, p, cwd, entry, toolSize);
      const server = sdk.createSdkMcpServer({ name: 'board', version: '1.0.0', tools });
      let codegraph: CodegraphResult = { ok: false, warning: '' };
      if (!orchestrator && this.deps.codegraph) {
        log.system('CodeGraph: prüft und bereitet den Index vor');
        void log.flush(true);
        codegraph = await untilAborted(
          this.deps
            .codegraph(cwd, p.repoPath)
            .catch((): CodegraphResult => ({ ok: false, warning: 'CodeGraph konnte nicht gestartet werden' })),
          entry.abort.signal,
        );
        if (!codegraph.ok) await this.warn(p, codegraph.warning);
        log.system(codegraphStatusLine(codegraph));
      }
      const base = contextBreakdown(p, toolSize.chars);
      log.system(base.summary, base.detail);
      log.system('Agent startet');
      void log.flush(true);
      const recorder = log;
      const ctx = {
        root: cwd,
        role: p.role,
        tools: p.config.tools,
        commands: p.config.commands,
        pushTarget: pushTargetFor(p.role, p.branch, p.baseBranch),
        baseBranch: p.baseBranch,
        viewImages: p.viewImages,
        createdFiles: new Set<string>(), // HIVE-161: files this run created (rm allowed for exactly these)
        fileExists: (f: string) => existsSync(f),
      };
      const checkTool = async (name: string, input: Record<string, unknown>): Promise<Record<string, unknown> & { behavior: string }> => {
        const verdict = decide(ctx, name, input);
        if (verdict.behavior === 'deny') recorder.denied(name, input, verdict.message);
        // HIVE-40: tests, lint, build and install answer with summary + failures only
        if (name !== 'Bash' || verdict.behavior !== 'allow' || typeof input.command !== 'string') return verdict;
        // A background command wakes the agent after its turn ended; by then the SDK has closed the
        // input stream and every later tool call fails with "Stream closed" (HIVE-29/57, 12.12.).
        if (input.run_in_background) {
          const message = 'Hintergrund-Befehle sind nicht erlaubt. Führe den Befehl normal aus und warte auf das Ergebnis.';
          recorder.denied(name, input, message);
          return { behavior: 'deny', message };
        }
        // HIVE-82: agent installs run in the app, under the install lock (never several at once)
        if (this.deps.agentInstall && isInstallCommand(input.command)) {
          const r = await this.deps
            .agentInstall(cwd, input.command, (t) => recorder.system(t), entry.abort.signal)
            .catch((e: unknown) => ({ code: 1, text: `Install fehlgeschlagen: ${e instanceof Error ? e.message : String(e)}` }));
          return { behavior: 'allow', updatedInput: { ...input, command: echoCommand(r.text, r.code) } };
        }
        // HIVE-54: turbo one package at a time
        const command = serializeTurbo(input.command);
        // HIVE-40: tests, lint, build and install answer with summary + failures only
        const script = this.deps.filterScript?.();
        if (script && isNoisy(command)) {
          // HIVE-160: pnpm verify runs serially for minutes; give the Bash call the maximum time limit
          const timeout = /^pnpm\s+(?:run\s+)?verify(?:\s|$)/.test(command.trim()) ? { timeout: 600_000 } : {};
          return { behavior: 'allow', updatedInput: { ...input, ...timeout, command: wrapCommand(command, script) } };
        }
        return command === input.command ? verdict : { behavior: 'allow', updatedInput: { ...input, command } };
      };
      const messages = sdk.query({
        prompt: promptInput(depsMissing ? `${p.prompt}\n\n${DEPS_MISSING_HINT}` : p.prompt, p.role === 'designer' ? p.images : undefined),
        options: {
          cwd,
          model: p.config.model,
          systemPrompt: p.systemPrompt,
          // the designer drafts on a Claude Design canvas (Artifact tool, off by default in the SDK; needs the claude.ai login)
          tools: p.role === 'designer' ? [...new Set([...p.config.tools, 'Artifact'])] : p.config.tools,
          ...(p.role === 'designer' ? { settings: { enableArtifact: true } } : {}),
          allowedTools: orchestrator
            ? orchestratorToolNames
            : [...boardToolNamesFor(p.role), ...(codegraph.ok ? codegraphToolNames : [])],
          disallowedTools: disallowedToolsFor(p.role, codegraph.ok),
          mcpServers: { board: server, ...(codegraph.ok ? { [CODEGRAPH_SERVER]: codegraph.server } : {}) },
          // only our servers: the claude.ai connectors of the login (GitHub, Docs, …) cost ~22k tokens per turn
          strictMcpConfig: true,
          canUseTool: async (name: string, raw: Record<string, unknown>) => {
            // pnpm asks for a TTY without CI=true; the env sets it, so a leading "CI=true " is dropped
            const input = name === 'Bash' && typeof raw.command === 'string' ? withoutCiPrefix(raw) : raw;
            const r = await checkTool(name, input);
            return input !== raw && r.behavior === 'allow' && !('updatedInput' in r) ? { ...r, updatedInput: input } : r;
          },
          permissionMode: 'default',
          maxTurns: p.config.maxTurns,
          abortController: entry.abort,
          settingSources: ['project'],
          // Project settings may allow commands (e.g. "Bash(pnpm *)"); an allow rule skips canUseTool, and with it
          // decide(), the output filter, serializeTurbo and the install lock. "ask" sends every Bash call there.
          hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [askBeforeBash] }] },
          // HIVE-54: few test workers per command
          env: { ...process.env, ...AGENT_TEST_ENV, ...AGENT_CLI_ENV, ...(p.role === 'designer' ? DESIGNER_ENV : {}) },
          ...(this.deps.claudePath?.() ? { pathToClaudeCodeExecutable: this.deps.claudePath() } : {}),
          // HIVE-54: the local app spawns Claude itself so it can clean up the whole process tree afterwards
          ...(this.deps.spawnProcess ? { spawnClaudeCodeProcess: (o: SpawnOptionsLike) => this.deps.spawnProcess!(o, p.runId) } : {}),
        },
      });
      // HIVE-69: measure the real context once (not awaited: must never block or fail the run)
      const usageProbe = (messages as { getContextUsage?: (o: { detail: string }) => Promise<unknown> }).getContextUsage;
      let probed = false;
      for await (const m of messages) {
        // HIVE-78: any message shows life; the idle timer only runs once the ticket was moved
        if (idleTimer) clearTimeout(idleTimer);
        idleTimer = undefined;
        touch(lastStep ? `Zug nach ${lastStep}` : 'Agent-Zug');
        if (m.type === 'assistant' && movedTicket(m.message)) moved = true;
        if (moved && m.type !== 'result') {
          idleTimer = setTimeout(() => {
            idleDone = true;
            recorder.system('Lauf war nach dem Verschieben des Tickets still und wird beendet');
            entry.abort.abort();
          }, this.deps.idleDoneMs ?? IDLE_DONE_MS);
        }
        if (!probed && usageProbe) {
          probed = true;
          void Promise.resolve()
            .then(() => usageProbe.call(messages, { detail: 'full' }))
            .then((u) => {
              const l = contextUsageLine(u);
              recorder.system(l.summary, l.detail);
            })
            .catch(() => undefined);
        }
        recorder.feed(m);
        void recorder.flush();
        if (m.type === 'assistant' && !resultSeen) addUsage(usage, (m.message as { usage?: RawUsage })?.usage);
        if (m.type === 'assistant') lastStep = lastToolOf(m.message) ?? lastStep;
        if (!entry.reason && !resultSeen && atStepBoundary(m)) {
          const used = recorder.totals();
          if (overBudget(p.budget, used)) {
            entry.reason = 'budget';
            budgetNote = `Token-Budget: ${budgetUsage(used)} Token verbraucht, Budget ${p.budget}, Stopp ab ${budgetStopLimit(p.budget!)}`;
            recorder.system('Token-Budget erreicht, Lauf wird gestoppt');
            entry.abort.abort();
            break; // no further messages: the next step must not start
          }
        }
        if (m.type === 'rate_limit_event') {
          const info = m.rate_limit_info as { status: string; resetsAt?: number };
          const key = noteRateLimit(recorder.windows, info as Record<string, unknown>);
          if (info.status === 'rejected') {
            entry.reason = 'limited';
            limitedWindow = key ?? undefined;
            resetsAt = toMs(info.resetsAt);
            entry.abort.abort();
          }
        }
        if (m.type === 'result') {
          resultSeen = true;
          if (typeof m.result === 'string') reply = m.result;
          setUsage(usage, m.usage as RawUsage);
          if (m.subtype !== 'success' || m.is_error) {
            status = 'failed';
            error = errorOf(m);
          }
        }
      }
      if (p.role === 'developer' || p.role === 'designer') {
        const s = recorder.editStats();
        recorder.system(s.summary, s.detail);
      }
    } catch (e) {
      if (!entry.reason && !idleDone && !(e instanceof MergeReturned)) {
        status = 'failed';
        error = e instanceof Error ? e.message : String(e);
      }
    }
    if (idleTimer) clearTimeout(idleTimer);
    clearInterval(watchdog);
    if (stalled && !entry.reason) {
      status = 'failed';
      error = stalled;
    }
    if (entry.reason) status = entry.reason;
    if (status === 'budget') error = budgetNote;
    // HIVE-23: once per run, before delivery (deliver retries only resend the finished result)
    let checkpoint: Checkpoint | undefined;
    if (worktree && status !== 'done' && this.deps.checkpoint)
      checkpoint = await this.deps
        .checkpoint(worktree, p.ticketKey, p.branch, p.baseBranch, lastStep)
        .catch(
          (e): Checkpoint => ({
            files: [],
            pushed: false,
            error: `Sicherung fehlgeschlagen: ${e instanceof Error ? e.message : String(e)}`.slice(0, 500),
          }),
        );
    const headSha = worktree && this.deps.headSha ? await this.deps.headSha(worktree).catch(() => undefined) : undefined;
    // HIVE-54: whatever the agent left running (test workers, shells) goes with the run
    await this.deps.cleanupProcesses?.(p.runId).catch(() => undefined);
    if (p.role === 'reviewer' && status === 'done' && !returnedToDev) {
      // HIVE-58: repo docs of the merged state go to the graph while the run is still open on the server
      await this.deps
        .syncDocs?.({ repoPath: p.repoPath, baseBranch: p.baseBranch, runId: p.runId })
        .catch((e: unknown) => console.warn(`[runner ${p.runId}] Repo-Doku nicht übertragen:`, e));
      await this.deps.cleanupWorktree?.(p.repoPath, p.branch, p.baseBranch).catch(() => undefined);
    }
    if (rec) {
      rec.system(`Lauf beendet: ${STATUS_TEXT[status]}${error ? ` · ${error.split('\n')[0]}` : ''}`);
      await rec.flush(true);
    }
    ended?.(status, error);
    if (entry.dropped) return;
    await this.deliver(
      {
        checkpoint,
        headSha,
        runId: p.runId,
        status,
        usage,
        error: error?.slice(0, 2000),
        resetsAt,
        limitedWindow,
        windows: rec && Object.keys(rec.windows).length ? { ...rec.windows } : undefined,
        budget: status === 'budget' ? p.budget : undefined,
        reply: p.role === 'orchestrator' && status === 'done' ? reply?.slice(0, 40_000) : undefined,
      },
      entry,
    );
  }

  /** CodeGraph hint: log + ticket comment, best effort, never fails the run. */
  private async warn(p: RunStart, body: string): Promise<void> {
    console.warn(`[runner ${p.runId}] ${body}`);
    await this.deps.request('board.comment', { runId: p.runId, body }).catch(() => undefined);
  }

  /** The result must reach the server; retry while the tunnel is down (up to ~30 min). */
  private async deliver(result: RunFinished, entry: { dropped?: boolean }): Promise<void> {
    const sleep = this.deps.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
    for (let attempt = 0; attempt < 360; attempt++) {
      try {
        await this.deps.request('run.finished', result);
        return;
      } catch (e) {
        // HIVE-64: the server already closed this run (stopped, re-queued): retrying can never succeed
        if (e instanceof Error && e.message.includes(RUN_NOT_ACTIVE)) return;
        if (entry.dropped) return;
        await sleep(5000);
      }
    }
  }

  /** F-15: board-wide tools for the chat; no file access at all. */
  private orchestratorTools(sdk: SdkLike, p: RunStart) {
    const call = this.caller(p);
    const s = z.string();
    const ticket = z.object({
      title: s,
      description: s.optional(),
      column: s.optional().describe('Spalte, z. B. Neu, Bereit, Fertig'),
      points: z.number().optional(),
      type: z.enum(['story', 'bug']).optional().describe('story (default) or bug'),
    });
    return [
      sdk.tool('list_tickets', 'List tickets, optionally of one column.', { column: s.optional() }, (a) =>
        call('board.list_tickets', a),
      ),
      sdk.tool(
        'list_attachments',
        'List attachment metadata (id, file name, type, ref) of a ticket. Never returns bytes.',
        { ticket: s },
        (a) => call('board.list_attachments', a),
      ),
      sdk.tool(
        'get_ticket',
        'Read a ticket of this project: title, column, acceptance criteria (checklist), last comment, attachment references (no content). full=true adds the full comment history.',
        { ticket: s.describe('Ticket key, e.g. HIVE-32'), full: z.boolean().optional() },
        (a) => call('board.read_ticket', a),
      ),
      sdk.tool(
        'update_ticket',
        'Change a ticket of this project. At least one field besides ticket is required: title, description, priority (1 urgent … 4 low), storyPoints (1,2,3,5,8,13 or null), assignedRole (consultant, developer, reviewer or null).',
        {
          ticket: s.describe('Ticket key, e.g. HIVE-32'),
          title: s.optional(),
          description: s.optional(),
          priority: z.number().optional(),
          storyPoints: z.number().nullable().optional(),
          assignedRole: s.nullable().optional(),
        },
        (a) => call('board.edit_ticket', a),
      ),
      sdk.tool('create_tickets', 'Create one or more tickets.', { tickets: z.array(ticket) }, (a) =>
        call('board.create_tickets', a),
      ),
      sdk.tool(
        'set_ticket_dependency',
        'Make `ticket` wait for `blockedBy` (same project, no cycles); remove=true lifts it. The queue starts it once the blocker is done and merged.',
        { ticket: s, blockedBy: s, remove: z.boolean().optional() },
        (a) => call('board.set_ticket_dependency', a),
      ),
      sdk.tool(
        'start_agent',
        'Start an agent on a ticket.',
        { ticket: s, role: z.enum(['consultant', 'developer']) },
        (a) => call('board.start_agent', a),
      ),
      sdk.tool('stop_agent', 'Stop the agent working on a ticket.', { ticket: s }, (a) => call('board.stop_agent', a)),
      sdk.tool(
        'search_docs',
        'Search project docs, decisions and features (read-only, up to 8 entry points with id and summary); use expand_doc for details.',
        { query: s, limit: z.number().optional() },
        (a) => call('docs.search', a),
      ),
      sdk.tool(
        'expand_doc',
        'Load one entry from search_docs: its text (max 1500 chars per call; if truncated=true call again with offset=nextOffset), direct neighbours and children (subsections).',
        { id: s, offset: z.number().int().min(0).optional() },
        (a) => call('docs.expand', a),
      ),
      sdk.tool(
        'doc_toc',
        'Table of contents of the project docs as topic tree (topic, subtopic, entry) with entry counts; depth 1-4 (default 2).',
        { depth: z.number().int().min(1).max(4).optional() },
        (a) => call('docs.toc', a),
      ),
      sdk.tool(
        'ci_status',
        'CI runs of a branch (any branch of the project): name, status, result, time and the failed step.',
        { branch: s },
        (a) => call('ci.status', a),
      ),
      sdk.tool(
        'run_workflow',
        'Start a GitHub workflow on a branch by name (workflow_dispatch). Name "Läufe wiederholen" re-runs the failed jobs of the newest failed run. Start "Release" only when the user explicitly asked for it (then explicit=true).',
        { name: s, branch: s, explicit: z.boolean().optional() },
        (a) => call('ci.run_workflow', a),
      ),
      ...Object.entries(ORCHESTRATOR_OPS).map(([name, [description, shape]]) =>
        sdk.tool(name, description, shape, (a) => call(orchestratorOpMethod(name), a)),
      ),
    ];
  }

  private caller(p: RunStart) {
    return async (method: string, args: Record<string, unknown> = {}) => {
      try {
        const result = await this.deps.request(method, { runId: p.runId, ...args });
        return {
          content: [{ type: 'text' as const, text: typeof result === 'string' ? result : JSON.stringify(result) }],
        };
      } catch (e) {
        return {
          content: [{ type: 'text' as const, text: `Fehler: ${e instanceof Error ? e.message : String(e)}` }],
          isError: true,
        };
      }
    };
  }

  private tools(
    realSdk: SdkLike,
    p: RunStart,
    cwd: string,
    entry: { abort: AbortController; reason: Stop | null },
    size: { chars: number } = { chars: 0 },
  ) {
    const call = this.caller(p);
    const s = z.string();
    // HIVE-60: register only the tools the role needs (every description costs tokens in every turn)
    const allow = new Set(boardToolsFor(p.role));
    const sdk = {
      tool: (...args: Parameters<SdkLike['tool']>): unknown => {
        if (!allow.has(args[0])) return null;
        size.chars += String(args[0]).length + String(args[1]).length;
        return realSdk.tool(...args);
      },
    };
    return [
      sdk.tool('get_ticket', 'Read the ticket. Older agent comments come as one-line summaries with id.', {}, () =>
        call('board.get_ticket'),
      ),
      sdk.tool('get_comment', 'Load one older agent comment in full by id.', { id: s }, (a) =>
        call('board.get_comment', a),
      ),
      sdk.tool(
        'comment',
        'Add a short German comment. summary: one line (max 160 chars) that stands in for it in later contexts.',
        { body: s, summary: s.max(200).optional() },
        (a) => call('board.comment', a),
      ),
      sdk.tool(
        'update_ticket',
        'Replace title and/or description (Markdown); type: "story" or "bug".',
        { title: s.optional(), description: s.optional(), type: z.enum(['story', 'bug']).optional() },
        (a) => call('board.update_ticket', a),
      ),
      sdk.tool('set_points', 'Story points: 1, 2, 3, 5, 8 or 13.', { points: z.number() }, (a) =>
        call('board.set_points', a),
      ),
      sdk.tool(
        'set_dependency',
        'This ticket waits for `blockedBy` (ticket key, same project, no cycles); remove=true lifts it. It starts only after the blocker is done and merged.',
        { blockedBy: s, remove: z.boolean().optional() },
        (a) => call('board.set_dependency', a),
      ),
      sdk.tool(
        'split_ticket',
        'Split this ticket (13+ points) into 2-10 sub-tickets; dependsOn = 0-based indexes of sub-tickets in this list.',
        {
          tickets: z.array(
            z.object({
              title: s,
              description: z.string().optional(),
              points: z.number(),
              dependsOn: z.array(z.number()).optional(),
            }),
          ),
        },
        (a) => call('board.split_ticket', a),
      ),
      sdk.tool('move_status', 'Move the ticket to a board column by name.', { column: s }, (a) =>
        call('board.move_status', a),
      ),
      sdk.tool(
        'attach_file',
        'Attach a file from the working folder (screenshot, log) to the ticket. Never read images yourself.',
        { path: s },
        async (a) => {
          const path = String(a.path);
          const full = isAbsolute(path) ? path : join(cwd, path);
          // checkPath directly: the image lock of decide() must not apply to attach_file
          if (checkPath({ root: cwd, role: p.role, tools: [], commands: [] }, full, false).behavior === 'deny')
            return {
              content: [{ type: 'text' as const, text: 'Fehler: Datei liegt außerhalb des Projekts' }],
              isError: true,
            };
          const data = await this.deps.readFile(full);
          const fileName = full.split(/[\\/]/).pop()!;
          return call('board.attach_file', {
            fileName,
            mimeType: mimeOf(fileName),
            dataBase64: data.toString('base64'),
          });
        },
      ),
      sdk.tool(
        'get_screenshot',
        'Designer only: load the current reference screenshot of a page from the base branch (name = file name without .png, e.g. board-handy). At most 4 calls per run; costs many tokens.',
        { name: s },
        async (a) => {
          try {
            const img = (await this.deps.request('board.get_screenshot', { runId: p.runId, name: String(a.name) })) as RunImage;
            return { content: [{ type: 'image' as const, data: img.data, mimeType: img.mediaType }] };
          } catch (e) {
            return {
              content: [{ type: 'text' as const, text: `Fehler: ${e instanceof Error ? e.message : String(e)}` }],
              isError: true,
            };
          }
        },
      ),
      sdk.tool(
        'report_progress',
        'Report progress: percent 0-100, doing, next (one sentence each).',
        { percent: z.number(), doing: s, next: s },
        (a) => call('board.report_progress', a),
      ),
      sdk.tool(
        'search_docs',
        'Search project docs and decisions. Returns up to 8 hits with id and summary.',
        { query: s, limit: z.number().optional() },
        (a) => call('docs.search', a),
      ),
      sdk.tool(
        'expand_doc',
        'Load one search_docs entry: text (max 1500 chars per call; if truncated=true call again with offset=nextOffset), neighbours and children (subsections).',
        { id: s, offset: z.number().int().min(0).optional() },
        (a) => call('docs.expand', a),
      ),
      sdk.tool(
        'ci_status',
        'CI runs of the branch of your own ticket (HIVE-*): name, status, result, time and, on failure, the failed step.',
        { branch: s },
        (a) => call('ci.status', a),
      ),
      sdk.tool(
        'run_workflow',
        'Start the GitHub workflow "Update screenshots" or "CI" on the branch of your own ticket (HIVE-*).',
        { name: s, branch: s },
        (a) => call('ci.run_workflow', a),
      ),
      sdk.tool(
        'wait_for_ci',
        'After pushing: wait for the CI checks of your ticket branch. Sets the tag "Wartet auf CI"; end your run right after the call. The server restarts you once when all checks are done and comments the result.',
        { branch: s },
        (a) => call('ci.wait', a),
      ),
      sdk.tool(
        'record_decision',
        'Record a decision (what and why) linked to the ticket. fundamental=true also writes it into the project document.',
        {
          title: s,
          summary: s,
          symbols: z.array(z.object({ path: s, symbol: s.optional() })).optional(),
          affects: z.array(s).optional(),
          supersedes: s.optional(),
          fundamental: z.boolean().optional(),
        },
        (a) => call('docs.record_decision', a),
      ),
      sdk.tool(
        'ask_user',
        'Ask the user structured questions. The run ends after this call; you continue in a new run with the answers.',
        // HIVE-80: lean schema for the model (no length limits); the server still validates with AskUserInputSchema
        {
          title: s,
          questions: z.array(
            z.object({
              id: s,
              type: z.enum(['single', 'multi', 'select', 'text']),
              label: s,
              options: z
                .array(z.object({ value: s, label: s, description: s.optional() }))
                .optional(),
              recommended: s.optional(),
              placeholder: s.optional(),
              allowOther: z.boolean().optional(),
            }),
          ),
        },
        async (a) => {
          const r = await call('board.ask_user', a);
          if (!r.isError) {
            entry.reason = 'waiting';
            setTimeout(() => entry.abort.abort(), 0);
          }
          return r;
        },
      ),
      sdk.tool(
        'request_permission',
        'Ask the human to allow a blocked command. The run ends after this call.',
        { command: s, reason: s },
        async (a) => {
          const r = await call('board.request_permission', a);
          if (!r.isError) {
            entry.reason = 'waiting';
            setTimeout(() => entry.abort.abort(), 0);
          }
          return r;
        },
      ),
    ].filter((t) => t !== null);
  }
}

type RawUsage = {
  input_tokens?: number;
  output_tokens?: number;
  cache_read_input_tokens?: number;
  cache_creation_input_tokens?: number;
};
function addUsage(u: RunUsage, raw: RawUsage | undefined): void {
  if (!raw) return;
  u.inputTokens += raw.input_tokens ?? 0;
  u.outputTokens += raw.output_tokens ?? 0;
  u.cacheTokens += (raw.cache_read_input_tokens ?? 0) + (raw.cache_creation_input_tokens ?? 0);
}
function setUsage(u: RunUsage, raw: RawUsage | undefined): void {
  if (!raw) return;
  u.inputTokens = 0;
  u.outputTokens = 0;
  u.cacheTokens = 0;
  addUsage(u, raw);
}
function movedTicket(message: unknown): boolean {
  const content = (message as { content?: unknown })?.content;
  return Array.isArray(content) && content.some((b) => b?.type === 'tool_use' && String(b.name).endsWith('move_status'));
}
/** last tool call of an assistant message as short text, e.g. "Edit src/a.ts" */
function lastToolOf(message: unknown): string | undefined {
  const content = (message as { content?: unknown })?.content;
  if (!Array.isArray(content)) return undefined;
  for (const b of [...content].reverse()) {
    if (b?.type !== 'tool_use') continue;
    const i = (b.input ?? {}) as Record<string, unknown>;
    const arg = i.file_path ?? i.command ?? i.pattern ?? i.path;
    return `${String(b.name)}${typeof arg === 'string' ? ` ${arg}` : ''}`.slice(0, 300);
  }
  return undefined;
}
function errorOf(m: Record<string, unknown>): string {
  const errs = m.errors as string[] | undefined;
  return errs?.length ? errs.join('; ') : String(m.result ?? m.subtype);
}
export { FILTER_SCRIPT, isPlainInstall } from './output-filter';
