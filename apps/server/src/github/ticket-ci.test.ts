import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '../db/db';
import type { GithubCiService } from './github-ci.service';
import { CI_TTL_ACTIVE_MS, CI_TTL_IDLE_MS, TicketCiService, ciState } from './ticket-ci.service';

const run = (name: string, status: string, conclusion: string | null) => ({ name, status, conclusion });

describe('ciState', () => {
  it('maps runs to one state', () => {
    expect(ciState([])).toBe('none');
    expect(ciState([run('CI', 'in_progress', null)])).toBe('running');
    expect(ciState([run('CI', 'completed', 'failure')])).toBe('failure');
    expect(ciState([run('CI', 'completed', 'success'), run('Update screenshots', 'completed', 'success')])).toBe('success');
  });
  it('treats a completed run without conclusion as success', () => {
    expect(ciState([run('CI', 'completed', null)])).toBe('success');
  });
  it('only the newest run per workflow counts', () => {
    expect(ciState([run('CI', 'completed', 'success'), run('CI', 'completed', 'failure')])).toBe('success');
  });
});

/** Chainable stand-in for the Drizzle select: every step returns itself, awaiting yields the next queued result. */
function fakeDb(results: unknown[][]) {
  const chain: Record<string, unknown> = {};
  for (const m of ['select', 'from', 'innerJoin']) chain[m] = () => chain;
  chain.where = () => Promise.resolve(results.shift() ?? []);
  return chain as unknown as Db;
}

