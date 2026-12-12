import { z } from 'zod';

export const RunUsageSchema = z.object({
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  cacheTokens: z.number().int().nonnegative(),
});
export type RunUsage = z.infer<typeof RunUsageSchema>;

/** HIVE-24: what an agent is doing, step by step. Observation only, never part of the agent's context. */
export const ActivityKindSchema = z.enum([
  'text', // what the agent says / plans
  'read',
  'search',
  'write',
  'command',
  'board',
  'result', // answer of a tool call
  'progress', // HIVE-51: progress report of the agent
  'denied', // refused by the permission check
  'system', // run started, waiting, finished …
]);
export type ActivityKind = z.infer<typeof ActivityKindSchema>;

export const SUMMARY_MAX = 300;
export const DETAIL_MAX = 4000;

export const RunActivitySchema = z.object({
  /** server-side sequence number (absent while in transit) */
  id: z.number().int().optional(),
  at: z.string(),
  kind: ActivityKindSchema,
  tool: z.string().max(120).optional(),
  summary: z.string().max(SUMMARY_MAX),
  detail: z.string().max(DETAIL_MAX).optional(),
  ok: z.boolean().optional(),
});
export type RunActivity = z.infer<typeof RunActivitySchema>;

/** HIVE-51: input of the board tool `report_progress` (percent is an estimate) */
export const ReportProgressInputSchema = z.object({
  percent: z.number().int().min(0).max(100),
  doing: z.string().trim().min(1).max(200),
  next: z.string().trim().min(1).max(200),
});
export type ReportProgressInput = z.infer<typeof ReportProgressInputSchema>;
/** last progress report of a run (AgentRun.live.progress) */
export const RunProgressReportSchema = ReportProgressInputSchema.extend({ at: z.string() });
export type RunProgressReport = z.infer<typeof RunProgressReportSchema>;

/** Numbers of a run while it works (AgentRun.live); null once it ended. */
export const RunLiveSchema = z.object({
  /** HIVE-51: last report_progress of the agent */
  progress: RunProgressReportSchema.nullable().optional(),
  inputTokens: z.number().int(),
  outputTokens: z.number().int(),
  cacheTokens: z.number().int(),
  turns: z.number().int(),
  step: z.string().nullable(),
  /** HIVE-53: number of CodeGraph tool calls of this run */
  codegraphCalls: z.number().int().nonnegative().optional(),
  /** last progress report */
  at: z.string(),
});
export type RunLive = z.infer<typeof RunLiveSchema>;

/** Live event to browsers: new log lines of a run. */
export const RunActivityEventSchema = z.object({
  runId: z.string(),
  ticketId: z.string().nullable(),
  projectId: z.string(),
  entries: z.array(RunActivitySchema),
});
export type RunActivityEvent = z.infer<typeof RunActivityEventSchema>;

/** HIVE-65: usage of one Claude rate window; `utilization` in percent, `resetsAt` epoch ms */
export const RateWindowSchema = z.object({
  /** null = unknown (HIVE-79) */
  utilization: z.number().min(0).max(1000).nullable(),
  resetsAt: z.number().int().nullable(),
});
export type RateWindow = z.infer<typeof RateWindowSchema>;
export const RATE_WINDOW_KEYS = ['five_hour', 'seven_day', 'seven_day_opus', 'seven_day_sonnet'] as const;
export const RateWindowsSchema = z.object({
  five_hour: RateWindowSchema.optional(),
  seven_day: RateWindowSchema.optional(),
  seven_day_opus: RateWindowSchema.optional(),
  seven_day_sonnet: RateWindowSchema.optional(),
});
export type RateWindows = z.infer<typeof RateWindowsSchema>;

/** machine → server `run.progress`, sent every ~1.5 s while a run works */
export const RunProgressSchema = z.object({
  /** HIVE-65: latest known rate windows */
  windows: RateWindowsSchema.optional(),
  runId: z.string(),
  usage: RunUsageSchema,
  turns: z.number().int().nonnegative(),
  step: z.string().max(200).nullable(),
  codegraphCalls: z.number().int().nonnegative().optional(),
  entries: z.array(RunActivitySchema).max(500),
});
export type RunProgress = z.infer<typeof RunProgressSchema>;

/** Hides credentials before anything leaves the machine. */
export function maskSecrets(text: string): string {
  return text
    .replace(/\b(hm_(?:mt|at|rt|c)_[A-Za-z0-9_-]{16,})/g, '•••')
    .replace(/\bsk-ant-[A-Za-z0-9_-]+/g, '•••')
    .replace(/\b(?:ghp|gho|ghs|ghu)_[A-Za-z0-9]{20,}/g, '•••')
    .replace(/\bgithub_pat_[A-Za-z0-9_]{20,}/g, '•••')
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, '$1 •••')
    .replace(/((?:password|passwort|passwd|secret|token|api[_-]?key|private[_-]?key)["']?\s*[=:]\s*)("[^"]*"|'[^']*'|\S+)/gi, '$1•••')
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '•••');
}

const cut = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);
export const clip = (s: string, max = DETAIL_MAX): string => cut(maskSecrets(s), max);
const oneLine = (s: string) => cut(maskSecrets(s.replace(/\s+/g, ' ').trim()), SUMMARY_MAX);

