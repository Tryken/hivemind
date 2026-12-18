import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { mockApi, renderAt, status } from '../test-utils';
import { STANDARD_GRANT_GROUPS } from '@ab/shared';
import { runUpdate } from '../api/update';
import { ServerSettingsPage } from './ServerSettingsPage';

afterEach(() => vi.unstubAllGlobals());

const admin = () => ({ username: 'sven', totpEnabled: false, role: 'admin' });
const base = {
  current: '1.0.0',
  latest: null as string | null,
  updateAvailable: false,
  checkedAt: null as string | null,
  error: null as string | null,
  webhookConfigured: false,
  webhookMasked: null as string | null,
  running: 0,
  queued: 0,
  autoUpdate: false,
};
const health = () => ({ status: 'ok', version: '1.0.0', uptimeSeconds: 5 });

describe('ServerSettingsPage', () => {
  it('lists every standard grant (HIVE-229)', async () => {
    mockApi({ 'GET /auth/me': admin, 'GET /health': health, 'GET /server/update': () => base });
    renderAt(<ServerSettingsPage />, '/');
    expect(await screen.findByRole('heading', { name: 'Standard-Freigaben' })).toBeTruthy();
    for (const g of STANDARD_GRANT_GROUPS) {
      expect(screen.getByText(g.title)).toBeTruthy();
      for (const x of g.grants) expect(screen.getByText(x.command)).toBeTruthy();
    }
    expect(screen.getByText('Reviewer')).toBeTruthy();
  });

  it('shows a skeleton first, then "no update" state after a check', async () => {
    let s = { ...base };
    mockApi({
      'GET /auth/me': admin,
      'GET /health': health,
      'GET /server/update': () => s,
      'POST /server/update/check': () => (s = { ...base, checkedAt: '2026-01-01T10:00:00Z' }),
    });
    renderAt(<ServerSettingsPage />, '/');
    expect(await screen.findByText('Server-Updates')).toBeTruthy();
    await userEvent.click(await screen.findByRole('button', { name: 'Auf Updates prüfen' }));
    expect(await screen.findByText('Der Server ist aktuell')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Server aktualisieren' })).toBeNull();
  });

  it('switches auto-update in the developer settings (HIVE-49)', async () => {
    let s = { ...base };
    const calls = mockApi({
      'GET /auth/me': admin,
      'GET /health': health,
      'GET /server/update': () => s,
      'PUT /server/update/auto': () => (s = { ...s, autoUpdate: !s.autoUpdate }),
    });
    renderAt(<ServerSettingsPage />, '/');
    const box = await screen.findByRole('checkbox', { name: 'Auto-Update' });
    expect(screen.getByText(/braucht es einen Update-Webhook/)).toBeTruthy();
    await userEvent.click(box);
    await waitFor(() => expect((screen.getByRole('checkbox', { name: 'Auto-Update' }) as HTMLInputElement).checked).toBe(true));
    expect(calls.find((c) => c.path === '/server/update/auto')?.body).toEqual({ enabled: true });
  });

  it('keeps the switch off when saving fails', async () => {
    const calls = mockApi({
      'GET /auth/me': admin,
      'GET /health': health,
      'GET /server/update': () => ({ ...base, webhookConfigured: true }),
      'PUT /server/update/auto': () => status(500, 'kaputt'),
    });
    renderAt(<ServerSettingsPage />, '/');
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Auto-Update' }));
    await waitFor(() => expect(calls.some((c) => c.path === '/server/update/auto')).toBe(true));
    await waitFor(() => expect((screen.getByRole('checkbox', { name: 'Auto-Update' }) as HTMLInputElement).disabled).toBe(false));
    expect((screen.getByRole('checkbox', { name: 'Auto-Update' }) as HTMLInputElement).checked).toBe(false);
  });

  it('hides the button without webhook, shows it with webhook and confirms with counts', async () => {
    let s = { ...base, latest: '1.1.0', updateAvailable: true, checkedAt: '2026-01-01T10:00:00Z' };
    const calls = mockApi({
      'GET /auth/me': admin,
      'GET /health': health,
      'GET /server/update': () => s,
      'PUT /server/update/webhook': () => (s = { ...s, webhookConfigured: true, webhookMasked: 'portainer.lan…', queued: 3 }),
      'POST /server/update/run': () => ({ result: 'error', httpStatus: 502 }),
    });
    renderAt(<ServerSettingsPage />, '/');
    expect(await screen.findByTestId('update-available')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Server aktualisieren' })).toBeNull();

    await userEvent.type(screen.getByLabelText('Webhook-Adresse'), 'https://portainer.lan/api/webhooks/geheim');
    await userEvent.click(screen.getByRole('button', { name: 'Webhook speichern' }));
    expect(await screen.findByText('Webhook hinterlegt · portainer.lan…')).toBeTruthy();
    expect(document.body.textContent).not.toContain('geheim');

    await userEvent.click(screen.getByRole('button', { name: 'Server aktualisieren' }));
    expect(screen.getByRole('alertdialog').textContent).toContain('Es laufen 0 und es warten 3 Runs');
    await userEvent.click(screen.getByRole('button', { name: 'Jetzt aktualisieren' }));
    expect((await screen.findByTestId('update-outcome')).textContent).toContain('HTTP 502');
    expect(document.body.textContent).not.toContain('portainer.lan/api');
    expect(calls.some((c) => c.path === '/server/update/run')).toBe(true);
  });

  it('disables the button while agents are running', async () => {
    mockApi({
      'GET /auth/me': admin,
      'GET /health': health,
      'GET /server/update': () => ({
        ...base,
        latest: '1.1.0',
        updateAvailable: true,
        webhookConfigured: true,
        webhookMasked: 'h…',
        running: 2,
      }),
    });
    renderAt(<ServerSettingsPage />, '/');
    const button = await screen.findByRole('button', { name: 'Server aktualisieren' });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/Es laufen 2 Agenten/)).toBeTruthy();
  });

  it('shows check errors and the load error with retry; members see no settings', async () => {
    mockApi({
      'GET /auth/me': admin,
      'GET /health': health,
      'GET /server/update': () => ({ ...base, error: 'rate_limit', checkedAt: '2026-01-01T10:00:00Z' }),
    });
    const first = renderAt(<ServerSettingsPage />, '/');
    expect((await screen.findByRole('alert')).textContent).toContain('begrenzt');
    first.unmount();

    mockApi({ 'GET /auth/me': admin, 'GET /health': health, 'GET /server/update': () => status(500, 'kaputt') });
    const second = renderAt(<ServerSettingsPage />, '/');
    expect(await screen.findByText('kaputt')).toBeTruthy();
    second.unmount();

    mockApi({ 'GET /auth/me': () => ({ username: 'eva', totpEnabled: false, role: 'member' }) });
    renderAt(<ServerSettingsPage />, '/');
    expect(await screen.findByText('Nur für Admins')).toBeTruthy();
  });
});