describe('TicketCiService cache', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T10:00:00Z'));
  });
  afterEach(() => vi.useRealTimers());

  const row = { projectId: 'p1', linked: 'o/r', account: 'a1', branch: 'HIVE-1-x' };
  const make = (status: ReturnType<typeof vi.fn>) =>
    new TicketCiService(fakeDb(Array.from({ length: 10 }, () => [row])), { status, run: vi.fn() } as unknown as GithubCiService);

  it('does not call GitHub on every read and reports durations', async () => {
    const status = vi.fn().mockResolvedValue({
      repo: 'o/r',
      branch: 'HIVE-1-x',
      runs: [{ name: 'CI', status: 'completed', conclusion: 'failure', at: '2026-01-01T09:05:00Z', startedAt: '2026-01-01T09:00:00Z', url: 'u', failedStep: 'build: Test' }],
    });
    const s = make(status);
    const a = await s.forTicket('HIVE-1');
    await s.forTicket('HIVE-1');
    expect(status).toHaveBeenCalledTimes(1);
    expect(a.state).toBe('failure');
    expect(a.runs[0]).toMatchObject({ durationSec: 300, failedStep: 'build: Test' });
    vi.advanceTimersByTime(CI_TTL_ACTIVE_MS + 1);
    await s.forTicket('HIVE-1');
    expect(status).toHaveBeenCalledTimes(1); // idle: long TTL
    vi.advanceTimersByTime(CI_TTL_IDLE_MS);
    await s.forTicket('HIVE-1');
    expect(status).toHaveBeenCalledTimes(2);
  });

  it('refreshes quickly while a run is active', async () => {
    const status = vi.fn().mockResolvedValue({ repo: 'o/r', branch: 'b', runs: [{ name: 'CI', status: 'in_progress', conclusion: null, at: null, url: null }] });
    const s = make(status);
    expect((await s.forTicket('HIVE-1')).state).toBe('running');
    vi.advanceTimersByTime(CI_TTL_ACTIVE_MS + 1);
    await s.forTicket('HIVE-1');
    expect(status).toHaveBeenCalledTimes(2);
  });

  it('turns GitHub errors into an error field and does not retry per view', async () => {
    const status = vi.fn().mockRejectedValue(new Error('GitHub 502'));
    const s = make(status);
    const a = await s.forTicket('HIVE-1');
    expect(a.error).toBe('GitHub 502');
    await s.forTicket('HIVE-1');
    expect(status).toHaveBeenCalledTimes(1);
  });

  it('is not an error without GitHub link or branch', async () => {
    const status = vi.fn();
    const s = new TicketCiService(fakeDb([[{ ...row, linked: null }], [{ ...row, branch: null }]]), { status } as unknown as GithubCiService);
    expect(await s.forTicket('HIVE-1')).toMatchObject({ linked: false, state: 'none', error: null });
    expect(await s.forTicket('HIVE-1')).toMatchObject({ linked: true, state: 'none', error: null });
    expect(status).not.toHaveBeenCalled();
  });

  it('rejects unknown tickets and malformed keys', async () => {
    const s = new TicketCiService(fakeDb([[]]), {} as unknown as GithubCiService);
    await expect(s.forTicket('nonsense')).rejects.toThrow('gibt es nicht');
    await expect(s.forTicket('HIVE-x')).rejects.toThrow('gibt es nicht');
    await expect(s.forTicket('HIVE-9')).rejects.toThrow('gibt es nicht');
  });

  it('refuses to start without link or branch', async () => {
    const s = new TicketCiService(fakeDb([[{ ...row, linked: null }], [{ ...row, branch: null }]]), {} as unknown as GithubCiService);
    await expect(s.start('HIVE-1', { workflow: 'CI' })).rejects.toThrow('nicht angebunden');
    await expect(s.start('HIVE-1', { workflow: 'CI' })).rejects.toThrow('keinen Branch');
  });

  it('keeps the last result when a refresh fails and handles non-Error rejections', async () => {
    const status = vi
      .fn()
      .mockResolvedValueOnce({ repo: 'o/r', branch: 'b', runs: [{ name: 'CI', status: 'in_progress', conclusion: null, at: null, url: null }] })
      .mockRejectedValueOnce('boom');
    const s = make(status);
    await s.forTicket('HIVE-1');
    vi.advanceTimersByTime(CI_TTL_ACTIVE_MS + 1);
    const failed = await s.forTicket('HIVE-1');
    expect(failed.error).toBe('GitHub nicht erreichbar');
    expect(failed.runs).toHaveLength(1);
    await s.forTicket('HIVE-1');
    expect(status).toHaveBeenCalledTimes(2);
  });

  describe('forProject', () => {
    const project = { id: 'p1', key: 'HIVE', githubRepo: 'o/r', githubAccountId: 'a1' };
    const okStatus = () => vi.fn().mockResolvedValue({ repo: 'o/r', branch: 'b', runs: [{ name: 'CI', status: 'completed', conclusion: 'success', at: null, url: null }] });

    it('throws for unknown projects', async () => {
      const s = new TicketCiService(fakeDb([[]]), {} as unknown as GithubCiService);
      await expect(s.forProject('nope')).rejects.toThrow('gibt es nicht');
    });

    it('returns linked:false without GitHub', async () => {
      const s = new TicketCiService(fakeDb([[{ ...project, githubRepo: null }]]), {} as unknown as GithubCiService);
      expect(await s.forProject('hive')).toEqual({ linked: false, tickets: {} });
    });

    it('collects states for tickets with a branch only', async () => {
      const status = okStatus();
      const s = new TicketCiService(
        fakeDb([[project], [{ number: 1, branch: 'b1' }, { number: 2, branch: null }]]),
        { status } as unknown as GithubCiService,
      );
      const out = await s.forProject('HIVE');
      expect(out.linked).toBe(true);
      expect(Object.keys(out.tickets)).toEqual(['HIVE-1']);
      expect(out.tickets['HIVE-1']?.state).toBe('success');
    });
  });

  it('has no duration without an end time', async () => {
    const status = vi.fn().mockResolvedValue({
      repo: 'o/r',
      branch: 'b',
      runs: [{ name: 'CI', status: 'completed', conclusion: 'success', at: null, startedAt: '2026-01-01T09:00:00Z', url: null }],
    });
    expect((await make(status).forTicket('HIVE-1')).runs[0]?.durationSec).toBeNull();
  });

  it('shares one GitHub call between parallel reads', async () => {
    const status = vi.fn().mockResolvedValue({ repo: 'o/r', branch: 'b', runs: [] });
    const s = make(status);
    await Promise.all([s.forTicket('HIVE-1'), s.forTicket('HIVE-1')]);
    expect(status).toHaveBeenCalledTimes(1);
  });

  it('starts a workflow on the ticket branch and clears the cache', async () => {
    const status = vi.fn().mockResolvedValue({ repo: 'o/r', branch: 'b', runs: [] });
    const runFn = vi.fn().mockResolvedValue({ started: 'CI', branch: 'HIVE-1-x' });
    const s = new TicketCiService(fakeDb(Array.from({ length: 5 }, () => [row])), { status, run: runFn } as unknown as GithubCiService);
    await s.forTicket('HIVE-1');
    await s.start('HIVE-1', { workflow: 'CI' });
    expect(runFn).toHaveBeenCalledWith(expect.objectContaining({ role: 'orchestrator', projectId: 'p1' }), 'CI', 'HIVE-1-x');
    await s.forTicket('HIVE-1');
    expect(status).toHaveBeenCalledTimes(2);
  });
});
