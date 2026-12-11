import { describe, expect, it, vi } from 'vitest';
import { parseProcs, ProcessReaper, type Proc } from './reaper';

const make = (procs: Proc[]) => {
  const killed: number[] = [];
  let tick: (() => void) | undefined;
  const reaper = new ProcessReaper({
    list: async () => procs,
    kill: async (pid) => void killed.push(pid),
    setInterval: ((fn: () => void) => ((tick = fn), { unref: () => undefined })) as unknown as typeof setInterval,
    clearInterval: vi.fn() as unknown as typeof clearInterval,
  });
  return { reaper, killed, tick: () => tick?.(), procs };
};

describe('ProcessReaper (HIVE-54)', () => {
  it('kills the whole tree of a run, including orphans seen earlier, and nothing else', async () => {
    // claude 10 → sh 11 → pnpm 12 → vitest workers 13, 14; foreign 50 → 51
    const procs: Proc[] = [
      { pid: 10, ppid: 1 },
      { pid: 11, ppid: 10 },
      { pid: 12, ppid: 11 },
      { pid: 13, ppid: 12 },
      { pid: 14, ppid: 12 },
      { pid: 50, ppid: 1 },
      { pid: 51, ppid: 50 },
    ];
    const t = make(procs);
    t.reaper.track('r1', 10);
    expect(t.reaper.tracked).toBe(1);
    await t.reaper.snapshot();
    // sh and pnpm end, the workers become orphans (parent gone)
    t.procs.splice(1, 2);
    expect(await t.reaper.reap('r1')).toBe(3);
    expect(t.killed.sort()).toEqual([10, 13, 14]);
    expect(t.reaper.tracked).toBe(0);
    expect(await t.reaper.reap('r1')).toBe(0);
  });

  it('leaves a reused pid under a living foreign parent alone', async () => {
    const procs: Proc[] = [
      { pid: 10, ppid: 1 },
      { pid: 11, ppid: 10 },
      { pid: 50, ppid: 1 },
    ];
    const t = make(procs);
    t.reaper.track('r1', 10);
    await t.reaper.snapshot();
    // 11 ended and its pid now belongs to a child of the foreign process 50
    t.procs[1] = { pid: 11, ppid: 50 };
    await t.reaper.reap('r1');
    expect(t.killed).toEqual([10]);
  });

  it('snapshots on the timer, skips work without runs, and reaps all runs on quit', async () => {
    const procs: Proc[] = [
      { pid: 10, ppid: 1 },
      { pid: 20, ppid: 1 },
      { pid: 21, ppid: 20 },
    ];
    const t = make(procs);
    await t.reaper.snapshot(); // nothing tracked: no-op
    t.reaper.track('a', 10);
    t.reaper.track('b', 20);
    t.tick();
    await t.reaper.reapAll();
    expect(t.killed.sort()).toEqual([10, 20, 21]);
  });

  it('ignores kill failures', async () => {
    const reaper = new ProcessReaper({
      list: async () => [{ pid: 10, ppid: 1 }],
      kill: async () => {
        throw new Error('access denied');
      },
      setInterval: (() => ({})) as unknown as typeof setInterval,
      clearInterval: (() => undefined) as unknown as typeof clearInterval,
    });
    reaper.track('r', 10);
    expect(await reaper.reap('r')).toBe(1);
  });

  it('parses pid/ppid lines from PowerShell and ps', () => {
    expect(parseProcs('  10 1\r\n11 10\n\nfoo bar\n0 0\n12\n')).toEqual([
      { pid: 10, ppid: 1 },
      { pid: 11, ppid: 10 },
    ]);
  });
});