describe('runUpdate', () => {
  it('separates success, timeout, http error, busy and dropped connection', async () => {
    mockApi({ 'POST /server/update/run': () => ({ result: 'ok' }) });
    expect(await runUpdate()).toEqual({ kind: 'ok' });
    mockApi({ 'POST /server/update/run': () => ({ result: 'timeout' }) });
    expect(await runUpdate()).toEqual({ kind: 'restarting' });
    mockApi({ 'POST /server/update/run': () => ({ result: 'error', httpStatus: 500 }) });
    expect(await runUpdate()).toEqual({ kind: 'error', httpStatus: 500 });
    mockApi({ 'POST /server/update/run': () => status(409, 'Es laufen noch Agenten') });
    expect(await runUpdate()).toEqual({ kind: 'busy', message: 'Es laufen noch Agenten' });
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('fetch failed'))));
    expect(await runUpdate()).toEqual({ kind: 'restarting' });
  });

  it('waits for another version: an outage alone is not done, giving up flags timedOut', async () => {
    const { useRestartWatch } = await import('../api/update');
    const { renderHook } = await import('@testing-library/react');
    const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');
    const { createElement } = await import('react');
    let n = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        n += 1;
        if (n === 1) throw new TypeError('down');
        return new Response(JSON.stringify({ status: 'ok', version: '1.0.0', uptimeSeconds: 1 }), { status: 200 });
      }),
    );
    const client = new QueryClient();
    const { result } = renderHook(() => useRestartWatch(true, '1.0.0', 10, 80), {
      wrapper: ({ children }) => createElement(QueryClientProvider, { client }, children),
    });
    await waitFor(() => expect(result.current.timedOut).toBe(true));
    expect(result.current.done).toBe(false);
    expect(n).toBeGreaterThanOrEqual(3);
  });

  it('keeps watching after a webhook timeout and lifts the pause when the old version stays', async () => {
    const calls = mockApi({
      'GET /auth/me': admin,
      'GET /health': health,
      'GET /server/update': () => ({
        ...base,
        latest: '1.1.0',
        updateAvailable: true,
        webhookConfigured: true,
        webhookMasked: 'h…',
      }),
      'POST /server/update/run': () => ({ result: 'timeout' }),
      'POST /server/update/abort': () => new Response(null, { status: 204 }),
    });
    const { RESTART_WATCH_TIMEOUT_MS } = await import('../api/update');
    expect(RESTART_WATCH_TIMEOUT_MS).toBeGreaterThanOrEqual(10 * 60 * 1000);
    renderAt(<ServerSettingsPage />, '/');
    await userEvent.click(await screen.findByRole('button', { name: 'Server aktualisieren' }));
    await userEvent.click(screen.getByRole('button', { name: 'Jetzt aktualisieren' }));
    const outcome = await screen.findByTestId('update-outcome');
    expect(outcome.textContent).toContain('Server startet neu …');
    expect(outcome.textContent).toContain('0:00 min');
    expect(calls.some((c) => c.path === '/server/update/abort')).toBe(false);
  });

  it('polls health after a dropped connection until the new version answers', async () => {
    const { useRestartWatch } = await import('../api/update');
    const { renderHook } = await import('@testing-library/react');
    const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');
    const { createElement } = await import('react');
    let n = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        n += 1;
        if (n === 1) throw new TypeError('down');
        return new Response(JSON.stringify({ status: 'ok', version: '1.1.0', uptimeSeconds: 1 }), { status: 200 });
      }),
    );
    const client = new QueryClient();
    const { result } = renderHook(() => useRestartWatch(true, '1.0.0', 10), {
      wrapper: ({ children }) => createElement(QueryClientProvider, { client }, children),
    });
    await waitFor(() => expect(result.current.done).toBe(true));
    expect(n).toBeGreaterThanOrEqual(2);
  });
});
