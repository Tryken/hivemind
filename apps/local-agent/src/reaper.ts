import { execFile, spawn, type ChildProcess } from 'node:child_process';

/**
 * HIVE-54: an agent's commands run as Claude → sh.exe → pnpm → node/vitest. When a run ends or is stopped,
 * Windows keeps the grandchildren alive (no process groups), and a few runs leave 100 node.exe behind.
 * The reaper remembers every descendant of a run's Claude process while it runs (periodic snapshots,
 * because orphans lose their parent link) and kills what is left when the run ends.
 */
export interface Proc {
  pid: number;
  ppid: number;
}

export interface ReaperDeps {
  /** all processes of the machine */
  list: () => Promise<Proc[]>;
  /** kill one process (and on Windows its tree) */
  kill: (pid: number) => Promise<void>;
  /** how often to snapshot while runs are active */
  intervalMs?: number;
  setInterval?: typeof setInterval;
  clearInterval?: typeof clearInterval;
}

export class ProcessReaper {
  private readonly runs = new Map<string, { root: number; seen: Set<number> }>();
  private timer: ReturnType<typeof setInterval> | undefined;

  constructor(private readonly d: ReaperDeps) {}

  /** a run's Claude process started */
  track(runId: string, pid: number): void {
    this.runs.set(runId, { root: pid, seen: new Set([pid]) });
    if (!this.timer) {
      const every = this.d.setInterval ?? setInterval;
      this.timer = every(() => void this.snapshot().catch(() => undefined), this.d.intervalMs ?? 5000);
      (this.timer as { unref?: () => void }).unref?.();
    }
  }

  /** adds every current descendant to its run */
  async snapshot(procs?: Proc[]): Promise<void> {
    if (!this.runs.size) return;
    const all = procs ?? (await this.d.list());
    const children = new Map<number, number[]>();
    for (const p of all) children.set(p.ppid, [...(children.get(p.ppid) ?? []), p.pid]);
    for (const run of this.runs.values()) {
      const queue = [...run.seen];
      while (queue.length) {
        for (const c of children.get(queue.shift()!) ?? []) {
          if (!run.seen.has(c)) {
            run.seen.add(c);
            queue.push(c);
          }
        }
      }
    }
  }

  /**
   * The run ended: kill what is left of it. A pid only counts if it still belongs to the tree: its parent is
   * one of the run's processes or gone (orphan). A reused pid under a living foreign parent stays alone.
   */
  async reap(runId: string): Promise<number> {
    const run = this.runs.get(runId);
    if (!run) return 0;
    const all = await this.d.list();
    await this.snapshot(all);
    this.runs.delete(runId);
    if (!this.runs.size) this.stop();
    const alive = new Map(all.map((p) => [p.pid, p.ppid]));
    const victims = [...run.seen].filter((pid) => {
      if (!alive.has(pid)) return false;
      if (pid === run.root) return true;
      const parent = alive.get(pid)!;
      return run.seen.has(parent) || !alive.has(parent);
    });
    for (const pid of victims) await this.d.kill(pid).catch(() => undefined);
    return victims.length;
  }

  /** app quits: clean up every run */
  async reapAll(): Promise<void> {
    for (const id of [...this.runs.keys()]) await this.reap(id);
  }

  get tracked(): number {
    return this.runs.size;
  }

  private stop(): void {
    (this.d.clearInterval ?? clearInterval)(this.timer);
    this.timer = undefined;
  }
}

/** Parses `pid ppid` lines (Windows PowerShell output or `ps -A -o pid=,ppid=`). */
export function parseProcs(out: string): Proc[] {
  return out
    .split(/\r?\n/)
    .map((l) => l.trim().split(/\s+/).map(Number))
    .filter((n) => n.length === 2 && n.every((x) => Number.isInteger(x) && x > 0))
    .map(([pid, ppid]) => ({ pid: pid!, ppid: ppid! }));
}

/* v8 ignore start -- thin OS adapters; the logic above is tested with fakes */
const run = (cmd: string, args: string[]) =>
  new Promise<string>((resolve, reject) =>
    execFile(cmd, args, { windowsHide: true, maxBuffer: 16 * 1024 * 1024 }, (err, out) => (err ? reject(err) : resolve(out))),
  );

export function osProcessList(platform = process.platform): () => Promise<Proc[]> {
  if (platform === 'win32')
    return async () =>
      parseProcs(
        await run('powershell.exe', [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId)" }',
        ]),
      );
  return async () => parseProcs(await run('ps', ['-A', '-o', 'pid=,ppid=']));
}

export function osKill(platform = process.platform): (pid: number) => Promise<void> {
  if (platform === 'win32') return async (pid) => void (await run('taskkill', ['/PID', String(pid), '/T', '/F']).catch(() => ''));
  return async (pid) => {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      /* already gone */
    }
  };
}

/** Spawns the Claude process for the SDK and registers it with the reaper. */
export function spawnTracked(
  reaper: ProcessReaper,
  options: { command: string; args: string[]; cwd?: string; env: Record<string, string | undefined>; signal: AbortSignal },
  runId: string,
): ChildProcess {
  const child = spawn(options.command, options.args, {
    cwd: options.cwd,
    env: options.env as NodeJS.ProcessEnv,
    stdio: ['pipe', 'pipe', 'ignore'], // stderr unread would fill up and block Claude
    windowsHide: true,
    signal: options.signal,
  });
  if (child.pid) reaper.track(runId, child.pid);
  return child;
}
/* v8 ignore stop */
