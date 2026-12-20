import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import {
  AskUserInputSchema,
  DEFAULT_AGENT_CONFIG,
  ORCHESTRATOR_OPS,
  RequestPermissionInputSchema,
  type AgentsFileState,
  type RunStart,
} from './agents';
import { ReportProgressInputSchema } from './activity';
import {
  boardToolNames,
  boardToolNamesFor,
  contextBreakdown,
  contextUsageLine,
  disallowedToolsFor,
  mimeOf,
  noteRateLimit,
  windowsFromUsage,
  orchestratorToolNames,
  RunManager,
  toMs,
  untilAborted,
  type CodegraphResult,
  type SdkLike,
} from './runner';

type Tool = {
  name: string;
  handler: (a: Record<string, unknown>) => Promise<{ content: { text: string }[]; isError?: boolean }>;
};
type Script = (ctx: {
  tools: Record<string, Tool>;
  options: Record<string, unknown>;
}) => AsyncGenerator<Record<string, unknown>>;

function fakeSdk(script: Script) {
  const seen: { options?: Record<string, unknown> } = {};
  let tools: Record<string, Tool> = {};
  const sdk: SdkLike = {
    tool: (name, _d, schema, handler) => ({ name, schema, handler }),
    createSdkMcpServer: (o) => {
      tools = Object.fromEntries((o.tools as Tool[]).map((t) => [t.name, t]));
      return { name: o.name };
    },
    query: ({ options }) => {
      seen.options = options;
      return script({ tools, options });
    },
  };
  return { sdk, seen };
}

const start = (over: Partial<RunStart> = {}): RunStart => ({
  runId: 'r1',
  role: 'consultant',
  ticketKey: 'HM-1',
  config: DEFAULT_AGENT_CONFIG.consultant,
  baseBranch: 'dev',
  branch: 'HM-1-x',
  repoPath: '/work/hm',
  systemPrompt: 'sys',
  prompt: 'ticket',
  ...over,
});

function setup(script: Script, request = vi.fn(async (_m: string, _p: unknown) => ({ ok: true }))) {
  const { sdk, seen } = fakeSdk(script);
  const changes: number[] = [];
  const finished = new Promise<Record<string, unknown>>((resolve) => {
    request.mockImplementation(async (m: string, p: unknown) => {
      if (m === 'run.finished') resolve(p as Record<string, unknown>);
      return { ok: true };
    });
  });
  const deps = {
    sdk: async () => sdk,
    request,
    ensureWorktree: vi.fn(async (_r: string, _b: string, _base: string, note?: (t: string) => void) => {
      note?.('installiert Abhängigkeiten');
      return '/wt/HM-1-x';
    }),
    readFile: vi.fn(async () => Buffer.from('png')),
    sleep: async () => undefined,
    onChange: (n: number) => changes.push(n),
    codegraph: vi.fn(
      async (cwd: string): Promise<CodegraphResult> => ({
        ok: true,
        server: { type: 'stdio', command: 'codegraph', args: ['serve', '--mcp'], cwd },
      }),
    ),
  };
  return { mgr: new RunManager(deps), deps, seen, finished, request, changes };
}
const abortable = (o: Record<string, unknown>) => (o.abortController as AbortController).signal;

describe('contextBreakdown (HIVE-60)', () => {
  it('splits the base context into estimated parts', () => {
    const prompt = ['# Projekt: X\n' + 'a'.repeat(400), '# Ticket HIVE-1: T\n' + 'b'.repeat(200), '# Verlauf (neueste zuletzt)\n' + 'c'.repeat(100)].join('\n\n');
    const r = contextBreakdown({ systemPrompt: 'x'.repeat(40), prompt }, 80);
    expect(r.summary).toMatch(/^Grundkontext: ca\. \d+ Token$/);
    expect(r.detail).toContain('System-Prompt: ca. 10 Token');
    expect(r.detail).toContain('Werkzeuge (Board): ca. 20 Token');
    expect(r.detail).toMatch(/Projektdoku: ca\. 1\d\d Token/);
    expect(r.detail).toMatch(/Kommentare: ca\. \d+ Token/);
  });

  it('copes with a prompt without headings', () => {
    const r = contextBreakdown({ systemPrompt: '', prompt: 'nur Text' }, 0);
    expect(r.detail).toContain('Ticket: ca. 0 Token');
  });
});

describe('HIVE-69 tool filtering', () => {
  it('removes board tools a role does not use, none for the developer', () => {
    const rev = disallowedToolsFor('reviewer', false);
    expect(rev).toContain('mcp__board__update_ticket');
    expect(rev).toContain('mcp__board__attach_file');
    expect(rev).not.toContain('mcp__board__comment');
    expect(rev.some((t) => t.startsWith('mcp__codegraph'))).toBe(false);
    const dev = disallowedToolsFor('developer', true);
    for (const t of boardToolNamesFor('developer')) expect(dev).not.toContain(t);
    expect(dev).toContain('mcp__board__split_ticket');
    expect(dev).toContain('mcp__codegraph__codegraph_callers');
    expect(dev).not.toContain('mcp__codegraph__codegraph_explore');
    expect(disallowedToolsFor('consultant', false)).not.toContain('mcp__board__split_ticket');
    expect(disallowedToolsFor('orchestrator', true)).toEqual([]);
  });

  it('HIVE-80: offers each role only its board tools', () => {
    expect(boardToolNamesFor('reviewer')).not.toContain('mcp__board__record_decision');
    expect(boardToolNamesFor('consultant')).toContain('mcp__board__split_ticket');
    expect(boardToolNamesFor('consultant')).not.toContain('mcp__board__attach_file');
    expect(boardToolNamesFor('developer')).toContain('mcp__board__record_decision');
    for (const role of ['reviewer', 'consultant', 'developer']) {
      const off = disallowedToolsFor(role, true);
      for (const t of boardToolNamesFor(role)) expect(off).not.toContain(t);
    }
  });

  it('HIVE-80: server schemas still enforce the limits the lean tool schemas dropped', () => {
    expect(AskUserInputSchema.safeParse({ title: 'x'.repeat(201), questions: [] }).success).toBe(false);
    expect(RequestPermissionInputSchema.safeParse({ command: '', reason: 'r' }).success).toBe(false);
    expect(ReportProgressInputSchema.safeParse({ percent: 150, doing: 'a', next: 'b' }).success).toBe(false);
  });

  it('formats the SDK context usage and survives odd input', () => {
    const l = contextUsageLine({ totalTokens: 100, categories: [{ name: 'System', tokens: 60 }, { name: 'X', tokens: 0 }], mcpTools: [{ serverName: 'board', name: 'a', tokens: 5 }] });
    expect(l.summary).toBe('Kontext (SDK): 100 Token · System 60');
    expect(l.detail).toContain('MCP board a: 5');
    expect(contextUsageLine(null).summary).toContain('?');
  });
});

