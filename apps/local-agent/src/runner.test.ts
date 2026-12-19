import { describe, expect, it, vi } from 'vitest';
import { RunManager } from './runner';
import { decide } from './permissions';

// The run loop and the permission policy are tested in packages/shared; here only the local wiring.
describe('local runner wiring', () => {
  it('exposes the policy and uses the local CodeGraph lookup by default', async () => {
    expect(decide).toBeTypeOf('function');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const request = vi.fn(async (_m: string, _p?: unknown) => ({ ok: true }));
    const finished = new Promise<void>((resolve) => {
      request.mockImplementation(async (m: string) => {
        if (m === 'run.finished') resolve();
        return { ok: true };
      });
    });
    let seen: Record<string, unknown> = {};
    const sdk = {
      tool: (name: string) => ({ name }),
      createSdkMcpServer: () => ({}),
      query: ({ options }: { options: Record<string, unknown> }) => {
        seen = options;
        return (async function* () {
          yield { type: 'result', subtype: 'success', usage: {} };
        })();
      },
    };
    const mgr = new RunManager({
      sdk: async () => sdk as never,
      request,
      ensureWorktree: vi.fn(),
      readFile: vi.fn(),
    });
    mgr.start({
      runId: 'r1',
      role: 'consultant',
      ticketKey: 'HM-1',
      config: { model: 'haiku', tools: [], commands: [], maxTurns: 1, prompt: '', autoMerge: false },
      baseBranch: 'dev',
      branch: 'b',
      repoPath: '/definitely/not/a/repo',
      systemPrompt: 's',
      prompt: 'p',
    });
    await finished;
    // no index in that folder: the local lookup ran, found nothing and the run went on without CodeGraph
    expect(Object.keys(seen.mcpServers as object)).toEqual(['board']);
    expect(request).toHaveBeenCalledWith('board.comment', { runId: 'r1', body: expect.stringContaining('CodeGraph') });
    warn.mockRestore();
  });

  // HIVE-254: the app merges origin/dev into the ticket branch before the reviewer starts
  describe('reviewer merge', () => {
    const run = async (merge: { status: 'up-to-date' } | { status: 'merged'; pushed: true } | { status: 'conflict'; files: string[] }) => {
      const calls: [string, unknown][] = [];
      let finishedResult: { status?: string } = {};
      let resolveDone!: () => void;
      const done = new Promise<void>((resolve) => (resolveDone = resolve));
      const request = async (m: string, p?: unknown) => {
        calls.push([m, p]);
        if (m === 'run.finished') {
          finishedResult = p as { status?: string };
          resolveDone();
        }
        return { ok: true };
      };
      const query = vi.fn(() =>
        (async function* () {
          yield { type: 'result', subtype: 'success', usage: {} };
        })(),
      );
      const sdk = { tool: (name: string) => ({ name }), createSdkMcpServer: () => ({}), query };
      const mgr = new RunManager({
        sdk: async () => sdk as never,
        request,
        ensureWorktree: async () => '/wt',
        mergeBase: async () => merge,
        codegraph: async () => ({ ok: true }) as never,
        readFile: vi.fn(),
      });
      mgr.start({
        runId: 'r1',
        role: 'reviewer',
        ticketKey: 'HM-1',
        config: { model: 'haiku', tools: [], commands: [], maxTurns: 1, prompt: '', autoMerge: false },
        baseBranch: 'dev',
        branch: 'HM-1-x',
        repoPath: '/r',
        systemPrompt: 's',
        prompt: 'p',
      });
      await done;
      return { calls, query, finishedResult };
    };

    it('returns the ticket to the developer on a code conflict and starts no agent', async () => {
      const { calls, query, finishedResult } = await run({ status: 'conflict', files: ['a.ts', 'b.ts'] });
      expect(query).not.toHaveBeenCalled();
      const comment = calls.find(([m]) => m === 'board.comment')![1] as { body: string };
      expect(comment.body).toContain('- a.ts\n- b.ts');
      expect(calls).toContainEqual(['board.move_status', { runId: 'r1', column: 'Bereit' }]);
      expect(finishedResult.status).toBe('done');
    });

    it('starts the screenshot workflow after a merge and then runs the reviewer', async () => {
      const { calls, query } = await run({ status: 'merged', pushed: true });
      expect(calls).toContainEqual(['ci.run_workflow', { runId: 'r1', name: 'Update screenshots', branch: 'HM-1-x' }]);
      expect(query).toHaveBeenCalled();
    });

    it('does not start a workflow when dev was already in', async () => {
      const { calls, query } = await run({ status: 'up-to-date' });
      expect(calls.some(([m]) => m === 'ci.run_workflow')).toBe(false);
      expect(query).toHaveBeenCalled();
    });
  });
});
