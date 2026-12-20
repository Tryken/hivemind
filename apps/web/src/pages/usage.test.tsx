import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { UsageReport } from '@ab/shared';
import { UsagePage } from './UsagePage';

const report: UsageReport = {
  days: 30,
  scope: 'project',
  totals: { input: 100, output: 50, cache: 10, runs: 2 },
  perDay: [{ day: '2026-12-01', input: 100, output: 50, cache: 10 }],
  tickets: [{ key: 'HIVE-1', title: 'Eins', points: 5, tokens: 150, cache: 3000, runs: 2, returns: 1, done: true }],
  scatter: [{ key: 'HIVE-1', points: 5, tokens: 150 }],
  pointStats: [{ points: 5, count: 1, median: null }],
  roles: [{ role: 'developer', name: 'developer', tokens: 150, runs: 2 }],
  models: [{ name: 'm', tokens: 150, runs: 2 }],
  budget: { dailyTokens: null, weeklyTokens: null },
};

const show = (res: () => Promise<Response>) => {
  vi.stubGlobal('fetch', vi.fn(res));
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/p/HIVE/usage']}>
        <Routes>
          <Route path="/p/:projectKey/usage" element={<UsagePage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
};
const ok = (body: unknown) => async () => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

describe('UsagePage', () => {
  beforeEach(() => vi.unstubAllGlobals());

  it('shows the report and a table alternative', async () => {
    show(ok(report));
    expect(await screen.findByRole('region', { name: 'Teuerste Tickets' })).toBeTruthy();
    await userEvent.click(screen.getAllByRole('button', { name: 'Als Tabelle zeigen' })[1]!);
    expect(screen.getByText('Zu wenig Daten (ab 3)')).toBeTruthy();
  });

  it('HIVE-267: labels the axes and explains too few finished tickets in the scatter plot', async () => {
    show(ok(report));
    expect(await screen.findByText('Zu wenige abgeschlossene Tickets')).toBeTruthy();
    expect(screen.getByText(/Aktuell: 1 Ticket\./)).toBeTruthy();
    expect(screen.getByTestId('axis-y').textContent).toContain('0');
    expect(screen.getByTestId('axis-x').textContent).toContain('Tag');
  });

  it('shows the empty state', async () => {
    show(ok({ ...report, totals: { input: 0, output: 0, cache: 0, runs: 0 } }));
    expect(await screen.findByText('Noch kein Verbrauch')).toBeTruthy();
  });

  it('shows the error state', async () => {
    show(async () => new Response('{}', { status: 500, headers: { 'content-type': 'application/json' } }));
    expect(await screen.findByRole('alert')).toBeTruthy();
  });
});
