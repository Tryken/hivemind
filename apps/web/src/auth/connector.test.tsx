import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { mockApi, renderAt, status } from '../test-utils';
import { App } from '../App';
import { ConsentPage, leave } from './ConsentPage';
import { SecurityPage } from './SecurityPage';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const SEARCH =
  '?response_type=code&client_id=hm_c_1&redirect_uri=https%3A%2F%2Fclaude.ai%2Fapi%2Fmcp%2Fauth_callback&code_challenge=' +
  'a'.repeat(43) +
  '&code_challenge_method=S256&state=xyz';
const info = (loopbackOnly = false) => ({
  clientName: 'Claude',
  redirectHost: 'claude.ai',
  loopbackOnly,
  projects: [
    { id: 'p1', key: 'HIVE', name: 'Hivemind' },
    { id: 'p2', key: 'COZY', name: 'Cozy' },
  ],
});
const me = () => ({ username: 'sven', totpEnabled: true });

describe('ConsentPage', () => {
  it('allows access to all projects and returns to Claude', async () => {
    const go = vi.spyOn(leave, 'to').mockImplementation(() => undefined);
    const calls = mockApi({
      'GET /auth/me': me,
      'GET /oauth/consent\\?.*': () => info(),
      'POST /oauth/consent': () => ({ redirect: 'https://claude.ai/api/mcp/auth_callback?code=c' }),
    });
    renderAt(<ConsentPage />, `/oauth/consent${SEARCH}`);
    expect(await screen.findByText('Angemeldet als sven')).toBeTruthy();
    expect(await screen.findByText('claude.ai')).toBeTruthy();
    expect(screen.queryByText(/läuft auf einem Rechner/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Zugriff erlauben' }));
    await waitFor(() => expect(go).toHaveBeenCalledWith('https://claude.ai/api/mcp/auth_callback?code=c'));
    const post = calls.find((c) => c.method === 'POST')!;
    expect(post.body).toMatchObject({ allow: true, projectIds: null, params: { client_id: 'hm_c_1', state: 'xyz' } });
  });

  it('limits access to picked projects', async () => {
    const go = vi.spyOn(leave, 'to').mockImplementation(() => undefined);
    const calls = mockApi({
      'GET /auth/me': me,
      'GET /oauth/consent\\?.*': () => info(true),
      'POST /oauth/consent': () => ({ redirect: 'http://localhost:1/cb?code=c' }),
    });
    renderAt(<ConsentPage />, `/oauth/consent${SEARCH}`);
    expect(await screen.findByText(/läuft auf einem Rechner/)).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Nur ausgewählte Projekte'));
    const allow = screen.getByRole('button', { name: 'Zugriff erlauben' }) as HTMLButtonElement;
    expect(allow.disabled).toBe(true);
    fireEvent.click(screen.getByLabelText(/HIVE/));
    fireEvent.click(screen.getByLabelText(/COZY/));
    fireEvent.click(screen.getByLabelText(/COZY/));
    fireEvent.click(allow);
    await waitFor(() => expect(go).toHaveBeenCalled());
    expect(calls.find((c) => c.method === 'POST')!.body).toMatchObject({ allow: true, projectIds: ['p1'] });
  });

  it('denies and shows errors from the server', async () => {
    const go = vi.spyOn(leave, 'to').mockImplementation(() => undefined);
    let fail = true;
    mockApi({
      'GET /auth/me': me,
      'GET /oauth/consent\\?.*': () => info(),
      'POST /oauth/consent': () =>
        fail ? ((fail = false), status(400, 'redirect_uri passt nicht zum Client')) : { redirect: 'https://claude.ai/x?error=access_denied' },
    });
    renderAt(<ConsentPage />, `/oauth/consent${SEARCH}`);
    fireEvent.click(await screen.findByRole('button', { name: 'Ablehnen' }));
    expect(await screen.findByText('redirect_uri passt nicht zum Client')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Ablehnen' }));
    await waitFor(() => expect(go).toHaveBeenCalledWith('https://claude.ai/x?error=access_denied'));
  });

  it('reports an invalid request and an unreachable server', async () => {
    mockApi({ 'GET /auth/me': me, 'GET /oauth/consent\\?.*': () => status(404, 'Unbekannter Client') });
    const { unmount } = renderAt(<ConsentPage />, `/oauth/consent${SEARCH}`);
    expect(await screen.findByText('Unbekannter Client')).toBeTruthy();
    unmount();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (u: string) =>
        String(u).includes('/oauth/') ? Promise.reject(new Error('offline')) : new Response(JSON.stringify(me())),
      ),
    );
    renderAt(<ConsentPage />, `/oauth/consent${SEARCH}`);
    expect(await screen.findByText('Server nicht erreichbar')).toBeTruthy();
  });

  it('sends you to the login first and comes back after it', async () => {
    let signedIn = false;
    mockApi({
      'GET /auth/me': () => (signedIn ? me() : status(401)),
      'GET /auth/status': () => ({ setupRequired: false }),
      'POST /auth/login': () => ((signedIn = true), { mfaRequired: false }),
      'GET /oauth/consent\\?.*': () => info(),
    });
    renderAt(<App />, `/oauth/consent${SEARCH}`);
    fireEvent.change(await screen.findByLabelText('Benutzername'), { target: { value: 'sven' } });
    fireEvent.change(screen.getByLabelText('Passwort'), { target: { value: 'x' } });
    fireEvent.click(screen.getByRole('button', { name: 'Anmelden' }));
    expect(await screen.findByRole('button', { name: 'Zugriff erlauben' })).toBeTruthy();
  });

  it('really leaves the app with window.location', () => {
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    leave.to('https://claude.ai/cb');
    expect(assign).toHaveBeenCalledWith('https://claude.ai/cb');
  });
});

describe('Verbundene Apps', () => {
  const grant = { id: 'g1', clientName: 'Claude', projects: null, createdAt: '2026-12-11T10:00:00Z', lastUsedAt: null };

  it('lists connections and disconnects one', async () => {
    mockApi({
      'GET /auth/me': me,
      'GET /oauth/grants': () => [grant, { ...grant, id: 'g2', clientName: 'Claude Code', projects: ['HIVE'], lastUsedAt: '2026-12-11T11:00:00Z' }],
      'DELETE /oauth/grants/:id': () => undefined,
    });
    renderAt(<SecurityPage />, '/settings/security');
    expect(await screen.findByText('Claude Code')).toBeTruthy();
    expect(screen.getByText(/Alle Projekte · verbunden/)).toBeTruthy();
    expect(screen.getByText(/Projekte: HIVE · verbunden .* · zuletzt/)).toBeTruthy();
    expect(screen.getByText(`${window.location.origin}/api/mcp`)).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: 'Trennen' })[0]!);
    await waitFor(() => expect(screen.queryByText('Alle Projekte', { exact: false })).toBeNull());
  });

  it('shows the empty and error state and copies the address', async () => {
    const writeText = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('denied'));
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    mockApi({ 'GET /auth/me': me, 'GET /oauth/grants': () => [] });
    const { unmount } = renderAt(<SecurityPage />, '/settings/security');
    expect(await screen.findByText('Noch nichts verbunden')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Kopieren' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/api/mcp`));
    fireEvent.click(screen.getByRole('button', { name: 'Kopieren' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(2));
    unmount();
    mockApi({ 'GET /auth/me': me, 'GET /oauth/grants': () => status(500) });
    renderAt(<SecurityPage />, '/settings/security');
    expect(await screen.findByText('Verbindungen konnten nicht geladen werden')).toBeTruthy();
  });
});
