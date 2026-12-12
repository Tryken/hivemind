import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient } from '@tanstack/react-query';
import type { ActiveRun, AgentRun, RunActivity } from '@ab/shared';
import { mockApi, renderAt, status } from '../test-utils';
import { AgentsPage } from './AgentsPage';
import { appendActivity, applyRunEvent, patchActiveRuns, prependActivity, runKeys, runTokens } from '../api/runs';
import { RunCodegraph, RunTimer, RunTokens } from '../components/RunInfo';
import { RunActivityLog } from '../components/RunActivityLog';
import { duration } from '../ui/time';

beforeEach(() => {
  // jsdom has no layout: give the virtual log a 600px viewport
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(600);
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(600);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 600, 600));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const base: AgentRun = {
  id: 'r1',
  ticketId: 't1',
  projectId: 'p1',
  role: 'developer',
  model: 'sonnet',
  status: 'running',
  inputTokens: 0,
  outputTokens: 0,
  cacheTokens: 0,
  error: null,
  startedAt: new Date(Date.now() - 65_000).toISOString(),
  finishedAt: null,
  createdAt: new Date().toISOString(),
  live: { inputTokens: 1200, outputTokens: 300, cacheTokens: 45_000, turns: 4, step: 'liest apps/a.ts', at: new Date().toISOString() },
};
const active = (over: Partial<ActiveRun> = {}): ActiveRun => ({
  ...base,
  ticketKey: 'HIVE-21',
  ticketTitle: 'Freigaben',
  projectKey: 'HIVE',
  machineName: 'PC',
  waitReason: null,
  ...over,
});
const log: RunActivity[] = [
  { id: 1, at: '2026-12-11T19:00:00Z', kind: 'system', summary: 'Lauf gestartet · sonnet' },
  { id: 2, at: '2026-12-11T19:00:01Z', kind: 'text', summary: 'Ich lese zuerst die Rechteprüfung.' },
  { id: 3, at: '2026-12-11T19:00:02Z', kind: 'read', tool: 'Read', summary: 'liest packages/shared/src/permissions.ts' },
  { id: 4, at: '2026-12-11T19:00:03Z', kind: 'result', tool: 'Read', summary: 'import { z }', detail: 'import { z }\nexport const x = 1', ok: true },
  { id: 5, at: '2026-12-11T19:00:04Z', kind: 'command', tool: 'Bash', summary: '$ pnpm --filter @ab/shared test' },
  { id: 6, at: '2026-12-11T19:00:05Z', kind: 'result', tool: 'Bash', summary: '1 failed', ok: false },
  { id: 7, at: '2026-12-11T19:00:06Z', kind: 'denied', summary: 'abgelehnt: $ rm -rf /', ok: false },
];

