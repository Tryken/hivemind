import { describe, expect, it, vi } from 'vitest';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { machines, projects } from '../db/schema';
import type { CiRun } from './github-ci.service';
import { ReleasesService } from './releases.service';

const T = (id: string, number: number, extra: Record<string, unknown> = {}) => ({
  id,
  number,
  title: `T${number}`,
  type: 'story',
  storyPoints: 2,
  parentId: null,
  ...extra,
});

function setup(opts: { runs?: CiRun[]; releases?: unknown; project?: boolean; version?: string; rows?: unknown[]; apps?: (string | null)[] } = {}) {
  const rows = opts.rows ?? [T('a', 1), T('b', 2, { type: 'bug' }), T('c', 3), T('d', 4, { parentId: 'c' })];
  const db = {
    select: () => ({
      from: (t: unknown) => {
        if (t === machines) return Promise.resolve((opts.apps ?? ['0.1.0-dev.7']).map((appVersion) => ({ appVersion })));
        return { where: async () => (t === projects ? (opts.project === false ? [] : [{ id: 'p1', key: 'HIVE' }]) : rows) };
      },
    }),
  };
  const ci = {
    read: vi.fn(async () => opts.releases ?? [{ tag_name: 'v0.1.0-dev.7', published_at: '2026-01-01T00:00:00Z', prerelease: true, body: 'alt' }, { tag_name: 'x', draft: true }]),
    status: vi.fn(async () => ({ runs: opts.runs ?? [] })),
    run: vi.fn(async () => ({})),
  };
  const svc = new ReleasesService(db as never, { version: opts.version ?? '0.1.0-dev.7' } as never, ci as never);
  return { svc, ci };
}

const green: CiRun = { name: 'CI', status: 'completed', conclusion: 'success', at: '2026-02-01T00:00:00Z', url: null };

describe('ReleasesService.overview', () => {
  it('builds the changelog without umbrella tickets and allows release on green CI', async () => {
    const { svc } = setup({ runs: [green] });
    const o = await svc.overview('HIVE');
    expect(o.lastTag).toBe('v0.1.0-dev.7');
    expect(o.versions).toHaveLength(1);
    expect(o.changelog.count).toBe(3);
    expect(o.markdown).toContain('HIVE-4');
    expect(o.markdown).not.toContain('HIVE-3:');
    expect(o.blocked).toBeNull();
    expect(o.running).toBeNull();
  });

  it('blocks with a reason for red, running, missing and unclear CI', async () => {
    const red = { ...green, conclusion: 'failure', failedStep: 'Test: vitest' };
    expect((await setup({ runs: [red] }).svc.overview('HIVE')).blocked).toEqual({ code: 'ci_red', reason: 'CI auf dev ist rot: Test: vitest' });
    expect((await setup({ runs: [{ ...red, failedStep: undefined }] }).svc.overview('HIVE')).blocked?.reason).toBe('CI auf dev ist rot');
    expect((await setup({ runs: [{ ...green, status: 'in_progress', conclusion: null }] }).svc.overview('HIVE')).blocked?.code).toBe('ci_running');
    expect((await setup({ runs: [] }).svc.overview('HIVE')).blocked?.code).toBe('ci_unknown');
    expect((await setup({ runs: [{ ...green, conclusion: 'cancelled' }] }).svc.overview('HIVE')).blocked?.code).toBe('ci_unknown');
  });

  it('handles no releases and a non-array answer', async () => {
    const o = await setup({ runs: [green], releases: {} }).svc.overview('HIVE');
    expect(o.lastTag).toBeNull();
    expect(o.versions).toEqual([]);
    const run: CiRun = { name: 'Release', status: 'in_progress', conclusion: null, at: null, url: 'u' };
    expect((await setup({ runs: [green, run], releases: {} }).svc.overview('HIVE')).running?.failed).toBe(false);
  });

  it('reports a running, failed or finished release', async () => {
    const rel = (p: Partial<CiRun>): CiRun => ({ name: 'Release', status: 'completed', conclusion: 'success', at: '2026-02-02T00:00:00Z', url: 'u', ...p });
    const active = (await setup({ runs: [green, rel({ status: 'in_progress', conclusion: null })] }).svc.overview('HIVE'));
    expect(active.running?.steps.map((s) => s.state)).toEqual(['active', 'pending', 'pending', 'pending']);
    expect(active.blocked?.reason).toBe('Ein Release läuft bereits');
    const failed = await setup({ runs: [green, rel({ conclusion: 'failure' })] }).svc.overview('HIVE');
    expect(failed.running?.failed).toBe(true);
    expect(failed.blocked).toBeNull();
    const published = await setup({ runs: [green, rel({})], version: '9' }).svc.overview('HIVE');
    expect(published.running?.steps.map((s) => s.state)).toEqual(['done', 'done', 'active', 'pending']);
    const appPending = await setup({ runs: [green, rel({})], apps: [null, '0.0.1'] }).svc.overview('HIVE');
    expect(appPending.running?.steps.map((s) => s.state)).toEqual(['done', 'done', 'done', 'active']);
    const allDone = await setup({ runs: [green, rel({})] }).svc.overview('HIVE');
    expect(allDone.running).toBeNull();
    const old = await setup({ runs: [green, rel({ at: '2025-01-01T00:00:00Z' })], version: '9' }).svc.overview('HIVE');
    expect(old.running).toBeNull();
    const noDate = await setup({ runs: [green, rel({ at: null })], releases: [{ tag_name: 'v1.0.0' }], version: '1.0.0', apps: ['1.0.0'] }).svc.overview('HIVE');
    expect(noDate.running).toBeNull();
    const unknownRun = await setup({ runs: [green, rel({ at: null })], releases: [{ tag_name: 'v1.0.0' }], version: '2' }).svc.overview('HIVE');
    expect(unknownRun.running).not.toBeNull();
  });

  it('rejects an unknown project', async () => {
    await expect(setup({ project: false }).svc.overview('NOPE')).rejects.toThrow(BadRequestException);
  });
});

describe('ReleasesService.createDev', () => {
  it('needs the confirmation', async () => {
    const { svc, ci } = setup({ runs: [green] });
    await expect(svc.createDev('HIVE', false)).rejects.toThrow(BadRequestException);
    expect(ci.run).not.toHaveBeenCalled();
  });

  it('refuses without green CI', async () => {
    const { svc, ci } = setup({ runs: [{ ...green, conclusion: 'failure' }] });
    await expect(svc.createDev('HIVE', true)).rejects.toThrow(ConflictException);
    expect(ci.run).not.toHaveBeenCalled();
  });

  it('starts the Release workflow with bump=dev and the changelog as notes', async () => {
    const { svc, ci } = setup({ runs: [green] });
    await expect(svc.createDev('HIVE', true)).resolves.toEqual({ started: true });
    expect(ci.run).toHaveBeenCalledWith(
      { role: 'orchestrator', ticketKey: null, projectId: 'p1' },
      'Release',
      'dev',
      true,
      expect.objectContaining({ bump: 'dev', notes: expect.stringContaining('## Neu') }),
    );
  });
});