describe('RunManager', () => {
  it('helpers', () => {
    expect(boardToolNames).toContain('mcp__board__ask_user');
    expect(boardToolNamesFor('reviewer')).not.toContain('mcp__board__attach_file');
    expect(boardToolNamesFor('consultant')).toContain('mcp__board__update_ticket');
    expect(boardToolNamesFor('developer')).toEqual(boardToolNames);
    // HIVE-39: split_ticket is for the consultant only
    expect(boardToolNamesFor('consultant')).toContain('mcp__board__split_ticket');
    for (const role of ['developer', 'reviewer', 'orchestrator'])
      expect(boardToolNamesFor(role)).not.toContain('mcp__board__split_ticket');
    expect(mimeOf('a.PNG')).toBe('image/png');
    expect(mimeOf('a.bin')).toBe('application/octet-stream');
    expect(toMs(undefined)).toBeUndefined();
    expect(toMs(1_700_000_000)).toBe(1_700_000_000_000);
    expect(toMs(1_700_000_000_000)).toBe(1_700_000_000_000);
  });

  it('runs a consultant in the repo, enforces permissions and reports usage', async () => {
    const { mgr, seen, finished, deps, changes, request } = setup(async function* ({ options }) {
      const can = options.canUseTool as (n: string, i: object) => Promise<{ behavior: string }>;
      expect((await can('Edit', { file_path: 'a.ts' })).behavior).toBe('deny');
      expect((await can('Read', { file_path: 'a.ts' })).behavior).toBe('allow');
      yield { type: 'assistant', message: { usage: { input_tokens: 5, output_tokens: 1 } } };
      yield { type: 'assistant', message: {} };
      yield {
        type: 'result',
        subtype: 'success',
        is_error: false,
        usage: { input_tokens: 10, output_tokens: 3, cache_read_input_tokens: 7, cache_creation_input_tokens: 1 },
      };
      yield { type: 'assistant', message: { usage: { input_tokens: 99 } } }; // after result: ignored
    });
    const baseWorktree = vi.fn(async (repo: string, _base: string, note?: (t: string) => void) => {
      note?.('Fetch fehlgeschlagen');
      return repo;
    });
    (deps as { baseWorktree?: unknown }).baseWorktree = baseWorktree;
    expect(mgr.start(start())).toEqual({ accepted: true });
    expect(() => mgr.start(start())).toThrow('Lauf läuft bereits');
    expect(mgr.running).toBe(1);
    expect(await finished).toEqual({
      runId: 'r1',
      status: 'done',
      usage: { inputTokens: 10, outputTokens: 3, cacheTokens: 8 },
      error: undefined,
      resetsAt: undefined,
    });
    expect(baseWorktree).toHaveBeenCalledWith('/work/hm', 'dev', expect.any(Function), expect.any(AbortSignal));
    // setup notes go to the run log, not into ticket comments
    expect(request).not.toHaveBeenCalledWith('board.comment', expect.objectContaining({ body: 'Fetch fehlgeschlagen' }));
    expect(seen.options).toMatchObject({
      cwd: '/work/hm',
      model: 'haiku',
      systemPrompt: 'sys',
      maxTurns: 10,
      allowedTools: [...boardToolNamesFor('consultant'), 'mcp__codegraph__codegraph_explore'],
      disallowedTools: expect.arrayContaining(['mcp__codegraph__codegraph_search', 'mcp__board__request_permission']),
      mcpServers: {
        codegraph: { type: 'stdio', command: 'codegraph', args: ['serve', '--mcp'], cwd: '/work/hm' },
      },
    });
    expect(Object.keys(seen.options!.mcpServers as object)).toEqual(['board', 'codegraph']);
    expect(deps.ensureWorktree).not.toHaveBeenCalled();
    expect(seen.options!.pathToClaudeCodeExecutable).toBeUndefined();
    await vi.waitFor(() => expect(changes).toEqual([1, 0]));
  });

  it('HIVE-23: checkpoints a failed developer run once, with the last step; done and consultant runs do not', async () => {
    const cp = { files: ['a.ts'], pushed: true, commit: 'abc' };
    const run = async (role: 'developer' | 'consultant', fail: boolean, checkpoint?: () => Promise<unknown>) => {
      const { mgr, deps, finished } = setup(async function* () {
        yield {
          type: 'assistant',
          message: { content: [{ type: 'tool_use', name: 'Edit', input: { file_path: 'a.ts' } }] },
        };
        yield fail
          ? { type: 'result', subtype: 'error_during_execution', is_error: true, result: 'kaputt' }
          : { type: 'result', subtype: 'success', usage: {} };
      });
      const spy = vi.fn(checkpoint ?? (async () => cp));
      (deps as { checkpoint?: unknown }).checkpoint = spy;
      mgr.start(start({ role, config: DEFAULT_AGENT_CONFIG[role] }));
      return { result: await finished, spy };
    };
    const failed = await run('developer', true);
    expect(failed.result).toMatchObject({ status: 'failed', checkpoint: cp });
    expect(failed.spy).toHaveBeenCalledTimes(1);
    expect(failed.spy).toHaveBeenCalledWith('/wt/HM-1-x', 'HM-1', 'HM-1-x', 'dev', 'Edit a.ts');
    const done = await run('developer', false);
    expect(done.result.checkpoint).toBeUndefined();
    expect(done.spy).not.toHaveBeenCalled();
    const server = await run('consultant', true);
    expect(server.spy).not.toHaveBeenCalled();
    const broken = await run('developer', true, async () => {
      throw new Error('boom');
    });
    expect(broken.result.status).toBe('failed');
    expect((broken.result.checkpoint as { error: string }).error).toContain('boom');
  });

  it('HIVE-25: stops at a step boundary at 2x budget, checkpoints and reports the budget', async () => {
    const msg = (id: string, out: number, tool: boolean) => ({
      type: 'assistant',
      message: {
        id,
        usage: { input_tokens: 0, output_tokens: out },
        content: tool ? [{ type: 'tool_use', id, name: 'Edit', input: { file_path: 'a.ts' } }] : [{ type: 'text', text: 'ok' }],
      },
    });
    const steps: string[] = [];
    const { mgr, deps, finished } = setup(async function* ({ options }) {
      yield msg('m1', 150, true); // 150 < 200, tool call in flight
      yield { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'm1', content: 'ok' }] } };
      steps.push('after-first');
      yield msg('m2', 100, true); // 250 >= 200 but a tool call is in flight: no stop here
      steps.push('mid-tool');
      yield { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'm2', content: 'ok' }] } };
      steps.push('not-reached');
      if ((options.abortController as AbortController).signal.aborted) throw new Error('aborted');
      yield { type: 'result', subtype: 'success', usage: {} };
    });
    const cp = { files: ['a.ts'], pushed: true, commit: 'abc' };
    const spy = vi.fn(async () => cp);
    (deps as { checkpoint?: unknown }).checkpoint = spy;
    mgr.start(start({ role: 'developer', config: DEFAULT_AGENT_CONFIG.developer, budget: 100 }));
    const result = await finished;
    expect(result).toMatchObject({ status: 'budget', budget: 100, checkpoint: cp });
    expect(result.error).toContain('250 Token verbraucht');
    expect(spy).toHaveBeenCalledTimes(1);
    expect(steps).toEqual(['after-first', 'mid-tool']);
  });

  it('HIVE-25: no stop below the limit or without budget', async () => {
    const run = async (budget?: number) => {
      const { mgr, finished } = setup(async function* () {
        yield { type: 'assistant', message: { id: 'a', usage: { output_tokens: 150 }, content: [{ type: 'text', text: 'x' }] } };
        yield { type: 'result', subtype: 'success', usage: {} };
      });
      mgr.start(start({ budget }));
      return finished;
    };
    expect((await run(100)).status).toBe('done'); // 150 < 200
    expect((await run(undefined)).status).toBe('done');
    expect((await run(100)).budget).toBeUndefined();
  });

  it('ends waiting after request_permission', async () => {
    const { mgr, finished, request } = setup(async function* ({ tools, options }) {
      await tools.request_permission!.handler({ command: 'pnpm add zod', reason: 'Validierung' });
      await new Promise((r) => setTimeout(r, 5));
      if (abortable(options).aborted) throw new Error('aborted');
      yield { type: 'result', subtype: 'success', usage: {} };
    });
    mgr.start(start({ role: 'developer', config: DEFAULT_AGENT_CONFIG.developer }));
    expect(await finished).toMatchObject({ status: 'waiting' });
    expect(request.mock.calls.find((c) => c[0] === 'board.request_permission')![1]).toMatchObject({
      command: 'pnpm add zod',
    });
  });

  it('designer runs get the Artifact tool for Claude Design canvases, others do not', async () => {
    const seen: Record<string, unknown>[] = [];
    const { mgr, finished } = setup(async function* ({ options }) {
      seen.push(options);
      const can = options.canUseTool as (n: string, i: object) => Promise<{ behavior: string }>;
      expect((await can('Artifact', { action: 'publish' })).behavior).toBe('allow');
      yield { type: 'result', subtype: 'success', usage: {} };
    });
    mgr.start(start({ role: 'designer', config: DEFAULT_AGENT_CONFIG.designer }));
    expect(await finished).toMatchObject({ status: 'done' });
    const o = seen[0]!;
    expect(o.tools).toContain('Artifact');
    expect(o.settings).toEqual({ enableArtifact: true });
    expect((o.env as Record<string, string>).CLAUDE_CODE_ARTIFACT).toBe('1');
  });

  it('a developer gets neither the Artifact tool nor the switch', async () => {
    const seen: Record<string, unknown>[] = [];
    const { mgr, finished } = setup(async function* ({ options }) {
      seen.push(options);
      const can = options.canUseTool as (n: string, i: object) => Promise<{ behavior: string }>;
      expect((await can('Artifact', { action: 'publish' })).behavior).toBe('deny');
      yield { type: 'result', subtype: 'success', usage: {} };
    });
    mgr.start(start({ role: 'developer', config: DEFAULT_AGENT_CONFIG.developer }));
    expect(await finished).toMatchObject({ status: 'done' });
    expect(seen[0]!.tools).not.toContain('Artifact');
    expect(seen[0]!.settings).toBeUndefined();
    expect((seen[0]!.env as Record<string, string>).CLAUDE_CODE_ARTIFACT).toBeUndefined();
  });

  it('reviewer pushes only the base branch, cleans up after a done run', async () => {
    const { mgr, finished, deps } = setup(async function* ({ options }) {
      const can = options.canUseTool as (n: string, i: object) => Promise<{ behavior: string }>;
      expect((await can('Bash', { command: 'git push origin HEAD:dev' })).behavior).toBe('allow');
      expect((await can('Bash', { command: 'git push origin HEAD:HM-1-x' })).behavior).toBe('deny');
      expect((await can('Edit', { file_path: 'a.ts' })).behavior).toBe('deny');
      yield { type: 'result', subtype: 'success', usage: {} };
    });
    const cleanup = vi.fn(async () => true);
    // HIVE-58: repo docs go out after the merge; a failing sync must not fail the run
    const syncDocs = vi.fn(async () => Promise.reject(new Error('offline')));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const mgr2 = new RunManager({ ...deps, cleanupWorktree: cleanup, syncDocs });
    void mgr;
    mgr2.start(start({ role: 'reviewer', config: { ...DEFAULT_AGENT_CONFIG.reviewer, tools: ['Read', 'Edit', 'Bash'], commands: ['git push'] } }));
    expect(await finished).toMatchObject({ status: 'done' });
    expect(deps.ensureWorktree).toHaveBeenCalledWith('/work/hm', 'HM-1-x', 'dev', expect.any(Function), expect.any(AbortSignal));
    expect(cleanup).toHaveBeenCalledWith('/work/hm', 'HM-1-x', 'dev');
    expect(syncDocs).toHaveBeenCalledWith({ repoPath: '/work/hm', baseBranch: 'dev', runId: expect.any(String) });
    warn.mockRestore();
  });

  it('developer works in a worktree, uses board tools and ends waiting after ask_user', async () => {
    const { mgr, finished, request, deps } = setup(async function* ({ tools, options }) {
      expect((await tools.comment!.handler({ body: 'hallo' })).content[0]!.text).toBe('{"ok":true}');
      // HIVE-113: png in the project is attached although Read on it is denied (viewImages unset)
      const can = options.canUseTool as (n: string, i: object) => Promise<{ behavior: string }>;
      expect((await can('Read', { file_path: 'shots/a.png' })).behavior).toBe('deny');
      const shot = await tools.attach_file!.handler({ path: 'shots/a.png' });
      expect(shot.isError).toBeUndefined();
      expect(JSON.stringify(shot)).not.toContain(Buffer.from('png').toString('base64'));
      expect((await tools.attach_file!.handler({ path: '/etc/passwd' })).isError).toBe(true);
      await tools.ask_user!.handler({ title: 'Frage', questions: [] });
      yield { type: 'assistant', message: { usage: { input_tokens: 2, output_tokens: 2 } } };
      await new Promise((r) => setTimeout(r, 5));
      if (abortable(options).aborted) throw new Error('aborted');
      yield { type: 'result', subtype: 'success', usage: {} };
    });
    mgr.start(start({ role: 'developer', config: DEFAULT_AGENT_CONFIG.developer }));
    const result = await finished;
    expect(result).toMatchObject({ status: 'waiting', usage: { inputTokens: 2, outputTokens: 2, cacheTokens: 0 } });
    expect(deps.ensureWorktree).toHaveBeenCalledWith('/work/hm', 'HM-1-x', 'dev', expect.any(Function), expect.any(AbortSignal));
    expect(deps.readFile).toHaveBeenCalledWith(join('/wt/HM-1-x', 'shots/a.png'));
    const attach = request.mock.calls.find((c) => c[0] === 'board.attach_file')![1];
    expect(attach).toMatchObject({
      runId: 'r1',
      fileName: 'a.png',
      mimeType: 'image/png',
      dataBase64: Buffer.from('png').toString('base64'),
    });
  });

  it('turns server errors into tool errors and keeps going', async () => {
    const request = vi.fn();
    const { mgr, finished } = setup(async function* ({ tools }) {
      const r = await tools.set_points!.handler({ points: 4 });
      expect(r).toEqual({ content: [{ type: 'text', text: 'Fehler: kaputt' }], isError: true });
      const s = await tools.get_ticket!.handler({});
      expect(s.content[0]!.text).toBe('plain');
      const q = await tools.ask_user!.handler({ title: 'x', questions: [] });
      expect(q.isError).toBe(true);
      for (const t of ['update_ticket', 'move_status']) await tools[t]!.handler({});
      yield { type: 'result', subtype: 'success', usage: {} };
    }, request);
    const base = request.getMockImplementation()!;
    request.mockImplementation(async (m: string, p: unknown) => {
      if (m === 'board.set_points' || m === 'board.ask_user') throw new Error('kaputt');
      if (m === 'board.ask_user') throw 'x';
      if (m === 'board.get_ticket') return 'plain';
      return base(m, p);
    });
    mgr.start(start());
    expect((await finished).status).toBe('done');
  });

  it('stops on the 5h limit and reports the reset time', async () => {
    const { mgr, finished } = setup(async function* ({ options }) {
      yield { type: 'rate_limit_event', rate_limit_info: { status: 'allowed_warning' } };
      yield { type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt: 1_700_000_000 } };
      if (abortable(options).aborted) throw new Error('aborted');
    });
    mgr.start(start());
    expect(await finished).toMatchObject({ status: 'limited', resetsAt: 1_700_000_000_000 });
  });

  it('remembers rate windows (HIVE-65) and reports them with the limit on the weekly window', async () => {
    const { mgr, finished } = setup(async function* ({ options }) {
      yield { type: 'rate_limit_event', rate_limit_info: { status: 'allowed', rateLimitType: 'five_hour', utilization: 41.6, resetsAt: 1_700_000_000 } };
      yield { type: 'rate_limit_event', rate_limit_info: { status: 'allowed', rateLimitType: 'bogus', utilization: 5 } };
      yield { type: 'rate_limit_event', rate_limit_info: { status: 'allowed', rateLimitType: 'five_hour' } }; // no numbers: keeps the old values
      yield { type: 'rate_limit_event', rate_limit_info: { status: 'allowed', rateLimitType: 'seven_day', utilization: 63 } };
      yield { type: 'rate_limit_event', rate_limit_info: { status: 'rejected', rateLimitType: 'seven_day', utilization: 100, resetsAt: 1_700_100_000 } };
      if (abortable(options).aborted) throw new Error('aborted');
    });
    mgr.start(start());
    expect(await finished).toMatchObject({
      status: 'limited',
      limitedWindow: 'seven_day',
      resetsAt: 1_700_100_000_000,
      windows: {
        five_hour: { utilization: 42, resetsAt: 1_700_000_000_000 },
        seven_day: { utilization: 100, resetsAt: 1_700_100_000_000 },
      },
    });
  });

  it('noteRateLimit and windowsFromUsage read the SDK shapes', () => {
    const w: Record<string, { utilization: number | null; resetsAt: number | null }> = {};
    expect(noteRateLimit(w, { rateLimitType: 'seven_day_opus', utilization: 12 })).toBe('seven_day_opus');
    expect(w.seven_day_opus).toEqual({ utilization: 12, resetsAt: null });
    // HIVE-79: real event without utilization → unknown (null), never 0; usage answer with both windows
    expect(noteRateLimit(w, { status: 'allowed', rateLimitType: 'five_hour', resetsAt: 1_700_000_000, isUsingOverage: false })).toBe('five_hour');
    expect(w.five_hour).toEqual({ utilization: null, resetsAt: 1_700_000_000_000 });
    expect(
      windowsFromUsage({
        rate_limits: {
          five_hour: { utilization: 12, resets_at: 1_700_000_000 },
          seven_day: { utilization: 7, resets_at: 1_700_500_000 },
        },
      }),
    ).toEqual({
      five_hour: { utilization: 12, resetsAt: 1_700_000_000_000 },
      seven_day: { utilization: 7, resetsAt: 1_700_500_000_000 },
    });
    expect(noteRateLimit(w, { rateLimitType: 1 })).toBeNull();
    expect(
      windowsFromUsage({
        rate_limits: {
          five_hour: { utilization: 9.4, resets_at: '2026-01-01T10:00:00.000Z' },
          seven_day: { utilization: 50, resets_at: 1_700_000_000 },
          seven_day_opus: { utilization: 'x' },
          seven_day_sonnet: null,
        },
      }),
    ).toEqual({
      five_hour: { utilization: 9, resetsAt: Date.parse('2026-01-01T10:00:00.000Z') },
      seven_day: { utilization: 50, resetsAt: 1_700_000_000_000 },
      seven_day_opus: { utilization: null, resetsAt: null },
    });
    expect(windowsFromUsage({ rate_limits: { five_hour: { utilization: 1, resets_at: 'kaputt' } } })).toEqual({ five_hour: { utilization: 1, resetsAt: null } });
    expect(windowsFromUsage(null)).toEqual({});
  });

  describe('pollUsage (HIVE-65)', () => {
    const idle = (usage: unknown) => {
      const close = vi.fn();
      const sdk = {
        tool: () => ({}),
        createSdkMcpServer: () => ({}),
        query: () => Object.assign((async function* () {})(), { close, usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET: usage }),
      };
      const request = vi.fn(async (_m: string, _p: unknown) => ({ ok: true }));
      const mgr = new RunManager({ sdk: async () => sdk as never, request, ensureWorktree: vi.fn(), readFile: vi.fn() });
      return { mgr, request, close };
    };

    it('asks the SDK and reports the windows to the server', async () => {
      const usage = vi.fn(async () => ({ rate_limits: { five_hour: { utilization: 30, resets_at: 1_700_000_000 } } }));
      const { mgr, request, close } = idle(usage);
      expect(await mgr.pollUsage()).toEqual({ five_hour: { utilization: 30, resetsAt: 1_700_000_000_000 } });
      expect(usage).toHaveBeenCalledWith({ skipBehaviors: true });
      expect(request).toHaveBeenCalledWith('usage.report', { windows: { five_hour: { utilization: 30, resetsAt: 1_700_000_000_000 } } });
      expect(close).toHaveBeenCalled();
    });

    it('starts the usage query with the Claude executable of the app (claude.exe in app.asar cannot launch)', async () => {
      const query = vi.fn(() => Object.assign((async function* () {})(), { close: vi.fn(), usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET: async () => ({}) }));
      const sdk = { tool: () => ({}), createSdkMcpServer: () => ({}), query };
      const mgr = new RunManager({ sdk: async () => sdk as never, request: vi.fn(), ensureWorktree: vi.fn(), readFile: vi.fn(), claudePath: () => 'C:\\x.asar.unpacked\\claude.exe' } as never);
      await mgr.pollUsage();
      expect((query.mock.calls[0] as unknown as [{ options: Record<string, unknown> }])[0].options).toEqual({ pathToClaudeCodeExecutable: 'C:\\x.asar.unpacked\\claude.exe' });
    });

    it('reports no windows but the reason when the API is missing, empty or throws (HIVE-87)', async () => {
      const cases: [unknown, string][] = [
        [undefined, 'keine usage-Abfrage'],
        [async () => ({}), 'keine Fenster (rate_limits_available=undefined, Abo=unbekannt)'],
        [async () => Promise.reject(new Error('weg')), 'Nutzung nicht abrufbar: weg'],
      ];
      for (const [usage, reason] of cases) {
        const { mgr, request } = idle(usage as never);
        expect(await mgr.pollUsage()).toBeNull();
        expect(request).toHaveBeenCalledWith('usage.report', { windows: {}, note: expect.stringContaining(reason) });
      }
    });

    it('reports a hint when rate_limits_available is false (HIVE-87)', async () => {
      const { mgr, request } = idle(async () => ({ rate_limits: null, rate_limits_available: false, subscription_type: 'max' }));
      expect(await mgr.pollUsage()).toBeNull();
      expect(request).toHaveBeenCalledWith('usage.report', { windows: {}, note: expect.stringContaining('Token ohne Profilrecht') });
    });

    it('reports both windows without a hint (HIVE-87)', async () => {
      const { mgr, request } = idle(async () => ({
        rate_limits_available: true,
        rate_limits: { five_hour: { utilization: 10, resets_at: 1_700_000_000 }, seven_day: { utilization: 20, resets_at: 1_700_500_000 } },
      }));
      const w = await mgr.pollUsage();
      expect(Object.keys(w ?? {})).toEqual(['five_hour', 'seven_day']);
      expect(request).toHaveBeenCalledWith('usage.report', { windows: w });
    });

    it('polls during runs at most every 5 minutes and logs failures (HIVE-79)', async () => {
      const usage = vi.fn(async () => ({ rate_limits: { seven_day: { utilization: 7, resets_at: 1_700_500_000 } } }));
      const close = vi.fn();
      const sdk = {
        tool: () => ({}),
        createSdkMcpServer: () => ({}),
        query: () => Object.assign((async function* () {})(), { close, usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET: usage }),
      };
      let t = 1_000_000;
      const log = vi.fn();
      const mgr = new RunManager({ sdk: async () => sdk as never, request: vi.fn(async () => ({ ok: true })), ensureWorktree: vi.fn(), readFile: vi.fn(), now: () => t, log });
      (mgr as unknown as { active: Map<string, object> }).active.set('r', {});
      expect(await mgr.pollUsage()).not.toBeNull();
      t += 60_000;
      expect(await mgr.pollUsage()).toBeNull(); // throttled
      expect(usage).toHaveBeenCalledTimes(1);
      // after a (re)connect the server has no windows: force skips the gate
      expect(await mgr.pollUsage(true)).not.toBeNull();
      expect(usage).toHaveBeenCalledTimes(2);
      usage.mockClear();
      t += 5 * 60_000;
      expect(await mgr.pollUsage()).not.toBeNull();
      expect(usage).toHaveBeenCalledTimes(1);

      const bad = idle(undefined);
      const req2 = vi.fn();
      const mgr2 = new RunManager({ sdk: async () => ({ tool: () => ({}), createSdkMcpServer: () => ({}), query: () => Object.assign((async function* () {})(), { close }) }) as never, request: req2, ensureWorktree: vi.fn(), readFile: vi.fn(), log });
      expect(await mgr2.pollUsage()).toBeNull();
      expect(log).toHaveBeenCalledWith(expect.stringContaining('Usage-Abfrage fehlgeschlagen'));
      // the reason reaches the server as a note (HIVE-87)
      expect(req2).toHaveBeenCalledWith('usage.report', { windows: {}, note: expect.stringContaining('keine usage-Abfrage') });
      const mgr3 = new RunManager({ sdk: async () => ({ tool: () => ({}), createSdkMcpServer: () => ({}), query: () => Object.assign((async function* () {})(), { close }) }) as never, request: vi.fn(async () => { throw new Error('offline'); }), ensureWorktree: vi.fn(), readFile: vi.fn(), log });
      expect(await mgr3.pollUsage()).toBeNull();
      expect(bad.request).not.toHaveBeenCalled();
    });
  });

  it('reports failed results, crashes and string throws', async () => {
    let s = setup(async function* () {
      yield { type: 'result', subtype: 'error_max_turns', is_error: true, usage: {}, errors: [] };
    });
    s.mgr.start(start());
    expect(await s.finished).toMatchObject({ status: 'failed', error: 'error_max_turns' });

    s = setup(async function* () {
      yield { type: 'result', subtype: 'error_during_execution', is_error: true, errors: ['a', 'b'] };
    });
    s.mgr.start(start());
    expect(await s.finished).toMatchObject({ status: 'failed', error: 'a; b' });

    s = setup(async function* () {
      yield { type: 'result', subtype: 'success', is_error: true, result: 'Kein Abo' };
    });
    s.mgr.start(start());
    expect(await s.finished).toMatchObject({ status: 'failed', error: 'Kein Abo' });

    // eslint-disable-next-line require-yield -- a session that crashes before its first message
    s = setup(async function* () {
      throw 'kaputt';
    });
    s.mgr.start(start());
    expect(await s.finished).toMatchObject({ status: 'failed', error: 'kaputt' });

    // eslint-disable-next-line require-yield -- same, with a long message
    s = setup(async function* () {
      throw new Error('x'.repeat(3000));
    });
    s.mgr.start(start());
    expect(((await s.finished).error as string).length).toBe(2000);
  });

  it('HIVE-155: event hook logs start and end with ticket, role and result, never agent output', async () => {
    const events: [string, string | undefined][] = [];
    let s = setup(async function* () {
      yield { type: 'assistant', message: { content: [{ type: 'text', text: 'GEHEIME-AUSGABE' }] } };
      yield { type: 'result', subtype: 'success', is_error: false, usage: {}, result: 'GEHEIME-AUSGABE' };
    });
    (s.mgr as unknown as { deps: { event: unknown } }).deps.event = (m: string, l?: string) => events.push([m, l]);
    s.mgr.start(start());
    await s.finished;
    await vi.waitFor(() => expect(events).toHaveLength(2));
    expect(events[0]![0]).toMatch(/^Lauf gestartet: HM-1 · consultant · r1$/);
    expect(events[1]![0]).toMatch(/^Lauf beendet: HM-1 · consultant · \d+s · Ergebnis done$/);
    expect(JSON.stringify(events)).not.toContain('GEHEIME');

    events.length = 0;
    s = setup(async function* () {
      yield { type: 'result', subtype: 'error_max_turns', is_error: true, usage: {}, errors: [] };
    });
    (s.mgr as unknown as { deps: { event: unknown } }).deps.event = (m: string, l?: string) => events.push([m, l]);
    s.mgr.start(start());
    await s.finished;
    await vi.waitFor(() => expect(events).toHaveLength(2));
    expect(events[1]).toEqual([expect.stringContaining('Lauf Fehler: HM-1 · consultant'), 'ERROR']);
    expect(events[1]![0]).toContain('error_max_turns');
  });

  it('HIVE-64: stops retrying run.finished when the server closed the run', async () => {
    const s = setup(async function* () {
      yield { type: 'assistant', message: {} };
    });
    s.request.mockImplementation(async (m: string) => {
      if (m === 'run.finished') throw new Error('Lauf ist nicht aktiv');
      return { ok: true };
    });
    s.mgr.start(start());
    await vi.waitFor(() => expect(s.mgr.running).toBe(0));
    expect(s.request.mock.calls.filter((c) => c[0] === 'run.finished')).toHaveLength(1);
  });

  it('HIVE-64: reconcile ends runs the server does not know and cleans up their processes', async () => {
    const s = setup(async function* ({ options }) {
      yield { type: 'assistant', message: {} };
      await new Promise((r) => abortable(options).addEventListener('abort', r));
      throw new Error('aborted');
    });
    const cleanup = vi.fn(async () => undefined);
    const mgr = new RunManager({ ...s.deps, cleanupProcesses: cleanup });
    expect(await mgr.reconcile()).toEqual([]); // nothing active: no request
    mgr.start(start());
    mgr.start(start({ runId: 'r2', ticketKey: 'HM-2' }));
    expect(mgr.activeTickets).toEqual(['HM-1', 'HM-2']);
    s.request.mockImplementation((async (m: string, p: unknown) =>
      m === 'runs.sync' ? { stale: ['r1', 'unknown'] } : { ok: true, p }) as never);
    expect(await mgr.reconcile()).toEqual(['r1']);
    expect(mgr.activeIds).toEqual(['r2']);
    expect(cleanup).toHaveBeenCalledWith('r1');
    await new Promise((r) => setTimeout(r, 20));
    // the dropped run never reports a result
    expect(s.request.mock.calls.filter((c) => c[0] === 'run.finished' && (c[1] as { runId: string }).runId === 'r1')).toHaveLength(0);
    mgr.stop({ runId: 'r2' });
    await vi.waitFor(() => expect(mgr.running).toBe(0));
  });

  it('stops on request and retries delivering the result', async () => {
    let attempts = 0;
    const s = setup(async function* ({ options }) {
      yield { type: 'assistant', message: {} };
      await new Promise((r) => abortable(options).addEventListener('abort', r));
      throw new Error('aborted');
    });
    const base = s.request.getMockImplementation()!;
    s.request.mockImplementation(async (m: string, p: unknown) => {
      if (m === 'run.finished' && attempts++ < 2) throw new Error('offline');
      return base(m, p);
    });
    s.mgr.start(start());
    expect(s.mgr.stop({ runId: 'nope' })).toEqual({ stopped: false });
    await new Promise((r) => setTimeout(r, 5));
    expect(s.mgr.stop({ runId: 'r1' })).toEqual({ stopped: true });
    expect((await s.finished).status).toBe('stopped');
    expect(attempts).toBe(3);
  });

  it('HIVE-223: a run keeps running while the server is unreachable and reports its result after reconnecting', async () => {
    let online = false;
    let finishAttempts = 0;
    let finish!: () => void;
    const gate = new Promise<void>((r) => (finish = r));
    const s = setup(async function* () {
      yield { type: 'assistant', message: {} };
      await gate; // the run works on during the outage
      yield { type: 'result', subtype: 'success', usage: {} };
    });
    const base = s.request.getMockImplementation()!;
    s.request.mockImplementation(async (m: string, p: unknown) => {
      if (m === 'run.finished' && ++finishAttempts >= 4) online = true; // the connection is back on the 4th try
      if (!online) throw new Error('Keine Verbindung zum Server');
      return base(m, p);
    });
    s.mgr.start(start());
    await new Promise((r) => setTimeout(r, 10));
    expect(s.mgr.activeIds).toEqual(['r1']); // still running, nothing stopped it
    await expect(s.mgr.reconcile()).rejects.toThrow(); // sync fails offline and leaves the run alone
    expect(s.mgr.activeIds).toEqual(['r1']);
    finish(); // the run ends while offline; delivery retries until the server is reachable again
    expect((await s.finished).status).toBe('done');
    expect(finishAttempts).toBe(4);
  });

  it('HIVE-55: stop during a hanging setup ends the run at once', async () => {
    let seenSignal: AbortSignal | undefined;
    const s = setup(async function* () {
      yield { type: 'result', subtype: 'success', usage: {} };
    });
    s.deps.ensureWorktree.mockImplementation(
      (_r: string, _b: string, _base: string, _n?: (t: string) => void, signal?: AbortSignal) => {
        seenSignal = signal;
        return new Promise<string>(() => undefined); // never settles, like a stuck pnpm install
      },
    );
    s.mgr.start(start({ role: 'developer' }));
    await new Promise((r) => setTimeout(r, 5));
    expect(s.mgr.running).toBe(1);
    expect(s.mgr.stop({ runId: 'r1' })).toEqual({ stopped: true });
    expect((await s.finished).status).toBe('stopped');
    expect(seenSignal?.aborted).toBe(true);
    await new Promise((r) => setTimeout(r, 5));
    expect(s.mgr.running).toBe(0);
    expect(s.changes.at(-1)).toBe(0);
  });

  it('HIVE-59: stop during setup aborts the setup (process tree) and leaves no checkpoint pending', async () => {
    const s = setup(async function* () {
      yield { type: 'result', subtype: 'success', usage: {} };
    });
    const checkpoint = vi.fn(async () => ({ files: [], pushed: false }));
    (s.deps as Record<string, unknown>).checkpoint = checkpoint;
    let killed = false;
    s.deps.ensureWorktree.mockImplementation(
      (_r: string, _b: string, _base: string, _n?: (t: string) => void, signal?: AbortSignal) =>
        new Promise<string>((_res, rej) => signal?.addEventListener('abort', () => ((killed = true), rej(new Error('abgebrochen'))))),
    );
    s.mgr.start(start({ role: 'developer' }));
    await new Promise((r) => setTimeout(r, 5));
    expect(s.mgr.stop({ runId: 'r1' })).toEqual({ stopped: true });
    expect((await s.finished).status).toBe('stopped');
    expect(killed).toBe(true);
    expect(checkpoint).not.toHaveBeenCalled();
  });

  it('untilAborted passes results, errors and rejects on an already aborted signal', async () => {
    const c = new AbortController();
    await expect(untilAborted(Promise.resolve(1), c.signal)).resolves.toBe(1);
    await expect(untilAborted(Promise.reject(new Error('x')), c.signal)).rejects.toThrow('x');
    c.abort();
    await expect(untilAborted(Promise.resolve(1), c.signal)).rejects.toThrow(/abgebrochen/);
  });

  it('gives up delivering after many attempts and uses real timers by default', async () => {
    vi.useFakeTimers();
    const request = vi.fn(async () => {
      throw new Error('offline');
    });
    const { sdk } = fakeSdk(async function* () {
      yield { type: 'result', subtype: 'success', usage: {} };
    });
    const mgr = new RunManager({ sdk: async () => sdk, request, ensureWorktree: vi.fn(), readFile: vi.fn() });
    mgr.start(start());
    await vi.advanceTimersByTimeAsync(360 * 5000);
    expect(request.mock.calls.filter((c) => (c as unknown[])[0] === 'run.finished')).toHaveLength(360);
    vi.useRealTimers();
  });
});