describe('Agenten overview', () => {
  it('lists running and waiting agents with step, wait reason, tokens and the live log', async () => {
    const calls = mockApi({
      'GET /runs/active': () => [
        active({ id: 'q1', status: 'queued', live: null, startedAt: null, ticketKey: 'HIVE-40', ticketTitle: 'Token-Diät', waitReason: 'Limit 2/2 erreicht', machineName: null }),
        active(),
        active({ id: 'w1', status: 'waiting', live: null, ticketKey: null, ticketTitle: null, role: 'orchestrator' }),
      ],
      'GET /queue': () => ({ pausedUntil: '2026-12-11T22:00:00Z', pausedReason: 'limit', running: 1, queued: 1 }),
      'GET /runs/r1/activity\\?.*': () => log,
      'POST /runs/:id/stop': () => ({ ...base, status: 'stopped' }),
    });
    renderAt(<AgentsPage />, '/agents');
    expect(await screen.findByText('Freigaben')).toBeTruthy();
    expect(screen.getByText(/1 arbeiten, 2 warten · 5h-Limit bis/)).toBeTruthy();
    expect(screen.getByText(/Entwickler · sonnet · PC · liest apps\/a.ts/)).toBeTruthy();
    expect(screen.getByText(/Limit 2\/2 erreicht/)).toBeTruthy();
    expect(screen.getByText(/wartet auf deine Antwort/)).toBeTruthy();
    expect(screen.getByText('HIVE Chat')).toBeTruthy();
    expect(screen.getAllByText(/\+ 45k Cache/).length).toBeGreaterThan(0);
    // running first
    const keys = screen.getAllByRole('link').map((a) => a.textContent);
    expect(keys[0]).toBe('HIVE-21');

    fireEvent.click(screen.getByRole('button', { name: 'Verlauf HIVE-21' }));
    expect(await screen.findByText('Ich lese zuerst die Rechteprüfung.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Verlauf HIVE-21' }));
    expect(screen.queryByText('Ich lese zuerst die Rechteprüfung.')).toBeNull();

    fireEvent.click(screen.getAllByRole('button', { name: 'Stoppen' })[0]!);
    await waitFor(() => expect(calls.some((c) => c.method === 'POST')).toBe(true));
  });

  it('shows the update pause, the empty and the error state', async () => {
    mockApi({ 'GET /runs/active': () => [], 'GET /queue': () => ({ pausedUntil: null, pausedReason: 'update', running: 0, queued: 0 }) });
    const { unmount } = renderAt(<AgentsPage />, '/agents');
    expect(await screen.findByText('Gerade arbeitet kein Agent')).toBeTruthy();
    expect(screen.getByText(/pausiert für das Server-Update/)).toBeTruthy();
    unmount();
    mockApi({ 'GET /runs/active': () => status(500, 'kaputt'), 'GET /queue': () => ({ pausedUntil: null, running: 0, queued: 0 }) });
    const second = renderAt(<AgentsPage />, '/agents');
    expect(await screen.findByText('kaputt')).toBeTruthy();
    second.unmount();
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('offline'))));
    renderAt(<AgentsPage />, '/agents');
    expect(await screen.findByText('Server nicht erreichbar')).toBeTruthy();
  });
});

