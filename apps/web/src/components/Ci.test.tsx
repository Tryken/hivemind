import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TicketCi } from '@ab/shared';
import { BuildsSection, CiIcon } from './Ci';

const respond = (body: unknown, status = 200) =>
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })));

const ui = () => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter>
      <BuildsSection ticketKey="HIVE-1" projectKey="HIVE" />
    </MemoryRouter>
  </QueryClientProvider>
);

const base: TicketCi = { linked: true, branch: 'HIVE-1-x', state: 'failure', checkedAt: '2026-01-01T10:00:00Z', runs: [], error: null };

afterEach(() => vi.unstubAllGlobals());

describe('CI display', () => {
  it('names the state in the icon label', () => {
    render(<CiIcon state="failure" />);
    expect(screen.getByRole('img', { name: 'CI rot' })).toBeTruthy();
  });

  it('shows runs with the failed step', async () => {
    respond({
      ...base,
      runs: [{ name: 'CI', status: 'completed', conclusion: 'failure', at: '2026-01-01T10:00:00Z', url: 'https://x/1', durationSec: 75, failedStep: 'build: Test' }],
    });
    render(ui());
    expect(await screen.findByText(/build: Test/)).toBeTruthy();
    expect(screen.getByText(/1 min 15 s/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'CI starten' })).toBeTruthy();
  });

  it('shows a hint with settings link without GitHub link', async () => {
    respond({ ...base, linked: false, branch: null, state: 'none', checkedAt: null });
    render(ui());
    expect(await screen.findByText('GitHub nicht verbunden')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Zu den Einstellungen' }).getAttribute('href')).toBe('/p/HIVE/settings/github');
    expect((screen.getByRole('button', { name: 'CI starten' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('shows the empty state', async () => {
    respond({ ...base, state: 'none' });
    render(ui());
    expect(await screen.findByText('Noch keine Läufe')).toBeTruthy();
  });

  it('shows the error state', async () => {
    respond({ message: 'kaputt' }, 500);
    render(ui());
    expect(await screen.findByText(/Builds nicht verfügbar/)).toBeTruthy();
  });
});
