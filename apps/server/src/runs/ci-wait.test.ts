import { ConflictException, ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { CI_WAIT_TAG } from '@ab/shared';
import { CiWaitService } from './ci-wait.service';
import { CiWebhookController } from './ci-webhook.controller';
import { createHmac } from 'node:crypto';

interface Opts {
  tags?: string[];
  ageMin?: number;
  checks?: unknown;
  flows?: unknown;
  open?: boolean;
  claims?: boolean[];
  enqueue?: () => Promise<unknown>;
  env?: string;
}

function make(o: Opts = {}) {
  const row = {
    t: {
      id: 't1',
      projectId: 'p1',
      number: 7,
      ciBranch: 'HIVE-7-x',
      ciSha: 'abcdef1234',
      ciWaitStartedAt: new Date(Date.now() - (o.ageMin ?? 1) * 60_000),
      assignedRole: 'developer',
      systemTags: o.tags ?? [CI_WAIT_TAG],
    },
    key: 'HIVE',
  };
  const claims = [...(o.claims ?? [])];
  const sets: unknown[] = [];
  const db = {
    select: () => ({
      from: () => ({
        innerJoin: () => ({ where: async () => [row] }),
        where: async () => (o.open ? [{ id: 'r1' }] : []),
      }),
    }),
    update: () => ({
      set: (v: unknown) => {
        sets.push(v);
        const w = { returning: async () => ((claims.length ? claims.shift() : true) ? [{ id: 't1' }] : []) };
        return { where: () => Object.assign(Promise.resolve(), w) };
      },
    }),
  };
  const ci = {
    read: vi.fn(async (_p: string, path: string) => {
      if (path.startsWith('/commits/abc') && path.includes('check-runs')) return o.checks ?? null;
      if (path.startsWith('/actions')) return o.flows ?? null;
      return { sha: 'abcdef1234' };
    }),
  };
  const board = {
    ticketByKey: vi.fn(async () => ({ ticket: { id: 't1' } })),
    setSystemTag: vi.fn(async () => undefined),
    addComment: vi.fn(async (_key: string, _author: unknown, _body: string, ..._rest: unknown[]) => undefined),
  };
  const runs = { enqueue: vi.fn(o.enqueue ?? (async () => ({ id: 'run' }))) };
  const queue = { tick: vi.fn(async () => undefined) };
  const notifications = { create: vi.fn(async () => undefined) };
  const svc = new CiWaitService(db as never, { env: o.env ?? 'test' } as never, ci as never, board as never, runs as never, queue as never, notifications as never);
  return { svc, ci, board, runs, queue, notifications, sets };
}

const done = (conclusion: string, name = 'job') => ({ name, status: 'completed', conclusion });
const actor = { role: 'developer', ticketKey: 'HIVE-7', projectId: 'p1' } as never;

describe('CiWaitService.start', () => {
  it('stores branch and sha and sets the tag', async () => {
    const { svc, board, sets } = make();
    const res = await svc.start({ role: 'developer', ticketKey: 'HIVE-7', projectId: 'p1' } as never, 'HIVE-7-x');
    expect(res.ok).toBe(true);
    expect(sets[0]).toMatchObject({ ciBranch: 'HIVE-7-x', ciSha: 'abcdef1234' });
    expect(board.setSystemTag).toHaveBeenCalledWith('HIVE-7', CI_WAIT_TAG, true);
  });

  it.each(['designer', 'reviewer'])('allows the %s: tag set, role stored', async (role) => {
    const { svc, board, sets } = make();
    const res = await svc.start({ role, ticketKey: 'HIVE-7', projectId: 'p1' } as never, 'HIVE-7-x');
    expect(res.ok).toBe(true);
    expect(sets[0]).toMatchObject({ assignedRole: role });
    expect(board.setSystemTag).toHaveBeenCalledWith('HIVE-7', CI_WAIT_TAG, true);
  });

  it('rejects other roles, missing ticket and missing commit', async () => {
    const m = make();
    await expect(m.svc.start({ role: 'consultant', ticketKey: 'HIVE-7', projectId: 'p1' } as never, 'HIVE-7-x')).rejects.toThrow();
    await expect(m.svc.start({ role: 'developer', ticketKey: null, projectId: 'p1' } as never, 'HIVE-7-x')).rejects.toBeInstanceOf(ForbiddenException);
    m.ci.read.mockResolvedValueOnce(null as never);
    await expect(m.svc.start({ role: 'developer', ticketKey: 'HIVE-7', projectId: 'p1' } as never, 'HIVE-7-x')).rejects.toBeInstanceOf(
      ConflictException,
    );
  });
});

describe('CiWaitService checks', () => {
  const green = { checks: { check_runs: [done('success')] }, flows: { workflow_runs: [{ status: 'completed' }] } };

  it('restarts the role exactly once when all checks are green', async () => {
    const m = make({ ...green, claims: [true, false] });
    await m.svc.onSha('abcdef1234');
    await m.svc.onSha('abcdef1234'); // second event: claim lost
    expect(m.runs.enqueue).toHaveBeenCalledTimes(1);
    expect(m.runs.enqueue).toHaveBeenCalledWith('t1', 'developer');
    expect(m.queue.tick).toHaveBeenCalledTimes(1);
    expect(m.board.setSystemTag).toHaveBeenCalledWith('HIVE-7', CI_WAIT_TAG, false);
    expect(m.board.addComment.mock.calls[0]![2]).toContain('grün');
    // HIVE-159: the CI verdict resets the loop brake's last hand-over commit
    expect(m.sets[0]).toMatchObject({ ciWaitStartedAt: null, lastHeadSha: null });
  });

  it('ignores events of other shas', async () => {
    const m = make(green);
    await m.svc.onSha('other');
    expect(m.runs.enqueue).not.toHaveBeenCalled();
  });

  it('names failed jobs in the comment', async () => {
    const m = make({ checks: { check_runs: [done('success'), done('failure', 'build'), { status: 'completed' }] }, flows: { workflow_runs: [] } });
    await m.svc.poll();
    expect(m.board.addComment.mock.calls[0]![2]).toContain('build');
    expect(m.board.addComment.mock.calls[0]![2]).toContain('unbekannt');
    expect(m.runs.enqueue).toHaveBeenCalledTimes(1);
  });

  it('does nothing while checks or workflows run', async () => {
    const a = make({ checks: { check_runs: [{ name: 'x', status: 'in_progress' }] }, flows: { workflow_runs: [] } });
    await a.svc.poll();
    const b = make({ checks: { check_runs: [done('success')] }, flows: { workflow_runs: [{ status: 'queued' }] } });
    await b.svc.poll();
    expect(a.runs.enqueue).not.toHaveBeenCalled();
    expect(b.runs.enqueue).not.toHaveBeenCalled();
    expect(a.board.setSystemTag).not.toHaveBeenCalled();
  });

  it('keeps waiting when there are no runs at all (until the time limit)', async () => {
    const m = make({ checks: { check_runs: [] }, flows: { workflow_runs: [] } });
    await m.svc.poll();
    expect(m.runs.enqueue).not.toHaveBeenCalled();
    expect(m.notifications.create).not.toHaveBeenCalled();
    const n = make({ checks: null, flows: null });
    await n.svc.poll();
    expect(n.runs.enqueue).not.toHaveBeenCalled();
  });

  it('waits for the next poll while an agent of the ticket still runs', async () => {
    const m = make({ ...green, open: true });
    await m.svc.poll();
    expect(m.runs.enqueue).not.toHaveBeenCalled();
    expect(m.board.setSystemTag).not.toHaveBeenCalled();
  });

  it('ends without restart when the tag was removed', async () => {
    const m = make({ ...green, tags: [] });
    await m.svc.poll();
    expect(m.runs.enqueue).not.toHaveBeenCalled();
    expect(m.board.addComment).not.toHaveBeenCalled();
  });

  it('gives up after 45 minutes with a notification and no restart', async () => {
    const m = make({ ageMin: 46 });
    await m.svc.poll();
    expect(m.notifications.create).toHaveBeenCalledWith('failed', expect.stringContaining('HIVE-7'), 't1');
    expect(m.board.setSystemTag).toHaveBeenCalledWith('HIVE-7', CI_WAIT_TAG, false);
    expect(m.runs.enqueue).not.toHaveBeenCalled();
  });

  it('does not notify twice when the claim was lost at the time limit', async () => {
    const m = make({ ageMin: 46, claims: [false] });
    await m.svc.poll();
    expect(m.notifications.create).not.toHaveBeenCalled();
  });

  it('tolerates a conflict on enqueue but rethrows other errors', async () => {
    const c = make({ ...green, enqueue: async () => Promise.reject(new ConflictException('Klammer')) });
    await c.svc.poll();
    expect(c.queue.tick).not.toHaveBeenCalled();
    const e = make({ ...green, enqueue: async () => Promise.reject(new Error('kaputt')) });
    await expect(e.svc.onSha('abcdef1234')).rejects.toThrow('kaputt');
    await expect(e.svc.poll()).resolves.toBeUndefined(); // poll logs and goes on
  });

  it('does not poll in parallel', async () => {
    const m = make(green);
    const a = m.svc.poll();
    await m.svc.poll();
    await a;
    expect(m.runs.enqueue).toHaveBeenCalledTimes(1);
  });
});

describe('CiWaitService lifecycle', () => {
  it('starts no timer in test env, one otherwise', () => {
    vi.useFakeTimers();
    const t = make();
    t.svc.onModuleInit();
    t.svc.onModuleDestroy();
    const p = make({ env: 'production' });
    const poll = vi.spyOn(p.svc, 'poll').mockResolvedValue();
    p.svc.onModuleInit();
    vi.advanceTimersByTime(60_000);
    expect(poll).toHaveBeenCalledTimes(1);
    p.svc.onModuleDestroy();
    vi.useRealTimers();
  });
});

describe('CiWebhookController', () => {
  const body = JSON.stringify({ check_suite: { head_sha: 'abc' } });
  const sign = (s: string) => `sha256=${createHmac('sha256', s).update(body).digest('hex')}`;
  function ctl(secret: string | undefined) {
    const wait = { onSha: vi.fn(async () => undefined) };
    return { wait, c: new CiWebhookController({ githubWebhookSecret: secret } as never, wait as never, { onPush: vi.fn() } as never) };
  }
  const req = (sig: string | undefined, event: string, raw: Buffer | null = Buffer.from(body)) =>
    ({ headers: { 'x-hub-signature-256': sig, 'x-github-event': event }, rawBody: raw ?? undefined }) as never;

  it('evaluates check_suite and workflow_run with a valid signature', async () => {
    const { c, wait } = ctl('s');
    await c.webhook(req(sign('s'), 'check_suite'), { check_suite: { head_sha: 'abc' } });
    await c.webhook(req(sign('s'), 'workflow_run'), { workflow_run: { head_sha: 'def' } });
    await c.webhook(req(sign('s'), 'push'), { check_suite: { head_sha: 'zzz' } });
    await c.webhook(req(sign('s'), 'check_suite'), undefined);
    expect(wait.onSha.mock.calls).toEqual([['abc'], ['def']]);
  });

  it('rejects an invalid signature, a missing secret, a missing raw body and a missing header', async () => {
    const a = ctl('s');
    await expect(a.c.webhook(req(sign('other'), 'check_suite'), {})).rejects.toThrow('Signatur');
    await expect(a.c.webhook(req(undefined, 'check_suite'), {})).rejects.toThrow('Signatur');
    await expect(a.c.webhook(req(sign('s'), 'check_suite', null), {})).rejects.toThrow('Signatur');
    const b = ctl(undefined);
    await expect(b.c.webhook(req(sign('s'), 'check_suite'), {})).rejects.toThrow('Signatur');
    expect(a.wait.onSha).not.toHaveBeenCalled();
    expect(b.wait.onSha).not.toHaveBeenCalled();
  });
});

void actor;
