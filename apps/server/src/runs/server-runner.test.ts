import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_AGENT_CONFIG, type RunStart } from '@ab/shared';
import type { SdkLike } from '@ab/shared/runner';
import { ServerRunnerService } from './server-runner.service';

const TOKEN = 'sk-ant-oat01-' + 'Z'.repeat(40);

type Tool = {
  name: string;
  handler: (a: Record<string, unknown>) => Promise<{ content: { text: string }[]; isError?: boolean }>;
};

function setup(script: (tools: Record<string, Tool>) => AsyncGenerator<Record<string, unknown>>) {
  let tools: Record<string, Tool> = {};
  const sdk: SdkLike = {
    tool: (name, _d, _s, handler) => ({ name, handler }),
    createSdkMcpServer: (o) => {
      tools = Object.fromEntries((o.tools as Tool[]).map((t) => [t.name, t]));
      return {};
    },
    query: () => script(tools),
  };
  const dataDir = mkdtempSync(join(tmpdir(), 'hm-sr-'));
  const runner = new ServerRunnerService(
    { dataDir } as never,
    async () => sdk,
    { reveal: vi.fn(async () => TOKEN) } as never,
    { requeueServerRuns: vi.fn(async () => 0) } as never,
  );
  const finished: Record<string, unknown>[] = [];
  const done = new Promise<void>((resolve) => {
    runner.onRequest(async (_id, method, params) => {
      if (method === 'run.finished') {
        finished.push(params as Record<string, unknown>);
        resolve();
      }
      return { ok: true };
    });
  });
  return { runner, finished, done };
}

const start = (over: Partial<RunStart> = {}): RunStart => ({
  runId: 'r1',
  role: 'consultant',
  ticketKey: 'HM-1',
  config: DEFAULT_AGENT_CONFIG.consultant,
  baseBranch: 'dev',
  branch: 'HM-1-x',
  repoPath: '/srv/runs',
  systemPrompt: 'sys',
  prompt: 'p',
  ...over,
});

describe('ServerRunnerService', () => {
  it('has no git worktrees: a developer run fails without reaching the token', async () => {
    const { runner, finished, done } = setup(async function* () {
      yield { type: 'result', subtype: 'success', usage: {} };
    });
    await runner.start(start({ role: 'developer', config: DEFAULT_AGENT_CONFIG.developer }));
    await done;
    expect(finished[0]).toMatchObject({ status: 'failed', error: 'Server-Läufe arbeiten nicht in Git-Worktrees' });
    expect(JSON.stringify(finished)).not.toContain(TOKEN);
  });

  it('has no file access for attachments', async () => {
    const { runner, done } = setup(async function* (tools) {
      const r = await tools.attach_file!.handler({ path: 'shot.png' });
      expect(r.isError).toBe(true);
      yield { type: 'result', subtype: 'success', usage: {} };
    });
    await runner.start(start());
    await done;
  });

  it('rejects file reads from the runner deps', async () => {
    const { runner, done } = setup(async function* () {
      yield { type: 'result', subtype: 'success', usage: {} };
    });
    await runner.start(start());
    const managers = (runner as unknown as { managers: Map<string, { deps: { readFile: (p: string) => Promise<Buffer> } }> })
      .managers;
    const manager = [...managers.values()][0];
    if (manager) await expect(manager.deps.readFile('x')).rejects.toThrow('keinen Dateizugriff');
    await done;
  });

  it('forgets a run whose start is refused, and reports the work folder', async () => {
    const { runner } = setup(async function* () {});
    await expect(runner.start({ runId: 'r2' } as never)).rejects.toThrow();
    expect(runner.stop('r2')).toBe(false);
    expect(runner.workDir.endsWith('server-runs')).toBe(true);
    await runner.onModuleInit();
  });
});
