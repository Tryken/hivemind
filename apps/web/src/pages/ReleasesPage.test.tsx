import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ReleasesOverview } from '@ab/shared';
import { ReleasesPage } from './ReleasesPage';

const none = { features: [], fixes: [], count: 0, incomplete: false };
const base: ReleasesOverview = {
  lastTag: 'v0.1.0-dev.7',
  changelog: { features: [], fixes: [], count: 2 },
  markdown: '## Neu\n- HIVE-1: Eins (2 Punkte)',
  versions: [{ tag: 'v0.1.0-dev.7', date: '2026-11-28T10:00:00Z', prerelease: true, notes: '## Neu\n- HIVE-0: Alt', tickets: none }],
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
    <MemoryRouter>
      <ReleasesPage />
    </MemoryRouter>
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
    expect(screen.getByRole('dialog').parentElement!.className).toMatch(/fixed inset-0.*bg-black/);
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
    expect(screen.getByRole('dialog').parentElement!.className).toMatch(/fixed inset-0.*bg-black/);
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

  it('HIVE-267: blocked hint links to the CI run, falls back to no link', async () => {
    respond({ ...base, blocked: { code: 'ci_red', reason: 'CI auf dev ist rot: Typecheck', url: 'https://github.com/x/actions/runs/9' } });
    const { unmount } = render(ui());
    const link = await screen.findByRole('link', { name: /Lauf auf GitHub öffnen/ });
    expect(link.getAttribute('href')).toBe('https://github.com/x/actions/runs/9');
    expect(screen.getByRole('alert').textContent).toContain('CI auf dev ist rot: Typecheck');
    unmount();
    respond({ ...base, blocked: { code: 'ci_red', reason: 'CI auf dev ist rot' } });
    render(ui());
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.queryByRole('link', { name: /Lauf auf GitHub öffnen/ })).toBeNull();
  });

  it('HIVE-267: every step shows an icon and a status word', async () => {
    respond({
      ...base,
      running: {
        failed: false,
        url: null,
        steps: [
          { id: 'built', label: 'Gebaut', state: 'done' },
          { id: 'published', label: 'Veröffentlicht', state: 'active' },
          { id: 'app', label: 'App aktualisiert', state: 'pending' },
        ],
      },
    });
    const { container } = render(ui());
    await screen.findByText('Release läuft');
    for (const [state, word] of [['done', 'fertig'], ['active', 'läuft'], ['pending', 'wartet']]) {
      const li = container.querySelector(`li[data-state="${state}"]`)!;
      expect(li.querySelector('svg')).toBeTruthy();
      expect(li.textContent).toContain(word);
    }
  });

  it('expands older versions with grouped tickets as links, flags incomplete ones and shows the empty state', async () => {
    const v = (tag: string, tickets: unknown) => ({ tag, date: '2026-11-20T10:00:00Z', prerelease: true, notes: '', tickets });
    respond({
      ...base,
      versions: [
        v('v3', none),
        v('v2', {
          features: [{ key: 'HIVE-5', title: 'Fünf', storyPoints: 3 }],
          fixes: [{ key: 'HIVE-6', title: 'Sechs', storyPoints: null }],
          count: 2,
          incomplete: true,
        }),
      ],
    });
    render(ui());
    expect(await screen.findByText('Keine Tickets erfasst')).toBeTruthy();
    expect(screen.queryByText('Fünf')).toBeNull();
    const head = screen.getByRole('button', { name: /v2/ });
    expect(head.getAttribute('aria-expanded')).toBe('false');
    expect(screen.getByText('Unvollständig')).toBeTruthy();
    fireEvent.click(head);
    expect(head.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('Neu (1)')).toBeTruthy();
    expect(screen.getByText('Fehlerbehebungen (1)')).toBeTruthy();
    expect(screen.getByText('3 P')).toBeTruthy();
    expect(screen.getByRole('link', { name: /HIVE-5/ }).getAttribute('href')).toBe('/p/HIVE/t/HIVE-5');
    expect(screen.getByText(/Nachgetragen aus Git/)).toBeTruthy();
    fireEvent.click(head);
    expect(screen.queryByText('Fünf')).toBeNull();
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
