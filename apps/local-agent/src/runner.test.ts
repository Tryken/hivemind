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
});
