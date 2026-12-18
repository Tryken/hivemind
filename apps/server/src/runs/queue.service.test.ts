import { ConflictException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { MACHINE_OFFLINE_GRACE_MS, QueueService } from './queue.service';
import { adjustAgentTarget, AGENT_STEP_MS, dayKey, projectAgentTarget, resetAgentState } from '../board/board.service';

/** Edge cases the end-to-end test cannot provoke reliably (races, odd errors). */
function make(call: () => Promise<unknown>, claim: unknown = { id: 'r' }, budget: number | null = null) {
  const settings = { rows: [{ v: budget }] as object[], saved: [] as unknown[] };
  const db = {
    select: () => ({ from: async () => settings.rows }),
    insert: () => ({
      values: (v: unknown) => ({
        onConflictDoUpdate: async () => void settings.saved.push(v),
      }),
    }),
  };
  (db as Record<string, unknown>).delete = () => ({ where: async () => undefined });
  const runs = { claim: vi.fn(async () => claim), setStatus: vi.fn(async () => ({})) };
  const notifications = { create: vi.fn(async () => ({})) };
  const machines = { hub: { call: vi.fn(call) } };
  const serverRunner = { workDir: '/srv/runs', start: vi.fn(async () => undefined), stop: vi.fn() };
  const q = new QueueService(
    db as never,
    () => 0,
    runs as never,
    machines as never,
    {} as never,
    { emit: vi.fn(), subscribe: vi.fn() } as never,
    notifications as never,
    {} as never,
    serverRunner as never,
  );
  (q as unknown as { payload: () => Promise<object> }).payload = async () => ({});
  const dispatch = (
    q as unknown as { dispatch: (r: object, p: object, onServer?: boolean) => Promise<boolean> }
  ).dispatch.bind(q);
  return { q, runs, notifications, dispatch, serverRunner, settings };
}
const run = { id: 'r', ticketId: 't' };
const project = { machineId: 'm' };

describe('QueueService edge cases', () => {
  it('merges the project agent config only when it is valid', () => {
    const { q } = make(async () => undefined);
    const merge = (cfg: unknown) =>
      (q as unknown as { fileMerge: (p: object, r: string) => { projectConfig: object } }).fileMerge({ agentConfig: cfg }, 'developer').projectConfig;
    expect(merge(null)).toEqual({});
    expect(merge({ developer: { model: 'haiku' } })).toEqual({ developer: { model: 'haiku' } });
    expect(merge({ developer: 'kaputt' })).toEqual({});
  });

  it('ignores an invalid or missing project agent config when merging', () => {
    const { q } = make(async () => ({}));
    const merge = (q as unknown as { fileMerge: (p: object, r: string) => { projectConfig: object } }).fileMerge.bind(q);
    expect(merge({ agentConfig: { developer: { maxTurns: -5 } } }, 'developer').projectConfig).toEqual({});
    expect(merge({ agentConfig: null }, 'developer').projectConfig).toEqual({});
    expect(merge({ agentConfig: { developer: { model: 'haiku' } } }, 'developer').projectConfig).toMatchObject({ developer: { model: 'haiku' } });
  });

  it('skips a run another pass already claimed', async () => {
    const { dispatch, runs } = make(async () => ({}), null);
    expect(await dispatch(run, project)).toBe(false);
    expect(runs.setStatus).not.toHaveBeenCalled();
  });

  it('fails a run on a non-RPC error, also when the error is not an Error', async () => {
    const { dispatch, runs, notifications } = make(() => Promise.reject('kaputt'));
    expect(await dispatch(run, project)).toBe(false);
    expect(runs.setStatus).toHaveBeenCalledWith('r', 'failed', 'kaputt');
    expect(notifications.create).toHaveBeenCalledWith('failed', 'Agent konnte nicht starten: kaputt', 't');
  });

  it('starts a server run in-process, claims it without a machine and fails it when the token is unusable', async () => {
    const { dispatch, runs, serverRunner, notifications } = make(async () => ({}));
    expect(await dispatch(run, project, true)).toBe(true);
    expect(runs.claim).toHaveBeenCalledWith('r', null);
    expect(serverRunner.start).toHaveBeenCalled();

    serverRunner.start.mockRejectedValueOnce(new Error('Kein Claude-Token auf dem Server hinterlegt'));
    expect(await dispatch(run, project, true)).toBe(false);
    expect(runs.setStatus).toHaveBeenCalledWith('r', 'failed', 'Kein Claude-Token auf dem Server hinterlegt');
    expect(notifications.create).toHaveBeenCalledWith(
      'failed',
      'Agent konnte nicht starten: Kein Claude-Token auf dem Server hinterlegt',
      't',
    );
  });

  it('stops server runs in-process and machine runs through the tunnel', async () => {
    const { q, serverRunner } = make(async () => ({}));
    const hubCall = (q as unknown as { machines: { hub: { call: ReturnType<typeof vi.fn> } } }).machines.hub.call;
    await (q as unknown as { onEvent: (e: object) => Promise<void> }).onEvent({
      name: 'runs.cancel',
      data: {
        runs: [
          { id: 's1', machineId: null },
          { id: 'l1', machineId: 'm' },
        ],
      },
    });
    expect(serverRunner.stop).toHaveBeenCalledWith('s1');
    expect(hubCall).toHaveBeenCalledWith('m', 'run.stop', { runId: 'l1' }, 5_000);
  });

  it('moves a started developer ticket to "In Arbeit" only when needed', async () => {
    const { q, dispatch, runs } = make(async () => ({}));
    const board = {
      columnByName: vi.fn(async () => null as { id: string } | null),
      ticketByKey: vi.fn(async () => ({ ticket: { columnId: 'c-work' } })),
      moveTicket: vi.fn(async () => ({})),
    };
    (q as unknown as { board: typeof board }).board = board;
    (runs as unknown as { ticketKeyOf: () => Promise<string> }).ticketKeyOf = async () => 'HM-1';
    const dev = { ...run, role: 'developer', projectId: 'p' };
    expect(await dispatch(dev, project)).toBe(true); // board without such a column
    expect(board.ticketByKey).not.toHaveBeenCalled();
    board.columnByName.mockResolvedValue({ id: 'c-work' });
    expect(await dispatch(dev, project)).toBe(true); // already there
    expect(board.moveTicket).not.toHaveBeenCalled();
    board.ticketByKey.mockResolvedValue({ ticket: { columnId: 'c-ready' } });
    expect(await dispatch(dev, project)).toBe(true);
    expect(board.moveTicket).toHaveBeenCalledWith('HM-1', { columnId: 'c-work', position: 0 });
  });

  it('HIVE-77: uses the override of today, ignores an old one, and falls back to max', async () => {
    const runsStub = { queued: async () => [], countAllRunning: async () => 0 };
    const q = new QueueService({} as never, () => 0, runsStub as never, { hub: { isOnline: () => true } } as never, {} as never, { emit: vi.fn(), subscribe: vi.fn() } as never, { create: vi.fn(async () => ({})) } as never, {} as never, {} as never);
    const today = dayKey(new Date(0));
    const p = { machineId: 'm', repoPath: '/r', runLocation: 'local', paused: false, minParallelAgents: 1, maxParallelAgents: 4, overrideParallelAgents: null, overrideDay: null };
    const r = { status: 'queued', role: 'developer' } as never;
    expect(q.waitReason(r, p as never, 3)).toBe('startet gleich'); // no budget data: max
    const over = { ...p, overrideParallelAgents: 2, overrideDay: today } as never;
    expect(q.waitReason(r, over, 2)).toBe('Limit 2/2 erreicht');
    expect(q.waitReason(r, over, 1)).toBe('startet gleich');
    const stale = { ...p, overrideParallelAgents: 2, overrideDay: '1999-01-01' } as never;
    expect(q.waitReason(r, stale, 3)).toBe('startet gleich');
  });

  describe('HIVE-77: automatic count by daily budget', () => {
    const noon = new Date(2026, 5, 15, 12, 0).getTime();
    let clock = noon;
    const base = {
      id: 'p1', machineId: 'm', repoPath: '/r', runLocation: 'local', paused: false,
      minParallelAgents: 1, maxParallelAgents: 4, overrideParallelAgents: null, overrideDay: null, dailyTokenBudget: 1000,
    };
    function setup(project: object, tokens: number, running: number) {
      resetAgentState();
      clock = noon;
      const runs = {
        queued: vi.fn(async () => [{ id: 'r', projectId: 'p1', role: 'developer' }, { id: 'o', projectId: 'p1', role: 'orchestrator' }]),
        countRunning: vi.fn(async () => running),
        tokensSince: vi.fn(async () => tokens),
        claim: vi.fn(async () => null),
      };
      const q = new QueueService(
        { select: () => ({ from: () => ({ where: async () => [project] }) }) } as never,
        () => clock,
        runs as never,
        { hub: { isOnline: () => true, call: vi.fn() } } as never,
        {} as never,
        { emit: vi.fn(), subscribe: vi.fn() } as never,
        { create: vi.fn() } as never,
        {} as never,
        {} as never,
      );
      (q as unknown as { payload: () => Promise<object> }).payload = async () => ({});
      (q as unknown as { budgetLoaded: boolean }).budgetLoaded = true; // HIVE-65: no server settings in this stub
      return { q, runs };
    }
    /** started developer runs (the orchestrator run in the stub always starts and is not counted) */
    const claims = (runs: { claim: ReturnType<typeof vi.fn> }) => runs.claim.mock.calls.length - 1;

    it('steps down once per window when the budget burns faster than the day', async () => {
      const { q, runs } = setup(base, 900, 4);
      await q.tick(); // 4 -> 3, 4 running: nothing new starts (running agents are never stopped)
      expect(claims(runs)).toBe(0);
      expect(projectAgentTarget(base as never, new Date(clock)).count).toBe(3);
      expect(projectAgentTarget(base as never, new Date(clock)).throttleReason).toBe('gedrosselt: Tagesbudget zu 90 % verbraucht');
      clock += 60_000;
      await q.tick(); // inside the window: no further step
      expect(projectAgentTarget(base as never, new Date(clock)).count).toBe(3);
      clock += AGENT_STEP_MS;
      await q.tick();
      expect(projectAgentTarget(base as never, new Date(clock)).count).toBe(2);
    });

    it('starts only while below the current count', async () => {
      const { q, runs } = setup(base, 900, 2);
      await q.tick(); // limit 3, 2 running: starts one
      expect(claims(runs)).toBe(1);
    });

    it('steps up again with budget left and waiting runs', async () => {
      const { q, runs } = setup(base, 900, 4);
      await q.tick();
      runs.tokensSince.mockResolvedValue(100);
      clock += AGENT_STEP_MS;
      await q.tick();
      expect(projectAgentTarget(base as never, new Date(clock)).count).toBe(4);
    });

    it('starts over at max on a new day and drops the state without a budget', async () => {
      const { q } = setup(base, 900, 4);
      await q.tick();
      expect(projectAgentTarget(base as never, new Date(clock)).count).toBe(3);
      expect(projectAgentTarget(base as never, new Date(clock + 86_400_000)).count).toBe(4);
      expect(adjustAgentTarget({ ...base, dailyTokenBudget: null } as never, new Date(clock), 0, 0).count).toBe(4);
      expect(projectAgentTarget(base as never, new Date(clock)).count).toBe(4);
    });

    it('keeps max without a budget and ignores token data under an override', async () => {
      const none = setup({ ...base, dailyTokenBudget: null }, 900, 3);
      await none.q.tick();
      expect(claims(none.runs)).toBe(1);
      expect(none.runs.tokensSince).not.toHaveBeenCalled();
      const over = setup({ ...base, overrideParallelAgents: 2, overrideDay: dayKey(new Date(noon)) }, 900, 2);
      await over.q.tick();
      expect(claims(over.runs)).toBe(0);
      expect(over.runs.tokensSince).not.toHaveBeenCalled();
    });
  });

  describe('HIVE-76: column limit and reserved review slot', () => {
    const proj = {
      id: 'p1', machineId: 'm', repoPath: '/r', runLocation: 'local', paused: false, reserveReviewSlot: false,
      minParallelAgents: 1, maxParallelAgents: 3, overrideParallelAgents: null, overrideDay: null, dailyTokenBudget: null,
    };
    function setup(opts: { project?: object; colLimit: number | null; queued: string[]; running?: number; roleRunning?: number; byRole?: Record<string, number>; nonReview?: number; claimOk?: boolean }) {
      resetAgentState();
      const runs = {
        queued: vi.fn(async () => opts.queued.map((role, i) => ({ id: `r${i}`, projectId: 'p1', role, ticketId: 't' }))),
        countRunning: vi.fn(async () => opts.running ?? 0),
        countRunningRole: vi.fn(async (_p: string, r: string) => opts.byRole?.[r] ?? opts.roleRunning ?? 0),
        countRunningNonReview: vi.fn(async () => opts.nonReview ?? 0),
        tokensSince: vi.fn(async () => 0),
        claim: vi.fn(async () => (opts.claimOk ? { id: 'x' } : null)),
      };
      const project = { ...proj, ...opts.project };
      const q = new QueueService(
        { select: () => ({ from: () => Object.assign(Promise.resolve([]), { where: async () => [{ ...project, limit: opts.colLimit }] }) }) } as never,
        () => Date.now(),
        runs as never,
        { hub: { isOnline: () => true, call: vi.fn() } } as never,
        { isForceStart: vi.fn(async () => false), openBlockerKeys: vi.fn(async () => []), fileLockKeys: vi.fn(async () => []) } as never,
        { emit: vi.fn(), subscribe: vi.fn() } as never,
        { create: vi.fn() } as never,
        {} as never,
        {} as never,
      );
      (q as unknown as { payload: () => Promise<object> }).payload = async () => ({});
      return { q, runs };
    }

    it('holds a run back once its role fills the column limit', async () => {
      const { q, runs } = setup({ colLimit: 1, queued: ['consultant'], roleRunning: 1 });
      await q.tick();
      expect(runs.claim).not.toHaveBeenCalled();
    });

    it('starts a run below the column limit and ignores columns without limit', async () => {
      const below = setup({ colLimit: 2, queued: ['consultant'], roleRunning: 1 });
      await below.q.tick();
      expect(below.runs.claim).toHaveBeenCalledTimes(1);
      const none = setup({ colLimit: null, queued: ['consultant'], roleRunning: 5 });
      await none.q.tick();
      expect(none.runs.countRunningRole).not.toHaveBeenCalled();
      expect(none.runs.claim).toHaveBeenCalledTimes(1);
    });

    it('counts started runs against the column limit within one pass', async () => {
      const { q, runs } = setup({ colLimit: 1, queued: ['reviewer', 'reviewer'], claimOk: true });
      await q.tick();
      expect(runs.claim).toHaveBeenCalledTimes(1);
    });

    it('keeps the project limit as the upper bound over the column limit', async () => {
      const { q, runs } = setup({ colLimit: 8, queued: ['reviewer'], running: 3 });
      await q.tick();
      expect(runs.claim).not.toHaveBeenCalled();
    });

    it('reserves one slot for reviews: others stop one slot early, reviewers do not', async () => {
      const reserve = { reserveReviewSlot: true };
      const dev = setup({ project: reserve, colLimit: null, queued: ['developer'], running: 2, nonReview: 2 });
      await dev.q.tick();
      expect(dev.runs.claim).not.toHaveBeenCalled();
      const rev = setup({ project: reserve, colLimit: null, queued: ['reviewer'], running: 2, nonReview: 2 });
      await rev.q.tick();
      expect(rev.runs.claim).toHaveBeenCalledTimes(1);
    });

    it('combines reserved slot and column limit, counting started non-review runs', async () => {
      const reserve = { reserveReviewSlot: true };
      const a = setup({ project: reserve, colLimit: 1, queued: ['consultant', 'consultant'], running: 0, nonReview: 0, roleRunning: 0, claimOk: true });
      await a.q.tick();
      expect(a.runs.claim).toHaveBeenCalledTimes(1); // second one: column limit 1 reached
      const b = setup({ project: reserve, colLimit: 1, queued: ['consultant'], running: 1, nonReview: 1, roleRunning: 1 });
      await b.q.tick();
      expect(b.runs.claim).not.toHaveBeenCalled();
    });
  });

  describe('HIVE-209: reserved and maximum slots per role', () => {
    const proj = {
      id: 'p1', machineId: 'm', repoPath: '/r', runLocation: 'local', paused: false, reserveReviewSlot: false,
      minParallelAgents: 3, maxParallelAgents: 3, overrideParallelAgents: null, overrideDay: null, dailyTokenBudget: null,
    };
    function setup(agentConfig: object | null, queued: string[], byRole: Record<string, number>) {
      resetAgentState();
      const running = Object.values(byRole).reduce((a, b) => a + b, 0);
      const runs = {
        queued: vi.fn(async () => queued.map((role, i) => ({ id: `r${i}`, projectId: 'p1', role, ticketId: 't' }))),
        countRunning: vi.fn(async () => running),
        countRunningRole: vi.fn(async (_p: string, r: string) => byRole[r] ?? 0),
        countRunningNonReview: vi.fn(async () => 0),
        tokensSince: vi.fn(async () => 0),
        claim: vi.fn(async () => null),
      };
      const q = new QueueService(
        { select: () => ({ from: () => Object.assign(Promise.resolve([]), { where: async () => [{ ...proj, agentConfig, limit: null }] }) }) } as never,
        () => Date.now(),
        runs as never,
        { hub: { isOnline: () => true, call: vi.fn() } } as never,
        { isForceStart: vi.fn(async () => false), openBlockerKeys: vi.fn(async () => []), fileLockKeys: vi.fn(async () => []) } as never,
        { emit: vi.fn(), subscribe: vi.fn() } as never,
        { create: vi.fn() } as never,
        {} as never,
        {} as never,
      );
      (q as unknown as { payload: () => Promise<object> }).payload = async () => ({});
      return { q, runs };
    }

    it('keeps a reserved slot free for its role', async () => {
      const cfg = { reviewer: { reservedSlots: 1 } };
      const dev = setup(cfg, ['developer'], { developer: 2 });
      await dev.q.tick();
      expect(dev.runs.claim).not.toHaveBeenCalled();
      const rev = setup(cfg, ['reviewer'], { developer: 2 });
      await rev.q.tick();
      expect(rev.runs.claim).toHaveBeenCalledTimes(1);
    });

    it('never lets a role exceed its maximum', async () => {
      const capped = setup({ developer: { maxSlots: 1 } }, ['developer'], { developer: 1 });
      await capped.q.tick();
      expect(capped.runs.claim).not.toHaveBeenCalled();
    });

    it('queue honours reservations: the pool is free for others when the reservation is used', async () => {
      const cfg = { reviewer: { reservedSlots: 1 } };
      const ok = setup(cfg, ['developer'], { developer: 1, reviewer: 1 });
      await ok.q.tick();
      expect(ok.runs.claim).toHaveBeenCalledTimes(1);
    });

    it('regression: without reservations the pool is shared as before', async () => {
      const r = setup(null, ['developer'], { developer: 2 });
      await r.q.tick();
      expect(r.runs.claim).toHaveBeenCalledTimes(1);
      expect(r.runs.countRunningRole).not.toHaveBeenCalled();
    });
  });

  it('explains why a queued run waits', async () => {
    const online = vi.fn(() => true);
    const runsStub = { queued: async () => [], countAllRunning: async () => 0 };
    const q = new QueueService({ select: () => ({ from: async () => [] }) } as never, () => 0, runsStub as never, { hub: { isOnline: online } } as never, {} as never, { emit: vi.fn(), subscribe: vi.fn() } as never, { create: vi.fn(async () => ({})) } as never, {} as never, {} as never);
    const p = { machineId: 'm', repoPath: '/r', runLocation: 'local', paused: false, maxParallelAgents: 2 } as never;
    const r = (over: object = {}) => ({ status: 'queued', role: 'developer', ...over }) as never;
    expect(q.waitReason(r({ status: 'running' }), p, 0)).toBeNull();
    expect(q.waitReason(r(), p, 0)).toBe('startet gleich');
    expect(q.waitReason(r(), p, 2)).toBe('Limit 2/2 erreicht');
    expect(q.waitReason(r(), { ...(p as object), paused: true } as never, 0)).toBe('Projekt pausiert');
    expect(q.waitReason(r({ role: 'orchestrator' }), { ...(p as object), paused: true } as never, 9)).toBe('startet gleich');
    expect(q.waitReason(r(), { ...(p as object), repoPath: null } as never, 0)).toMatch(/Kein Rechner/);
    // server runs need no machine
    expect(q.waitReason(r({ role: 'consultant' }), { ...(p as object), runLocation: 'server', machineId: null } as never, 0)).toBe('startet gleich');
    online.mockReturnValue(false);
    expect(q.waitReason(r(), p, 0)).toBe('Rechner offline');
    await q.pause(3_600_000, 'limit');
    expect(q.waitReason(r(), p, 0)).toMatch(/^5h-Limit, weiter um \d\d:\d\d$/);
    await q.pause(null, 'update');
    expect(q.waitReason(r(), p, 0)).toMatch(/Server-Update/);
  });

  it('skips queued runs whose project is gone', async () => {
    const { q, runs } = make(async () => ({}));
    (runs as unknown as { queued: () => Promise<object[]> }).queued = async () => [{ projectId: 'weg' }];
    (q as unknown as { budgetLoaded: boolean }).budgetLoaded = true;
    (q as unknown as { db: object }).db = { select: () => ({ from: () => ({ where: async () => [] }) }) };
    await q.tick();
    expect(runs.claim).not.toHaveBeenCalled();
  });

  it('takes a valid project agentConfig and ignores an invalid one', () => {
    const { q } = make(async () => ({}));
    const fileMerge = (q as unknown as { fileMerge: (p: object, r: string) => { projectConfig: object } }).fileMerge.bind(q);
    expect(fileMerge({ agentConfig: { baseBranch: 'main' } }, 'developer').projectConfig).toEqual({ baseBranch: 'main' });
    expect(fileMerge({ agentConfig: { baseBranch: 5 } }, 'developer').projectConfig).toEqual({});
    expect(fileMerge({ agentConfig: null }, 'developer').projectConfig).toEqual({});
  });

  it('hands over nothing for runs without a ticket', async () => {
    const { q } = make(async () => ({}));
    await expect(q.handOver({ ticketId: null } as never)).resolves.toBeUndefined();
  });

  describe('ticket.entered guard', () => {
    /** Column lookup comes first, ticket lookup second. */
    function enter(col: object | undefined, ticket: object | undefined, enqueued = true) {
      const { q, runs } = make(async () => ({}));
      const enqueue = vi.fn(async () => enqueued);
      (runs as unknown as { enqueue: unknown }).enqueue = enqueue;
      const rows = [col ? [col] : [], ticket ? [ticket] : []];
      let n = 0;
      (q as unknown as { db: object }).db = { select: () => ({ from: () => ({ where: async () => rows[n++] ?? [] }) }) };
      const tick = vi.spyOn(q, 'tick').mockResolvedValue(undefined as never);
      const fire = () =>
        (q as unknown as { onEvent: (e: object) => Promise<void> }).onEvent({
          name: 'ticket.entered',
          data: { ticketId: 't', columnId: 'c1' },
        });
      return { fire, enqueue, tick };
    }
    const trigger = { triggerRole: 'developer' };

    it('enqueues when the ticket is still in the trigger column', async () => {
      const { fire, enqueue, tick } = enter(trigger, { columnId: 'c1', archivedAt: null });
      await fire();
      expect(enqueue).toHaveBeenCalledWith('t', 'developer');
      expect(tick).toHaveBeenCalled();
    });

    it('does not tick when nothing was enqueued', async () => {
      const { fire, tick } = enter(trigger, { columnId: 'c1', archivedAt: null }, false);
      await fire();
      expect(tick).not.toHaveBeenCalled();
    });

    it('never queues a ticket entering a backlog column, even with a trigger role (HIVE-131)', async () => {
      const { fire, enqueue, tick } = enter({ kind: 'backlog', triggerRole: 'developer' }, { columnId: 'c1', archivedAt: null });
      await fire();
      expect(enqueue).not.toHaveBeenCalled();
      expect(tick).not.toHaveBeenCalled();
    });

    it('ignores columns without trigger role', async () => {
      const { fire, enqueue } = enter({ triggerRole: null }, { columnId: 'c1', archivedAt: null });
      await fire();
      expect(enqueue).not.toHaveBeenCalled();
    });

    it('ignores a stale event when the ticket moved on', async () => {
      const { fire, enqueue } = enter(trigger, { columnId: 'c2', archivedAt: null });
      await fire();
      expect(enqueue).not.toHaveBeenCalled();
    });

    it('ignores an archived ticket', async () => {
      const { fire, enqueue } = enter(trigger, { columnId: 'c1', archivedAt: new Date() });
      await fire();
      expect(enqueue).not.toHaveBeenCalled();
    });

    it('ignores a deleted ticket', async () => {
      const { fire, enqueue } = enter(trigger, undefined);
      await fire();
      expect(enqueue).not.toHaveBeenCalled();
    });

    it('starts nobody for an umbrella ticket in a developer column', async () => {
      const { fire, enqueue, tick } = enter(trigger, { columnId: 'c1', archivedAt: null });
      enqueue.mockRejectedValueOnce(new ConflictException('Klammerticket'));
      await expect(fire()).resolves.toBeUndefined();
      expect(tick).not.toHaveBeenCalled();
    });

    it('rethrows other enqueue errors', async () => {
      const { fire, enqueue } = enter(trigger, { columnId: 'c1', archivedAt: null });
      enqueue.mockRejectedValueOnce(new Error('kaputt'));
      await expect(fire()).rejects.toThrow('kaputt');
    });
  });

  describe('handOver follow-up', () => {
    function hand(role: string) {
      const { q, runs } = make(async () => ({}));
      const enqueue = vi.fn(async () => true);
      (runs as unknown as { enqueue: unknown }).enqueue = enqueue;
      const rows = [[{ columnId: 'c1' }], [{ triggerRole: role }]];
      let n = 0;
      (q as unknown as { db: object }).db = { select: () => ({ from: () => ({ where: async () => rows[n++] ?? [] }) }) };
      return { q, enqueue };
    }

    it('queues the next role', async () => {
      const { q, enqueue } = hand('developer');
      await q.handOver({ ticketId: 't', role: 'consultant' } as never);
      expect(enqueue).toHaveBeenCalledWith('t', 'developer');
    });

    it('queues nobody while the ticket waits for CI', async () => {
      const { q, runs } = make(async () => ({}));
      const enqueue = vi.fn(async () => true);
      (runs as unknown as { enqueue: unknown }).enqueue = enqueue;
      (q as unknown as { db: object }).db = {
        select: () => ({ from: () => ({ where: async () => [{ columnId: 'c1', ciWaitStartedAt: new Date() }] }) }),
      };
      await q.handOver({ ticketId: 't', role: 'developer' } as never);
      expect(enqueue).not.toHaveBeenCalled();
    });

    it('ignores a umbrella ticket without error', async () => {
      const { q, enqueue } = hand('developer');
      enqueue.mockRejectedValueOnce(new ConflictException('Klammerticket'));
      await expect(q.handOver({ ticketId: 't', role: 'consultant' } as never)).resolves.toBeUndefined();
    });

    it('rethrows other errors', async () => {
      const { q, enqueue } = hand('developer');
      enqueue.mockRejectedValueOnce(new Error('kaputt'));
      await expect(q.handOver({ ticketId: 't', role: 'consultant' } as never)).rejects.toThrow('kaputt');
    });
  });

  it('pauses for an update without end, notifies once, dispatches nothing and can resume', async () => {
    const { q, runs, notifications } = make(async () => ({}));
    const r = runs as unknown as Record<string, unknown>;
    r.queued = vi.fn(async () => []);
    r.countAllRunning = vi.fn(async () => 0);
    await q.pause(null, 'update');
    await q.pause(null, 'update'); // second call is a no-op
    expect(notifications.create).toHaveBeenCalledTimes(1);
    expect(notifications.create).toHaveBeenCalledWith('limit', 'Warteschlange pausiert für das Server-Update', null);
    expect(await q.state()).toEqual({ pausedUntil: null, pausedReason: 'update', running: 0, queued: 0, windows: {}, windowsUpdatedAt: null, usageNote: null, weeklyBudget: null, daily: null });
    const before = (r.queued as ReturnType<typeof vi.fn>).mock.calls.length;
    await q.tick();
    expect(r.queued).toHaveBeenCalledTimes(before); // the pass returned early, no run was looked at
    await q.resumeFromUpdate();
    await q.resumeFromUpdate(); // idempotent
    expect((await q.state()).pausedReason).toBeNull();
  });

  it('keeps the limit pause as it was: end time, limit text, reason limit', async () => {
    const { q, runs, notifications } = make(async () => ({}));
    const r = runs as unknown as Record<string, unknown>;
    r.queued = vi.fn(async () => []);
    r.countAllRunning = vi.fn(async () => 0);
    await q.pause(3_600_000, 'limit');
    expect(notifications.create).toHaveBeenCalledWith('limit', expect.stringContaining('5-Stunden-Limit erreicht'), null);
    expect(await q.state()).toMatchObject({ pausedUntil: new Date(3_600_000).toISOString(), pausedReason: 'limit' });
    await q.pause(1000, 'limit'); // an earlier end does not shorten it
    expect(notifications.create).toHaveBeenCalledTimes(1);
  });

  it('pauses a limit without known end for at least a minute', async () => {
    const { q, runs } = make(async () => ({}));
    const r = runs as unknown as Record<string, unknown>;
    r.queued = vi.fn(async () => []);
    r.countAllRunning = vi.fn(async () => 0);
    await q.pause(null, 'limit');
    const state = await q.state();
    expect(state.pausedReason).toBe('limit');
    expect(Date.parse(state.pausedUntil!)).toBeGreaterThan(0);
  });

  describe('weekly window and budget (HIVE-65)', () => {
    const stub = (runs: unknown) => {
      const r = runs as Record<string, unknown>;
      r.queued = vi.fn(async () => []);
      r.countAllRunning = vi.fn(async () => 0);
    };
    const week = (utilization: number, resetsAt: number | null = 7_200_000) => ({ seven_day: { utilization, resetsAt } });

    it('pauses until the weekly reset with reason weekly and explains it', async () => {
      const { q, runs, notifications } = make(async () => ({}));
      stub(runs);
      await q.pause(7_200_000, 'weekly');
      expect(notifications.create).toHaveBeenCalledWith('limit', expect.stringMatching(/^Wochenlimit erreicht/), null);
      expect(await q.state()).toMatchObject({ pausedUntil: new Date(7_200_000).toISOString(), pausedReason: 'weekly' });
      const p = { machineId: 'm', repoPath: '/r', runLocation: 'local', paused: false, maxParallelAgents: 2 } as never;
      expect(q.waitReason({ status: 'queued', role: 'developer' } as never, p, 0)).toMatch(/^Wochenlimit, weiter um/);
    });

    it('stores reported windows, merges partial reports and ignores unchanged ones', async () => {
      const { q, runs } = make(async () => ({}));
      stub(runs);
      await q.reportWindows({ five_hour: { utilization: 42, resetsAt: 1 } });
      await q.reportWindows(week(63));
      await q.reportWindows(week(63)); // unchanged
      expect((await q.state()).windows).toEqual({ five_hour: { utilization: 42, resetsAt: 1 }, ...week(63) });
      expect((await q.state()).pausedReason).toBeNull(); // no budget, no pause
    });

    it('sets, keeps and clears the usage note (HIVE-87)', async () => {
      const { q, runs } = make(async () => ({}));
      stub(runs);
      const published = vi.spyOn(q as never, 'publishState' as never);
      await q.reportWindows({}, 'Nutzung nicht abrufbar');
      expect((await q.state()).usageNote).toBe('Nutzung nicht abrufbar');
      expect(published).toHaveBeenCalledTimes(1);
      await q.reportWindows({}); // no new note: kept
      expect((await q.state()).usageNote).toBe('Nutzung nicht abrufbar');
      expect(published).toHaveBeenCalledTimes(1); // unchanged: no publish
      // a run's rate_limit_event (utilization unknown) keeps the hint
      await q.reportWindows({ five_hour: { utilization: null, resetsAt: 1 } });
      expect((await q.state()).usageNote).toBe('Nutzung nicht abrufbar');
      await q.reportWindows(week(10), 'ignored'); // known windows clear it
      expect((await q.state()).usageNote).toBeNull();
    });

    it('keeps a known utilization when a later report has an unknown one (HIVE-79)', async () => {
      const { q, runs } = make(async () => ({}), { id: 'r' }, 70);
      stub(runs);
      await q.reportWindows(week(40));
      await q.reportWindows({ seven_day: { utilization: null, resetsAt: 9 } });
      expect((await q.state()).windows?.seven_day).toEqual({ utilization: 40, resetsAt: 9 });
      await q.reportWindows({ five_hour: { utilization: null, resetsAt: 5 } });
      expect((await q.state()).windows?.five_hour).toEqual({ utilization: null, resetsAt: 5 });
      expect((await q.state()).pausedReason).toBeNull(); // unknown never drives the budget
    });

    it('keeps the known reset time when the unknown report has none, and ignores an unknown week alone (HIVE-79)', async () => {
      const { q, runs } = make(async () => ({}), { id: 'r' }, 70);
      stub(runs);
      await q.reportWindows({ seven_day: { utilization: null, resetsAt: null } });
      expect((await q.state()).pausedReason).toBeNull();
      expect((await q.state()).daily).toBeNull();
      await q.reportWindows(week(40, 8));
      await q.reportWindows({ seven_day: { utilization: null, resetsAt: null } });
      expect((await q.state()).windows?.seven_day).toEqual({ utilization: 40, resetsAt: 8 });
    });

    it('drops an implausible weekly value before the reset and keeps the last credible one (HIVE-227)', async () => {
      const { q, runs, notifications } = make(async () => ({}), { id: 'r' }, 80);
      stub(runs);
      await q.reportWindows(week(75));
      await q.reportWindows(week(1));
      let s = await q.state();
      expect(s.windows?.seven_day?.utilization).toBe(75);
      expect(s.usageNote).toContain('1 %');
      expect(s.daily?.base).toBe(75);
      expect(notifications.create).toHaveBeenCalledWith('limit', expect.stringContaining('unplausibel'), null);
      await q.reportWindows({ five_hour: { utilization: 3, resetsAt: 1 } }); // seven_day missing
      s = await q.state();
      expect(s.windows?.seven_day?.utilization).toBe(75);
      await q.reportWindows(week(75));
      expect((await q.state()).windows?.seven_day?.utilization).toBe(75);
      await q.reportWindows(week(82));
      expect((await q.state()).pausedReason).toBe('budget');
    });

    it('accepts a lower weekly value after the week turned over (HIVE-227)', async () => {
      const { q, runs } = make(async () => ({}), { id: 'r' }, 80);
      stub(runs);
      await q.reportWindows(week(75));
      await q.reportWindows(week(2, 7_200_000 + 7 * 86_400_000));
      expect((await q.state()).windows?.seven_day?.utilization).toBe(2);
    });

    it('pauses agents once the weekly budget is reached, notifies once and lets nothing start', async () => {
      const { q, runs, notifications } = make(async () => ({}), { id: 'r' }, 70);
      stub(runs);
      await q.reportWindows(week(69));
      expect((await q.state()).pausedReason).toBeNull();
      await q.reportWindows(week(71));
      await q.reportWindows(week(75));
      expect(notifications.create).toHaveBeenCalledTimes(1);
      expect(notifications.create).toHaveBeenCalledWith('limit', expect.stringContaining('Wochenbudget'), null);
      expect(await q.state()).toMatchObject({ pausedReason: 'budget', pausedUntil: new Date(7_200_000).toISOString(), weeklyBudget: 70 });
      const p = { machineId: 'm', repoPath: '/r', runLocation: 'local', paused: false, maxParallelAgents: 2 } as never;
      expect(q.waitReason({ status: 'queued', role: 'developer' } as never, p, 0)).toBe('Wochenbudget (70 %) erreicht');
      const before = (runs as unknown as { queued: ReturnType<typeof vi.fn> }).queued.mock.calls.length;
      await q.tick();
      expect((runs as unknown as { queued: ReturnType<typeof vi.fn> }).queued).toHaveBeenCalledTimes(before);
      // week drops below the budget again: pause ends, notification re-arms
      await q.reportWindows(week(10, 7_200_000 + 7 * 86_400_000));
      expect((await q.state()).pausedReason).toBeNull();
      await q.reportWindows(week(80));
      expect(notifications.create).toHaveBeenCalledTimes(2);
    });

    it('holds for a minute when the reset time is unknown and ignores a window that already turned over', async () => {
      const { q, runs } = make(async () => ({}), { id: 'r' }, 50);
      stub(runs);
      await q.reportWindows(week(90, null));
      expect(Date.parse((await q.state()).pausedUntil!)).toBe(60_000);
      await q.reportWindows(week(90, 0)); // reset is in the past (clock = 0)
      expect((await q.state()).pausedReason).toBeNull();
    });

    it('saves the budget, switches it on and off', async () => {
      const { q, runs, settings } = make(async () => ({}));
      stub(runs);
      await q.reportWindows(week(90));
      expect(await q.weeklyBudget()).toBeNull();
      expect((await q.setWeeklyBudget(80)).pausedReason).toBe('budget');
      expect(settings.saved.filter((x) => (x as { key?: string }).key !== 'usage_windows')[0]).toEqual({ id: 1, weeklyBudget: 80 });
      expect((await q.setWeeklyBudget(null)).pausedReason).toBeNull();
    });
  });

  describe('daily budget (HIVE-65)', () => {
    const DAY = 86_400_000;
    const stub = (runs: unknown) => {
      const r = runs as Record<string, unknown>;
      r.queued = vi.fn(async () => []);
      r.countAllRunning = vi.fn(async () => 0);
    };
    const week = (utilization: number, resetsAt: number | null = 2 * DAY) => ({ seven_day: { utilization, resetsAt } });
    const midnight = (ms: number) => {
      const d = new Date(ms);
      d.setHours(24, 0, 0, 0);
      return d.getTime();
    };
    const p = { machineId: 'm', repoPath: '/r', runLocation: 'local', paused: false, maxParallelAgents: 2 } as never;
    const setup = (cap: number | null = 80) => {
      const m = make(async () => ({}), { id: 'r' }, cap);
      stub(m.runs);
      return m;
    };

    it('computes (cap − total) ÷ days to reset, pauses until midnight once used up, resumes the next day', async () => {
      const { q, runs, notifications } = setup();
      await q.reportWindows(week(60));
      expect((await q.state()).daily).toEqual({ enabled: true, allowance: 10, used: 0, base: 60, override: null, raisedBy: null });
      await q.reportWindows(week(65));
      expect((await q.state()).pausedReason).toBeNull();
      await q.reportWindows(week(70));
      await q.reportWindows(week(71));
      expect(notifications.create).toHaveBeenCalledTimes(1);
      expect(notifications.create).toHaveBeenCalledWith('limit', expect.stringContaining('Tagesbudget erreicht'), null);
      expect(await q.state()).toMatchObject({ pausedReason: 'daily', pausedUntil: new Date(midnight(0)).toISOString() });
      expect(q.waitReason({ status: 'queued', role: 'developer' } as never, p, 0)).toBe('Tagesbudget erreicht, weiter ab 00:00');
      const queued = (runs as unknown as { queued: ReturnType<typeof vi.fn> }).queued;
      const before = queued.mock.calls.length;
      await q.tick();
      expect(queued).toHaveBeenCalledTimes(before);
      // next day: new baseline 71, allowance (80 − 71) ÷ 1 day left
      (q as unknown as { now: () => number }).now = () => DAY + 1;
      expect(await q.state()).toMatchObject({ pausedReason: null, daily: { base: 71, used: 0 } });
      await q.tick();
      expect(queued.mock.calls.length).toBeGreaterThan(before);
    });

    it('lets the weekly cap win over the daily pause and spreads over 7 days without reset time', async () => {
      const { q, notifications } = setup(70);
      await q.reportWindows(week(20, null));
      expect((await q.state()).daily?.allowance).toBeCloseTo(50 / 7);
      await q.reportWindows(week(75, null));
      expect((await q.state()).pausedReason).toBe('budget');
      expect(notifications.create).toHaveBeenCalledTimes(1);
    });

    it('starts a fresh baseline when the week turned over and never goes below zero', async () => {
      const { q } = setup(50);
      await q.reportWindows(week(60));
      expect((await q.state()).daily).toMatchObject({ allowance: 0, base: 60 });
      await q.reportWindows(week(5, 7_200_000 + 7 * 86_400_000));
      expect((await q.state()).daily).toMatchObject({ base: 5 });
    });

    it('overrides: today off, raise, reset, disable and enable are noted in the history', async () => {
      const { q, notifications } = setup();
      expect((await q.dailyOverride({ action: 'today_off' })).daily).toBeNull(); // nothing known yet
      await q.reportWindows(week(60));
      await q.reportWindows(week(70)); // used 10 of 10
      expect((await q.state()).pausedReason).toBe('daily');
      expect((await q.dailyOverride({ action: 'today_off' })).pausedReason).toBeNull();
      expect(notifications.create).toHaveBeenCalledWith('limit', 'Tagesbudget für heute ausgeschaltet', null);
      expect((await q.state()).daily?.override).toBe('off');
      expect((await q.dailyOverride({ action: 'raise', percent: 5 })).pausedReason).toBeNull();
      expect(notifications.create).toHaveBeenCalledWith('limit', 'Tagesbudget für heute um 5 % angehoben', null);
      await q.reportWindows(week(76)); // 16 ≥ 15
      expect((await q.state()).pausedReason).toBe('daily');
      expect((await q.dailyOverride({ action: 'reset' })).daily).toMatchObject({ override: null, raisedBy: null });
      expect((await q.dailyOverride({ action: 'disable' })).pausedReason).toBeNull();
      expect(notifications.create).toHaveBeenCalledWith('limit', 'Tagesbudget ausgeschaltet', null);
      expect((await q.state()).daily?.enabled).toBe(false);
      expect((await q.dailyOverride({ action: 'enable' })).pausedReason).toBe('daily');
      expect(notifications.create).toHaveBeenCalledWith('limit', 'Tagesbudget eingeschaltet', null);
    });

    it('an override of today ends with the day', async () => {
      const { q } = setup();
      await q.reportWindows(week(60));
      await q.dailyOverride({ action: 'today_off' });
      (q as unknown as { now: () => number }).now = () => DAY + 1;
      expect((await q.state()).daily?.override).toBeNull();
    });

    describe('weekly cap via connector (HIVE-228)', () => {
      const cap = (q: unknown, value: unknown, scope: unknown = 'permanent') =>
        (q as { setWeeklyCap: (i: never, a: string) => Promise<unknown> }).setWeeklyCap({ value, scope } as never, 'Connector');

      it('rejects 0, 101 and non-numbers and keeps the cap', async () => {
        const { q, settings } = setup();
        for (const v of [0, 101, 'abc', null, 85.5]) await expect(cap(q, v)).rejects.toThrow();
        expect(await q.weeklyBudget()).toBe(80);
        expect(settings.saved).toHaveLength(0);
      });

      it('lifts a budget pause at once and notes actor, time, old → new and validity', async () => {
        const { q, notifications } = setup();
        await q.reportWindows(week(82));
        expect((await q.state()).pausedReason).toBe('budget');
        expect(await cap(q, 90)).toEqual({ previous: 80, value: 90, scope: 'permanent', until: null });
        expect((await q.state()).pausedReason).toBeNull();
        expect(notifications.create).toHaveBeenCalledWith(
          'limit',
          'Wochenobergrenze von 80 % auf 90 % gesetzt, dauerhaft (Connector, 1970-01-01T00:00:00.000Z)',
          null,
        );
      });

      it('pauses (never aborts) when the cap drops below the usage', async () => {
        const { q } = setup(90);
        await q.reportWindows(week(82));
        await cap(q, 70);
        expect((await q.state()).pausedReason).toBe('budget');
      });

      it('until_reset falls back to the previous value after the weekly reset, permanent stays', async () => {
        const { q, notifications } = setup();
        await q.reportWindows(week(82));
        const r = (await cap(q, 90, 'until_reset')) as { until: string };
        expect(r.until).toBe(new Date(2 * DAY).toISOString());
        expect(notifications.create).toHaveBeenCalledWith('limit', expect.stringContaining('bis zum Wochen-Reset'), null);
        await cap(q, 95, 'until_reset'); // chained: still falls back to 80
        expect(await q.weeklyBudget()).toBe(95);
        (q as unknown as { now: () => number }).now = () => 2 * DAY + 1;
        expect(await q.weeklyBudget()).toBe(80);
        expect(notifications.create).toHaveBeenCalledWith('limit', expect.stringContaining('wieder auf 80 %'), null);
        await cap(q, 90, 'permanent');
        (q as unknown as { now: () => number }).now = () => 5 * DAY;
        expect(await q.weeklyBudget()).toBe(90);
      });

      it('until_reset needs a known reset time; a settings change drops a temporary cap', async () => {
        const { q } = setup();
        await expect(cap(q, 90, 'until_reset')).rejects.toThrow('Wochen-Reset');
        await q.reportWindows(week(10));
        await cap(q, 90, 'until_reset');
        await q.setWeeklyBudget(60);
        (q as unknown as { now: () => number }).now = () => 3 * DAY;
        expect(await q.weeklyBudget()).toBe(60);
      });

      it('a permanent change replaces a running temporary cap (last write wins)', async () => {
        const { q } = setup();
        await q.reportWindows(week(10));
        await cap(q, 90, 'until_reset');
        await cap(q, 70, 'permanent');
        (q as unknown as { now: () => number }).now = () => 3 * DAY;
        expect(await q.weeklyBudget()).toBe(70);
      });

      it('works without a previous cap and falls back to off', async () => {
        const { q, notifications } = setup(null);
        await q.reportWindows(week(10));
        await cap(q, 50, 'until_reset');
        expect(notifications.create).toHaveBeenCalledWith('limit', expect.stringContaining('von aus auf 50 %'), null);
        (q as unknown as { now: () => number }).now = () => 3 * DAY;
        expect(await q.weeklyBudget()).toBeNull();
        expect(notifications.create).toHaveBeenCalledWith('limit', expect.stringContaining('wieder auf aus'), null);
      });

      it('restores a saved temporary cap after a restart', async () => {
        const { q, settings } = setup();
        (q as unknown as { db: { select: () => unknown } }).db.select = () => ({
          from: () => Object.assign(Promise.resolve(settings.rows), { where: async () => [{ value: { previous: 70, until: -1 } }] }),
        });
        expect(await q.weeklyBudget()).toBe(70);
      });
    });

    it('persists the day and loads it again, ignoring broken data', async () => {
      const a = setup();
      await a.q.reportWindows(week(60));
      const saved = a.settings.saved.at(-1) as { dailyEnabled: boolean; dailyState: string };
      expect(JSON.parse(saved.dailyState)).toMatchObject({ base: 60, allowance: 10 });
      const b = setup();
      b.settings.rows = [{ v: 80, e: false, d: saved.dailyState }];
      expect((await b.q.state()).daily).toBeNull(); // no weekly value yet after a restart
      expect(await b.q.weeklyBudget()).toBe(80);
      for (const d of ['{kaputt', '{"day":1}', null]) {
        const c = setup();
        c.settings.rows = [{ v: 80, d }];
        await c.q.reportWindows(week(60));
        expect((await c.q.state()).daily).toMatchObject({ enabled: true, base: 60 });
      }
    });

    it('is off without a weekly cap', async () => {
      const { q } = setup(null);
      await q.reportWindows(week(99));
      expect((await q.state()).daily).toBeNull();
      expect((await q.state()).pausedReason).toBeNull();
    });
  });

  describe('saved usage windows', () => {
    const withDb = (db: object) => {
      const { q } = make(async () => ({}));
      (q as unknown as { db: object }).db = db;
      (q as unknown as { publishState: () => Promise<void> }).publishState = async () => undefined;
      return q;
    };
    const load = (value: unknown) => ({ select: () => ({ from: () => ({ where: async () => [{ value }] }) }) });

    it('loads saved windows without a timestamp', async () => {
      const q = withDb(load({ windows: { five_hour: { utilization: 5, resetsAt: 1 } } }));
      await (q as unknown as { loadWindows: () => Promise<void> }).loadWindows();
      expect((q as unknown as { windowsAt: unknown }).windowsAt).toBeNull();
    });

    it('survives non-Error failures when loading and saving', async () => {
      const q = withDb({
        select: () => ({ from: () => ({ where: async () => Promise.reject('weg') }) }),
        insert: () => ({ values: () => ({ onConflictDoUpdate: async () => Promise.reject('weg') }) }),
      });
      await (q as unknown as { loadWindows: () => Promise<void> }).loadWindows();
      await (q as unknown as { saveWindows: () => Promise<void> }).saveWindows();
    });

    it('survives Error failures when saving', async () => {
      const q = withDb({
        insert: () => ({ values: () => ({ onConflictDoUpdate: async () => Promise.reject(new Error('db')) }) }),
      });
      await (q as unknown as { saveWindows: () => Promise<void> }).saveWindows();
    });
  });

  it('HIVE-223: re-queues the runs of an offline machine only after the grace period, not when it returns', async () => {
    const { q, runs } = make(async () => ({}));
    let t = 1000;
    (q as unknown as { now: () => number }).now = () => t;
    const requeue = vi.fn(async () => 1);
    (runs as unknown as { requeueMachine: unknown }).requeueMachine = requeue;
    (q as unknown as { tick: () => Promise<void> }).tick = async () => undefined;
    const onEvent = (q as unknown as { onEvent: (e: object) => Promise<void> }).onEvent.bind(q);
    const upsert = (id: string, online: boolean) => onEvent({ name: 'machine.upserted', data: { id, online } });

    await upsert('m1', false);
    t += 5_000;
    await upsert('m1', false); // a second event does not restart the clock
    await q.requeueLostMachines();
    expect(requeue).not.toHaveBeenCalled();
    t = 1000 + MACHINE_OFFLINE_GRACE_MS;
    await q.requeueLostMachines();
    expect(requeue).toHaveBeenCalledWith('m1');
    await q.requeueLostMachines(); // forgotten once handled
    expect(requeue).toHaveBeenCalledTimes(1);

    await upsert('m2', false);
    await upsert('m2', true); // back in time
    t += MACHINE_OFFLINE_GRACE_MS * 2;
    await q.requeueLostMachines();
    expect(requeue).toHaveBeenCalledTimes(1);
  });

  it('wires and unwires its event subscription and timer', () => {
    const { q } = make(async () => ({}));
    const unsub = vi.fn();
    (q as unknown as { events: { subscribe: () => () => void } }).events.subscribe = () => unsub;
    q.onModuleInit();
    q.onModuleDestroy();
    expect(unsub).toHaveBeenCalled();
    q.onModuleDestroy(); // idempotent
  });

  describe('HIVE-81 watchdog', () => {
    it('logs requeued runs and never throws when the requeue fails', async () => {
      const { q, runs } = make(async () => ({}));
      const requeue = vi.fn(async () => [{ id: 'r1' }]);
      (runs as unknown as { requeueStalledWaiting: unknown }).requeueStalledWaiting = requeue;
      const log = (q as unknown as { log: { warn: (m: string) => void; error: (m: string) => void } }).log;
      const warn = vi.spyOn(log, 'warn').mockImplementation(() => undefined);
      const error = vi.spyOn(log, 'error').mockImplementation(() => undefined);
      await q.watchdog();
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('r1'));
      requeue.mockRejectedValueOnce(new Error('db down'));
      await expect(q.watchdog()).resolves.toBeUndefined();
      expect(error).toHaveBeenCalledWith(expect.stringContaining('db down'));
    });

    it('runs the watchdog and a tick every 10 seconds', async () => {
      vi.useFakeTimers();
      try {
        const { q, runs } = make(async () => ({}));
        const requeue = vi.fn(async () => []);
        (runs as unknown as { requeueStalledWaiting: unknown }).requeueStalledWaiting = requeue;
        const tick = vi.spyOn(q, 'tick').mockResolvedValue(undefined);
        q.onModuleInit();
        await vi.advanceTimersByTimeAsync(10_000);
        expect(requeue).toHaveBeenCalledTimes(1);
        expect(tick).toHaveBeenCalledTimes(1);
        q.onModuleDestroy();
      } finally {
        vi.useRealTimers();
      }
    });
  });
});

