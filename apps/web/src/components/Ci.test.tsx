import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TicketCi } from '@ab/shared';
import { BuildsSection, CardCiWait, CiIcon } from './Ci';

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

  it('HIVE-267: shows the label as text next to the icon for every state', () => {
    for (const [state, label] of [['failure', 'CI rot'], ['success', 'CI grün'], ['running', 'CI läuft'], ['none', 'Keine CI']] as const) {
      const { unmount } = render(<CiIcon state={state} withText />);
      expect(screen.getByRole('img', { name: label }).textContent).toBe(label);
      unmount();
    }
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

describe('card state Wartet auf CI (HIVE-169)', () => {
  const project = { linked: true, tickets: { 'HIVE-1': { state: 'running', checkedAt: null } } };
  const run = { name: 'CI', status: 'in_progress', conclusion: null, at: '2026-01-01T10:02:00Z', url: null, durationSec: null, failedStep: null };
  const route = (ticket: () => Response) =>
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        String(url).includes('/projects/') ? new Response(JSON.stringify(project), { headers: { 'content-type': 'application/json' } }) : ticket(),
      ),
    );
  const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { 'content-type': 'application/json' } });
  const card = () =>
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <CardCiWait projectKey="HIVE" ticketKey="HIVE-1" />
      </QueryClientProvider>,
    );

  it('shows branch and start time', async () => {
    route(() => json({ ...base, state: 'running', runs: [run] }));
    card();
    expect(await screen.findByText('Wartet auf CI')).toBeTruthy();
    expect(screen.getByText('HIVE-1-x')).toBeTruthy();
    expect(screen.getByText(/Gestartet um/)).toBeTruthy();
  });

  it('shows the empty state without active run', async () => {
    route(() => json({ ...base, state: 'running', runs: [] }));
    card();
    expect(await screen.findByText('Kein Lauf')).toBeTruthy();
  });

  it('shows the error state', async () => {
    route(() => json({ message: 'x' }, 500));
    card();
    expect(await screen.findByText('CI-Status nicht abrufbar')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Erneut laden' })).toBeTruthy();
  });
});