describe('RunActivityLog', () => {
  it('filters, expands details and jumps back to the newest line', async () => {
    mockApi({ 'GET /runs/r1/activity\\?.*': () => log });
    renderAt(<RunActivityLog runId="r1" live />, '/');
    expect(await screen.findByText('liest packages/shared/src/permissions.ts')).toBeTruthy();
    expect(screen.getByText('● live')).toBeTruthy();
    fireEvent.click(screen.getByText('import { z }'));
    expect(screen.getByText(/export const x = 1/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Befehle' }));
    expect(screen.getByText('$ pnpm --filter @ab/shared test')).toBeTruthy();
    expect(screen.queryByText('Ich lese zuerst die Rechteprüfung.')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Probleme' }));
    expect(screen.getByText('abgelehnt: $ rm -rf /')).toBeTruthy();
    expect(screen.getByText('1 failed')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Board' }));
    expect(screen.getByText('Nichts in diesem Filter')).toBeTruthy();

    // scrolled up: offers the way back
    fireEvent.click(screen.getByRole('button', { name: 'Alles' }));
    const box = screen.getByText('Lauf gestartet · sonnet').closest('ol')!.parentElement!;
    Object.defineProperty(box, 'scrollHeight', { value: 1000, configurable: true });
    Object.defineProperty(box, 'clientHeight', { value: 300, configurable: true });
    box.scrollTop = 0;
    fireEvent.scroll(box);
    fireEvent.click(await screen.findByRole('button', { name: /Zum Neuesten/ }));
    expect(screen.queryByRole('button', { name: /Zum Neuesten/ })).toBeNull();
  });

  describe('long runs (HIVE-52)', () => {
    const big: RunActivity[] = Array.from({ length: 2000 }, (_, i) => ({
      id: i + 1,
      at: '2026-12-11T19:00:00Z',
      kind: 'text',
      summary: `Zeile ${i + 1}`,
      ...(i + 1 === 1501 ? { detail: 'Details der ersten geladenen Zeile' } : {}),
    }));
    /** Server stand-in: `before`/`after`/`limit` over the 2000 lines. */
    const serve = (path: string) => {
      const q = new URLSearchParams(path.split('?')[1]);
      const limit = Number(q.get('limit') ?? 500);
      if (q.has('before')) {
        const before = Number(q.get('before')) || 2001;
        return big.filter((e) => e.id! < before).slice(-limit);
      }
      return big.filter((e) => e.id! > Number(q.get('after') ?? 0)).slice(0, limit);
    };

    it('keeps the newest 500 lines and only a few rows in the DOM', async () => {
      const calls = mockApi({ 'GET /runs/r1/activity\\?.*': (_b, path) => serve(path) });
      const { container, unmount } = renderAt(<RunActivityLog runId="r1" />, '/');
      // jsdom does not scroll to the end: the window starts at the oldest line in memory (1501 of the newest 500)
      expect(await screen.findByText('Zeile 1501')).toBeTruthy();
      expect(calls[0]!.path).toContain('before=0&limit=500');
      expect(container.querySelectorAll('li').length).toBeLessThan(100);
      expect(screen.queryByText('Zeile 1500')).toBeNull();
      unmount();
    });

    it('loads older lines on scroll up, caps memory and pauses live lines while away from the end', async () => {
      const calls = mockApi({ 'GET /runs/r1/activity\\?.*': (_b, path) => serve(path) });
      const { container } = renderAt(<RunActivityLog runId="r1" />, '/');
      await screen.findByText('Zeile 1501');
      const box = container.querySelector('ol')!.parentElement!;
      box.scrollTop = 0;
      fireEvent.scroll(box);
      await waitFor(() => expect(calls.some((c) => c.path.includes('before=1501&limit=100'))).toBe(true));
      await waitFor(() => expect(container.querySelector('li')!.textContent).toContain('Zeile 1401'));
      expect(container.querySelectorAll('li').length).toBeLessThan(100);
    });

    it('prepends with a cap that drops the newest lines and stops live appends then', () => {
      const first = big.slice(1500, 2000);
      const res = prependActivity(first, big.slice(1400, 1500));
      expect(res.cut).toBe(true);
      expect(res.list).toHaveLength(500);
      expect(res.list[0]!.id).toBe(1401);
      expect(res.list.at(-1)!.id).toBe(1900);
      expect(prependActivity(big.slice(0, 3), []).cut).toBe(false);
      expect(appendActivity(first, big.slice(0, 0))).toBe(first);
      expect(appendActivity(big.slice(1000, 2000), [{ ...big[0]!, id: 3000 }])).toHaveLength(500);

      const qc = new QueryClient();
      qc.setQueryData(runKeys.activity('r1'), res.list);
      qc.setQueryData(['run-activity-window', 'r1'], { atStart: false, detached: true });
      applyRunEvent(qc, { name: 'run.activity', data: { runId: 'r1', ticketId: 't1', projectId: 'p1', entries: [{ ...big[0]!, id: 3000 }] } });
      expect(qc.getQueryData<RunActivity[]>(runKeys.activity('r1'))!.at(-1)!.id).toBe(1900);
    });

    it('keeps an opened detail open after its row was scrolled away and back', async () => {
      mockApi({ 'GET /runs/r1/activity\\?.*': (_b, path) => serve(path) });
      const { container } = renderAt(<RunActivityLog runId="r1" />, '/');
      fireEvent.click(await screen.findByText('Zeile 1501'));
      const details = () => container.querySelector('details')!;
      await waitFor(() => expect(details().open).toBe(true));
      // filtered away and back: the row was unmounted in between, the open state stays
      fireEvent.click(screen.getByRole('button', { name: 'Befehle' }));
      expect(container.querySelector('details')).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Alles' }));
      expect(container.querySelector('details')!.open).toBe(true);
    });
  });

  it('shows empty, loading error and retries', async () => {
    mockApi({ 'GET /runs/r1/activity\\?.*': () => [] });
    const { unmount } = renderAt(<RunActivityLog runId="r1" />, '/');
    expect(await screen.findByText('Noch keine Einträge')).toBeTruthy();
    unmount();
    mockApi({ 'GET /runs/r2/activity\\?.*': () => status(500) });
    renderAt(<RunActivityLog runId="r2" />, '/');
    expect(await screen.findByText('Verlauf konnte nicht geladen werden')).toBeTruthy();
  });
});

describe('run numbers', () => {
  it('shows the CodeGraph call count only when known', () => {
    const { container } = render(<RunCodegraph run={base} />);
    expect(container.textContent).toBe('');
    render(<RunCodegraph run={{ live: { ...base.live!, codegraphCalls: 0 } }} />);
    expect(screen.getByText('CG 0')).toBeTruthy();
  });

  it('splits tokens into new and cache, also while running', () => {
    expect(runTokens(base)).toEqual({ fresh: 1500, cache: 45_000 });
    expect(runTokens({ ...base, live: null, inputTokens: 10, outputTokens: 5, cacheTokens: 7 })).toEqual({ fresh: 15, cache: 7 });
    render(<RunTokens run={{ ...base, live: null, inputTokens: 2_000_000, cacheTokens: 0 }} compact />);
    expect(screen.getByText('2.0 Mio')).toBeTruthy();
    render(<RunTokens run={{ ...base, live: null, inputTokens: 500, cacheTokens: 0 }} />);
    expect(screen.getByText('500')).toBeTruthy();
  });

  it('formats durations and ticks a running timer', () => {
    expect(duration(12_000)).toBe('12 s');
    expect(duration(245_000)).toBe('4:05 min');
    expect(duration(3_727_000)).toBe('1:02:07 h');
    expect(duration(-5)).toBe('0 s');
    vi.useFakeTimers();
    const start = new Date(Date.now() - 5000).toISOString();
    render(<RunTimer run={{ status: 'running', startedAt: start, finishedAt: null }} />);
    expect(screen.getByText('5 s')).toBeTruthy();
    act(() => void vi.advanceTimersByTime(2000));
    expect(screen.getByText('7 s')).toBeTruthy();
    render(<RunTimer run={{ status: 'done', startedAt: start, finishedAt: new Date(Date.parse(start) + 90_000).toISOString() }} />);
    expect(screen.getByText('1:30 min')).toBeTruthy();
    const { container } = render(<RunTimer run={{ status: 'queued', startedAt: null, finishedAt: null }} />);
    expect(container.textContent).toBe('');
    const stopped = render(<RunTimer run={{ status: 'stopped', startedAt: start, finishedAt: null }} />);
    expect(stopped.container.textContent).toBe('');
  });

  it('patches the overview and the log from live events', () => {
    const list = [active()];
    expect(patchActiveRuns(list, { ...base, live: { ...base.live!, step: 'schreibt b.ts' } }).list[0]!.live?.step).toBe('schreibt b.ts');
    expect(patchActiveRuns(list, { ...base, status: 'done' }).list).toEqual([]);
    expect(patchActiveRuns(list, { ...base, id: 'neu' })).toEqual({ list, unknown: true });
    expect(patchActiveRuns(list, { ...base, id: 'alt', status: 'done' })).toEqual({ list, unknown: false });
    expect(appendActivity(log.slice(0, 2), log.slice(1, 4)).map((e) => e.id)).toEqual([1, 2, 3, 4]);
    expect(appendActivity(log, log.slice(0, 2))).toBe(log);
    expect(appendActivity([], [{ ...log[0]!, id: undefined }])).toEqual([]);

    const qc = new QueryClient();
    qc.setQueryData(runKeys.activity('r1'), log.slice(0, 1));
    qc.setQueryData(runKeys.active, list);
    applyRunEvent(qc, { name: 'run.activity', data: { runId: 'r1', ticketId: 't1', projectId: 'p1', entries: log.slice(1, 2) } });
    expect(qc.getQueryData<RunActivity[]>(runKeys.activity('r1'))).toHaveLength(2);
    applyRunEvent(qc, { name: 'run.activity', data: { runId: 'x', ticketId: null, projectId: 'p1', entries: log } });
    applyRunEvent(qc, { name: 'run.upserted', data: { ...base, status: 'done' } });
    expect(qc.getQueryData<ActiveRun[]>(runKeys.active)).toEqual([]);
    const spy = vi.spyOn(qc, 'invalidateQueries');
    applyRunEvent(qc, { name: 'run.upserted', data: { ...base, id: 'frisch', status: 'queued' } });
    expect(spy).toHaveBeenCalledWith({ queryKey: runKeys.active });
  });
});