describe('RunManager codegraph fallback', () => {
  it.each([
    ['missing', async (): Promise<CodegraphResult> => ({ ok: false, warning: 'CodeGraph nicht gefunden' })],
    [
      'throwing',
      async (): Promise<CodegraphResult> => {
        throw new Error('boom');
      },
    ],
  ])('keeps the run going without codegraph (%s) and posts a hint', async (_n, check) => {
    const s = setup(async function* () {
      yield { type: 'result', subtype: 'success', usage: {} };
    });
    (s.deps as { codegraph: unknown }).codegraph = check;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    s.mgr.start(start());
    expect(await s.finished).toMatchObject({ status: 'done' });
    expect(s.seen.options!.allowedTools).toEqual(boardToolNamesFor('consultant'));
    expect(Object.keys(s.seen.options!.mcpServers as object)).toEqual(['board']);
    expect(s.request).toHaveBeenCalledWith('board.comment', {
      runId: 'r1',
      body: expect.stringContaining('CodeGraph'),
    });
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('survives a failing hint comment', async () => {
    const s = setup(async function* () {
      yield { type: 'result', subtype: 'success', usage: {} };
    });
    (s.deps as { codegraph: unknown }).codegraph = async () => ({ ok: false, warning: 'x' });
    const base = s.request.getMockImplementation()!;
    s.request.mockImplementation(async (m: string, p: unknown) => {
      if (m === 'board.comment') throw new Error('down');
      return base(m, p);
    });
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    s.mgr.start(start());
    expect(await s.finished).toMatchObject({ status: 'done' });
  });

  it('routes noisy developer commands through the output filter (HIVE-40)', async () => {
    const s = setup(async function* ({ options }) {
      const can = options.canUseTool as (n: string, i: object) => Promise<{ behavior: string; updatedInput?: { command: string } }>;
      const test = await can('Bash', { command: 'pnpm --filter @ab/shared test src/a.test.ts' });
      expect(test.updatedInput?.command).toBe(`node 'C:/hm/filter.cjs' ${Buffer.from('pnpm --filter @ab/shared test src/a.test.ts').toString('base64')}`);
      expect((await can('Bash', { command: 'git status' })).updatedInput).toBeUndefined();
      expect((await can('Bash', { command: 'pnpm test; rm -rf /' })).behavior).toBe('deny');
      // project allow rules ("Bash(pnpm *)") must not skip canUseTool: the hook asks for every Bash call
      const pre = (options.hooks as { PreToolUse: { matcher: string; hooks: (() => Promise<unknown>)[] }[] }).PreToolUse[0]!;
      expect(pre.matcher).toBe('Bash');
      // only our MCP servers, never the claude.ai connectors of the login
      expect(options.strictMcpConfig).toBe(true);
      expect(await pre.hooks[0]!()).toEqual({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask' } });
      yield { type: 'result', subtype: 'success', usage: {} };
    });
    (s.deps as { filterScript?: () => string }).filterScript = () => 'C:\\hm\\filter.cjs';
    s.mgr.start(start({ role: 'developer', config: DEFAULT_AGENT_CONFIG.developer }));
    expect(await s.finished).toMatchObject({ status: 'done' });
  });

  it('runs turbo serially, caps test workers, spawns via the host and cleans up the run (HIVE-54)', async () => {
    const s = setup(async function* ({ options }) {
      const can = options.canUseTool as (n: string, i: object) => Promise<{ behavior: string; updatedInput?: { command: string } }>;
      // without a filter script: serialized, not wrapped
      expect((await can('Bash', { command: 'pnpm test' })).updatedInput?.command).toBe('pnpm test --concurrency=1');
      expect((await can('Bash', { command: 'pnpm lint' })).updatedInput).toBeUndefined();
      // a leading CI=true is dropped (the env sets it) so permissions and rewrites see the plain command
      expect((await can('Bash', { command: 'CI=true pnpm lint' })).updatedInput?.command).toBe('pnpm lint');
      expect((await can('Bash', { command: 'CI=1 pnpm test' })).updatedInput?.command).toBe('pnpm test --concurrency=1');
      expect((await can('Bash', { command: 'pnpm lint', run_in_background: true })).behavior).toBe('deny');
      expect((await can('Read', { file_path: 'a.ts' })).behavior).toBe('allow');
      yield { type: 'result', subtype: 'success', usage: {} };
    });
    const spawnProcess = vi.fn(() => ({}));
    const cleanupProcesses = vi.fn(async () => undefined);
    Object.assign(s.deps, { spawnProcess, cleanupProcesses });
    s.mgr.start(start({ role: 'developer', config: DEFAULT_AGENT_CONFIG.developer }));
    const res = await s.finished;
    expect(res.error).toBeUndefined();
    expect(res).toMatchObject({ status: 'done' });
    const o = s.seen.options as { env: Record<string, string>; spawnClaudeCodeProcess: (x: unknown) => unknown };
    expect(o.env.VITEST_MAX_FORKS).toBe('2');
    // HIVE-78: no auto-backgrounding, 10 minute command limit
    expect(o.env.CLAUDE_CODE_DISABLE_BACKGROUND_TASKS).toBe('1');
    expect(o.env.BASH_DEFAULT_TIMEOUT_MS).toBe('600000');
    expect(o.env.BASH_MAX_TIMEOUT_MS).toBe('600000');
    const opts = { command: 'node', args: [], env: {}, signal: new AbortController().signal };
    o.spawnClaudeCodeProcess(opts);
    expect(spawnProcess).toHaveBeenCalledWith(opts, 'r1');
    expect(cleanupProcesses).toHaveBeenCalledWith('r1');
  });

  const hangAfter = (toolName: string): Script =>
    async function* ({ options }) {
      yield { type: 'assistant', message: { content: [{ type: 'tool_use', name: toolName, input: {} }] } };
      // the CLI waits for a background command: no result ever comes until the run is aborted
      await new Promise((_, reject) => abortable(options).addEventListener('abort', () => reject(new Error('aborted'))));
    };

  it('ends a silent run as done once the ticket was moved (HIVE-78)', async () => {
    const s = setup(hangAfter('mcp__board__move_status'));
    const cleanupProcesses = vi.fn(async () => undefined);
    Object.assign(s.deps, { cleanupProcesses, idleDoneMs: 20 });
    s.mgr.start(start());
    const res = await s.finished;
    expect(res).toMatchObject({ status: 'done' });
    expect(res.error).toBeUndefined();
    expect(cleanupProcesses).toHaveBeenCalledWith('r1');
  });

  it('does not end a silent run early when the ticket was not moved (HIVE-78)', async () => {
    const s = setup(hangAfter('Read'));
    Object.assign(s.deps, { idleDoneMs: 20 });
    s.mgr.start(start());
    await new Promise((r) => setTimeout(r, 100));
    expect(s.request).not.toHaveBeenCalledWith('run.finished', expect.anything());
    s.mgr.stop({ runId: 'r1' });
    expect(await s.finished).toMatchObject({ status: 'stopped' });
  });

  it('ends a run without progress after 15 min and names the last step (HIVE-270)', async () => {
    vi.useFakeTimers();
    try {
      const s = setup(async function* () {
        yield { type: 'result', subtype: 'success', usage: {} };
      });
      s.deps.ensureWorktree.mockImplementation(async (_r, _b, _base, note) => {
        note?.('Cache aufgebaut in 5s');
        return new Promise<string>(() => undefined); // hangs forever
      });
      s.mgr.start(start({ role: 'developer' }));
      await vi.advanceTimersByTimeAsync(14 * 60_000);
      expect(s.request).not.toHaveBeenCalledWith('run.finished', expect.anything());
      await vi.advanceTimersByTimeAsync(2 * 60_000);
      const res = await s.finished;
      expect(res).toMatchObject({ status: 'failed' });
      expect(res.error).toMatch(/15 Min.*Cache aufgebaut in 5s/);
    } finally {
      vi.useRealTimers();
    }
  });

  it('logs every merge step of the reviewer preparation (HIVE-270)', async () => {
    const s = setup(async function* () {
      yield { type: 'result', subtype: 'success', usage: {} };
    });
    const mergeBase = vi.fn(async (_d: string, _b: string, _base: string, _s?: AbortSignal, note?: (t: string) => void) => {
      note?.('git fetch origin dev startet');
      return { status: 'up-to-date' as const };
    });
    Object.assign(s.deps, { mergeBase });
    s.mgr.start(start({ role: 'reviewer' }));
    await s.finished;
    const texts = JSON.stringify(s.request.mock.calls);
    expect(texts).toContain('git fetch origin dev startet');
    expect(texts).toContain('CodeGraph: prüft');
  });

  it('offers no codegraph at all when the host provides none (server runs)', async () => {
    const s = setup(async function* () {
      yield { type: 'result', subtype: 'success', usage: {} };
    });
    (s.deps as { codegraph?: unknown }).codegraph = undefined;
    s.mgr.start(start());
    expect(await s.finished).toMatchObject({ status: 'done' });
    expect(s.seen.options!.allowedTools).toEqual(boardToolNamesFor('consultant'));
    expect(s.request).not.toHaveBeenCalledWith('board.comment', expect.anything());
  });
});

describe('RunManager orchestrator', () => {
  it('uses board-wide tools only and reports its final text as reply', async () => {
    const { mgr, seen, finished, request, deps } = setup(async function* ({ tools, options }) {
      expect(Object.keys(tools).sort()).toEqual(
        [
          'ci_status',
          'create_tickets',
          'doc_toc',
          'expand_doc',
          'get_ticket',
          'list_attachments',
          'list_tickets',
          'run_workflow',
          'search_docs',
          'set_ticket_dependency',
          'start_agent',
          'stop_agent',
          'update_ticket',
          ...Object.keys(ORCHESTRATOR_OPS),
        ].sort(),
      );
      expect(orchestratorToolNames).toEqual(
        expect.arrayContaining(['mcp__board__get_ticket', 'mcp__board__update_ticket', 'mcp__board__move_ticket']),
      );
      for (const gone of ['delete_ticket', 'delete_column', 'update_server', 'update_app', 'server_settings'])
        expect(Object.keys(tools)).not.toContain(gone);
      expect(orchestratorToolNames).not.toContain('mcp__board__record_decision');
      // HIVE-58: the orchestrator is offered the doc tools
      expect(orchestratorToolNames).toEqual(
        expect.arrayContaining(['mcp__board__search_docs', 'mcp__board__expand_doc']),
      );
      expect(Object.keys(tools)).toEqual(expect.arrayContaining(['search_docs', 'expand_doc']));
      expect(Object.keys((tools.expand_doc as unknown as { schema: object }).schema)).toContain('offset');
      const can = options.canUseTool as (n: string, i: object) => Promise<{ behavior: string }>;
      expect((await can('Read', { file_path: 'a.ts' })).behavior).toBe('deny');
      for (const t of Object.values(tools)) await t.handler({ ticket: 'HM-1' });
      yield { type: 'result', subtype: 'success', result: 'HM-1 angelegt.', usage: { input_tokens: 9 } };
    });
    (deps as { claudePath?: () => string }).claudePath = () => 'C:\\app.asar.unpacked\\claude.exe';
    mgr.start(start({ role: 'orchestrator', ticketKey: '', branch: '', config: DEFAULT_AGENT_CONFIG.orchestrator }));
    expect(await finished).toMatchObject({ status: 'done', reply: 'HM-1 angelegt.' });
    expect(seen.options).toMatchObject({
      cwd: '/work/hm',
      model: 'opus',
      allowedTools: orchestratorToolNames,
      pathToClaudeCodeExecutable: 'C:\\app.asar.unpacked\\claude.exe',
    });
    expect(deps.ensureWorktree).not.toHaveBeenCalled();
    expect(deps.codegraph).not.toHaveBeenCalled();
    expect(Object.keys(seen.options!.mcpServers as object)).toEqual(['board']);
    expect(request.mock.calls.map((c) => c[0]).filter((m) => m !== 'run.finished' && m !== 'run.progress')).toEqual([
      'board.list_tickets',
      'board.list_attachments',
      'board.read_ticket',
      'board.edit_ticket',
      'board.create_tickets',
      'board.set_ticket_dependency',
      'board.start_agent',
      'board.stop_agent',
      'docs.search',
      'docs.expand',
      'docs.toc',
      'ci.status',
      'ci.run_workflow',
      ...Object.keys(ORCHESTRATOR_OPS).map((n) => `orch.${n}`),
    ]);
  });

  it('HIVE-148: keeps the added orchestrator tool definitions small', () => {
    let chars = 0;
    for (const [name, [description, shape]] of Object.entries(ORCHESTRATOR_OPS))
      chars +=
        name.length +
        description.length +
        Object.entries(shape).reduce((s, [k, v]) => s + k.length + 30 + ((v as z.ZodTypeAny).description?.length ?? 0), 0);
    console.log(`HIVE-148 ORCHESTRATOR_OPS: ${Object.keys(ORCHESTRATOR_OPS).length} tools, ${chars} chars, ca. ${Math.ceil(chars / 4)} tokens`);
    expect(chars).toBeLessThan(3500); // measured: 2657 chars, ca. 665 tokens
  });

  it('sends no reply when the run failed or had no text', async () => {
    const s = setup(async function* () {
      yield { type: 'result', subtype: 'success', usage: {} };
    });
    s.mgr.start(start({ role: 'orchestrator', config: DEFAULT_AGENT_CONFIG.orchestrator }));
    expect((await s.finished).reply).toBeUndefined();
  });
});

describe('RunManager agents.yaml (HIVE-38)', () => {
  const done = async function* () {
    yield { type: 'result', subtype: 'success', usage: {} };
  };
  const withFile = (state: AgentsFileState, over: Partial<RunStart> = {}) => {
    const s = setup(done);
    const loadAgentsFile = vi.fn(async (_repo: string) => state);
    (s.deps as { loadAgentsFile?: unknown }).loadAgentsFile = loadAgentsFile;
    return { ...s, loadAgentsFile, run: () => s.mgr.start(start({ projectConfig: {}, systemPromptTemplate: 'base {{BASE}}', ...over })) };
  };

  it('merges default < file < project, rebuilds the prompt and reports the file', async () => {
    const s = withFile(
      { status: 'ok', config: { baseBranch: 'main', consultant: { model: 'opus', prompt: 'Datei', maxTurns: 3 } } },
      { projectConfig: { consultant: { model: 'sonnet', prompt: 'Projekt' } } },
    );
    s.run();
    await s.finished;
    expect(s.loadAgentsFile).toHaveBeenCalledWith('/work/hm');
    expect(s.seen.options).toMatchObject({ model: 'sonnet', maxTurns: 3, systemPrompt: 'base main\n\nProject rules:\nProjekt' });
    expect(s.request).toHaveBeenCalledWith('agents.file', { runId: 'r1', status: 'ok', config: expect.any(Object) }, 10_000);
  });

  it('HIVE-90: keeps the one-time approved commands of the ticket after the agents.yaml merge', async () => {
    const cmd = 'gh workflow run update-screenshots --ref x';
    let verdicts: string[] = [];
    const s = setup(async function* ({ options }) {
      const can = options.canUseTool as (n: string, i: object) => Promise<{ behavior: string }>;
      verdicts = [(await can('Bash', { command: cmd })).behavior, (await can('Bash', { command: 'gh pr merge' })).behavior];
      yield { type: 'result', subtype: 'success', usage: {} };
    });
    (s.deps as { loadAgentsFile?: unknown }).loadAgentsFile = vi.fn(async () => ({ status: 'missing' }));
    s.mgr.start(start({ role: 'developer', projectConfig: {}, onceCommands: [cmd] }));
    await s.finished;
    expect(verdicts).toEqual(['allow', 'deny']);
  });

  it('works without a file (only default + project) and keeps the prompt when there is no template', async () => {
    const s = withFile({ status: 'missing' }, { systemPromptTemplate: undefined, projectConfig: { consultant: { maxTurns: 7 } } });
    s.run();
    await s.finished;
    expect(s.seen.options).toMatchObject({ model: 'haiku', maxTurns: 7, systemPrompt: 'sys' });
  });

  it('does not start the run when the file is invalid and shows the message as error', async () => {
    const error = 'agents.yaml, Zeile 4: Feld „developer.maxTurns“ muss ein Wert vom Typ Zahl sein';
    const s = withFile({ status: 'invalid', error });
    s.run();
    const r = await s.finished;
    expect(r).toMatchObject({ status: 'failed', error });
    expect(s.seen.options).toBeUndefined();
    expect(s.deps.ensureWorktree).not.toHaveBeenCalled();
    expect(s.request).toHaveBeenCalledWith('agents.file', expect.objectContaining({ status: 'invalid', error }), 10_000);
  });

  it('uses a generic message for an invalid file without text and survives a failing report', async () => {
    const s = withFile({ status: 'invalid' });
    s.request.mockImplementation(async (m: string, p: unknown) => {
      if (m === 'agents.file') throw new Error('Tunnel weg');
      return { ok: true, ...(m === 'run.finished' ? {} : {}), p };
    });
    s.run();
    await vi.waitFor(() =>
      expect(s.request).toHaveBeenCalledWith('run.finished', expect.objectContaining({ status: 'failed', error: 'agents.yaml ist ungültig' })),
    );
  });

  it('reads the file before every run, never from a cache', async () => {
    const s = withFile({ status: 'missing' });
    s.run();
    await s.finished;
    s.mgr.start(start({ runId: 'r2', projectConfig: {} }));
    await vi.waitFor(() => expect(s.loadAgentsFile).toHaveBeenCalledTimes(2));
  });

  it('ignores the file when the run carries no project config (server runs)', async () => {
    const s = withFile({ status: 'invalid', error: 'x' });
    s.mgr.start(start());
    await s.finished;
    expect(s.loadAgentsFile).not.toHaveBeenCalled();
  });
});
