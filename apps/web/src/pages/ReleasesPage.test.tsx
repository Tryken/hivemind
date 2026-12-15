import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ReleasesOverview } from '@ab/shared';
import { ReleasesPage } from './ReleasesPage';

const base: ReleasesOverview = {
  lastTag: 'v0.1.0-dev.7',
  changelog: { features: [], fixes: [], count: 2 },
  markdown: '## Neu\n- HIVE-1: Eins (2 Punkte)',
  versions: [{ tag: 'v0.1.0-dev.7', date: '2026-11-28T10:00:00Z', prerelease: true, notes: '## Neu\n- HIVE-0: Alt' }],
  ci: { state: 'green', reason: null },
  blocked: null,
  running: null,
};

const calls: { url: string; method: string; body?: string }[] = [];
const respond = (overview: unknown, status = 200, post: { status: number; body: unknown } = { status: 202, body: { started: true } }) =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      calls.push({ url, method, body: init?.body as string | undefined });
      const r = method === 'POST' ? post : { status, body: overview };
      return new Response(JSON.stringify(r.body), { status: r.status, headers: { 'content-type': 'application/json' } });
    }),
  );

const ui = () => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <ReleasesPage />
  </QueryClientProvider>
);

afterEach(() => {
  vi.unstubAllGlobals();
  calls.length = 0;
});

describe('ReleasesPage', () => {
  it('shows count, changelog and versions and starts a release after confirmation', async () => {
    respond(base);
    render(ui());
    expect(await screen.findByText('Seit 0.1.0-dev.7 sind 2 Tickets fertig')).toBeTruthy();
    expect(screen.getByText('HIVE-0: Alt')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Dev-Release erstellen' }));
    expect(screen.getByRole('dialog')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Release starten' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.url.endsWith('/releases/dev'))).toBe(true));
    expect(calls.find((c) => c.method === 'POST')?.body).toContain('"confirm":true');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('closes the dialog on cancel and shows an error when starting fails', async () => {
    respond({ ...base, changelog: { ...base.changelog, count: 1 }, lastTag: null }, 200, { status: 409, body: { message: 'CI rot' } });
    render(ui());
    expect(await screen.findByText('Bisher ist 1 Ticket fertig')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Dev-Release erstellen' }));
    fireEvent.click(screen.getByRole('button', { name: 'Abbrechen' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Dev-Release erstellen' }));
    fireEvent.click(screen.getByRole('button', { name: 'Release starten' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'POST')).toBe(true));
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('disables the button with the reason and shows the empty state and steps', async () => {
    respond({
      ...base,
      versions: [],
      blocked: { code: 'ci_red', reason: 'CI auf dev ist rot' },
      running: {
        failed: false,
        url: 'https://x/1',
        steps: [
          { id: 'built', label: 'Gebaut', state: 'done' },
          { id: 'app', label: 'App aktualisiert', state: 'pending' },
        ],
      },
    });
    render(ui());
    expect(await screen.findByText('CI auf dev ist rot')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Dev-Release erstellen' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('Noch kein Release')).toBeTruthy();
    expect(screen.getByText('App aktualisiert')).toBeTruthy();
    expect(screen.getByText('Release läuft')).toBeTruthy();
  });

  it('shows the failed state of a release', async () => {
    respond({ ...base, running: { failed: true, url: null, steps: [{ id: 'built', label: 'Gebaut', state: 'failed' }] } });
    render(ui());
    expect(await screen.findByText('Release fehlgeschlagen')).toBeTruthy();
  });

  it('shows an error state with retry', async () => {
    respond({ message: 'Kaputt' }, 500);
    render(ui());
    expect(await screen.findByRole('alert')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }));
    await waitFor(() => expect(calls.length).toBeGreaterThan(1));
  });
});