describe('saved rate windows', () => {
  const build = (db: unknown) => {
    const runs = { queued: vi.fn(async () => []), countAllRunning: vi.fn(async () => 0) };
    const q = new QueueService(db as never, () => 5000, runs as never, {} as never, {} as never, { emit: vi.fn(), subscribe: vi.fn() } as never, {} as never, {} as never, {} as never);
    Object.assign(q as unknown as Record<string, unknown>, { budgetLoaded: true, budgetValue: null });
    return q;
  };
  it('restores windows saved without a time', async () => {
    const db = { select: () => ({ from: () => ({ where: async () => [{ value: { windows: { seven_day: { utilization: 3, resetsAt: null } } } }] }) }) };
    const s = await build(db).state();
    expect(s.windows).toEqual({ seven_day: { utilization: 3, resetsAt: null } });
    expect(s.windowsUpdatedAt).toBeNull();
  });
  it('keeps working when loading or saving fails', async () => {
    const db = {
      select: () => {
        throw 'kaputt';
      },
      insert: () => {
        throw new Error('voll');
      },
    };
    const q = build(db);
    vi.spyOn(q as never, 'publishState' as never).mockResolvedValue(undefined as never);
    await q.reportWindows({ seven_day: { utilization: 9, resetsAt: null } });
    const s = await q.state();
    expect(s.windows?.seven_day?.utilization).toBe(9);
    expect(s.windowsUpdatedAt).toBe(new Date(5000).toISOString());
  });
});