/** Paths below the work folder are shown relative to it. */
export function relativePath(path: unknown, root: string): string {
  const p = String(path ?? '').replace(/\\/g, '/');
  const r = root.replace(/\\/g, '/').replace(/\/+$/, '');
  return r && p.toLowerCase().startsWith(`${r.toLowerCase()}/`) ? p.slice(r.length + 1) : p;
}

export const isEnvFile = (p: string): boolean => /(^|\/)\.env(\.|$)/i.test(p) || /(^|\/)\.npmrc$/i.test(p);
const str = (v: unknown) => (typeof v === 'string' ? v : v === undefined ? '' : JSON.stringify(v));

export const CODEGRAPH_PREFIX = 'mcp__codegraph__';
export const isCodegraphTool = (name: string): boolean => name.startsWith(CODEGRAPH_PREFIX);

/** Turns a tool call into a log line: kind, one-line summary, optional detail (diff, content, arguments). */
export function describeToolUse(
  name: string,
  input: Record<string, unknown>,
  root: string,
): { kind: ActivityKind; summary: string; detail?: string } {
  const file = relativePath(input.file_path ?? input.path ?? input.notebook_path, root);
  switch (name) {
    case 'Read': {
      const range = input.offset || input.limit ? ` (ab Zeile ${Number(input.offset ?? 1)}, ${Number(input.limit ?? 0) || 'bis Ende'})` : '';
      return { kind: 'read', summary: oneLine(`liest ${file}${range}`) };
    }
    case 'Glob':
      return { kind: 'search', summary: oneLine(`sucht Dateien ${str(input.pattern)}${input.path ? ` in ${file}` : ''}`) };
    case 'Grep':
      return { kind: 'search', summary: oneLine(`sucht „${str(input.pattern)}“${input.path ? ` in ${file}` : ''}`) };
    case 'Edit':
    case 'MultiEdit': {
      const edits = (Array.isArray(input.edits) ? input.edits : [input]) as { old_string?: unknown; new_string?: unknown }[];
      const diff = edits.map((e) => `- ${str(e.old_string).split('\n').join('\n- ')}\n+ ${str(e.new_string).split('\n').join('\n+ ')}`).join('\n…\n');
      return { kind: 'write', summary: oneLine(`ändert ${file}`), detail: isEnvFile(file) ? '(verborgen)' : clip(diff) };
    }
    case 'Write':
      return {
        kind: 'write',
        summary: oneLine(`schreibt ${file}`),
        detail: isEnvFile(file) ? '(verborgen)' : clip(str(input.content)),
      };
    case 'NotebookEdit':
      return { kind: 'write', summary: oneLine(`ändert Notebook ${file}`) };
    case 'Bash':
      return { kind: 'command', summary: oneLine(`$ ${str(input.command)}`), detail: input.description ? clip(str(input.description)) : undefined };
  }
  if (name.startsWith('mcp__board__')) {
    const tool = name.slice('mcp__board__'.length);
    const args = { ...input };
    delete args.runId;
    if (tool === 'attach_file') delete args.dataBase64;
    const brief = tool === 'comment' ? `: ${str(args.body)}` : tool === 'move_status' ? ` → ${str(args.column)}` : tool === 'ask_user' ? `: ${str(args.title)}` : '';
    return { kind: 'board', summary: oneLine(`Board: ${tool}${brief}`), detail: clip(JSON.stringify(args, null, 1)) };
  }
  if (isCodegraphTool(name)) {
    const tool = name.slice(CODEGRAPH_PREFIX.length).replace(/^codegraph_/, '');
    const arg = str(input.query ?? input.symbol ?? input.name ?? input.path ?? '');
    return { kind: 'search', summary: oneLine(`CodeGraph: ${tool}${arg ? ` ${arg}` : ''}`), detail: clip(JSON.stringify(input, null, 1)) };
  }
  if (name.startsWith('mcp__')) {
    const [, server, tool] = name.split('__');
    return { kind: 'search', summary: oneLine(`${server}: ${tool ?? ''} ${str(input.query ?? input.symbol ?? input.name ?? '')}`), detail: clip(JSON.stringify(input, null, 1)) };
  }
  return { kind: 'system', summary: oneLine(`${name}`), detail: clip(JSON.stringify(input, null, 1)) };
}

/** The tool's answer: first line as summary, the rest (cut) as detail. Contents of env files never leave. */
export function describeToolResult(content: unknown, isError: boolean, hidden: boolean): { summary: string; detail?: string } {
  const text = Array.isArray(content)
    ? content.map((c: { type?: string; text?: string }) => (c?.type === 'text' ? (c.text ?? '') : c?.type === 'image' ? '[Bild]' : '')).join('\n')
    : str(content);
  if (hidden) return { summary: '(Inhalt verborgen)' };
  const lines = text.split('\n');
  const first = lines.find((l) => l.trim()) ?? (isError ? 'Fehler' : 'ok');
  return {
    summary: oneLine(first),
    detail: lines.length > 1 ? clip(`${lines.slice(0, 60).join('\n')}${lines.length > 60 ? `\n… (${lines.length - 60} weitere Zeilen)` : ''}`) : undefined,
  };
}

/** Kurzer Status für Karte und Übersicht. */
export function stepOf(kind: ActivityKind, summary: string): string {
  return cut(kind === 'text' ? 'denkt nach' : summary, 200);
}
