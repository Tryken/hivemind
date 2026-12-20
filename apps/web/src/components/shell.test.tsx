import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { configSources, resolveAgentConfig, type Notification } from '@ab/shared';
import { mockApi, renderAt, status } from '../test-utils';
import { NotificationBell } from './NotificationBell';
import { CommandPalette } from './CommandPalette';
import { ProjectSettingsPage } from '../pages/ProjectSettingsPage';
import { BoardPage } from '../pages/BoardPage';
import { board } from '../board/logic.test';
import { useUi } from '../stores/ui';
import { patchNotifications } from '../board/logic';

const AGENT_VIEW = { effective: resolveAgentConfig(), sources: configSources(), file: null };

afterEach(() => {
  vi.unstubAllGlobals();
  act(() => useUi.setState({ paletteOpen: false, bellOpen: false }));
});

const note = (over: Partial<Notification>): Notification => ({
  id: 'n1',
  kind: 'question',
  title: 'Consultant hat eine Frage',
  ticketKey: 'CBS-1',
  projectKey: 'CBS',
  read: false,
  createdAt: new Date().toISOString(),
  ...over,
});

describe('NotificationBell', () => {
  it('counts unread entries, opens and jumps to the ticket', async () => {
    const calls = mockApi({
      'GET /notifications': () => [
        note({}),
        note({
          id: 'n2',
          kind: 'ready',
          title: 'Bereit zum Testen',
          read: true,
          createdAt: new Date(Date.now() - 3 * 3600e3).toISOString(),
        }),
        note({
          id: 'n3',
          kind: 'limit',
          title: 'Limit erreicht',
          ticketKey: null,
          projectKey: null,
          createdAt: '2026-01-01T00:00:00Z',
        }),
        note({
          id: 'n4',
          kind: 'failed',
          title: 'Lauf fehlgeschlagen',
          createdAt: new Date(Date.now() - 5 * 60e3).toISOString(),
        }),
        note({ id: 'n5', kind: 'reply', title: 'Antwort', read: true }),
      ],
      'POST /notifications/read': () => undefined,
    });
    renderAt(<NotificationBell />, '/', '/');
    const bell = await screen.findByRole('button', { name: 'Benachrichtigungen, 3 ungelesen' });
    fireEvent.click(bell);
    expect(screen.getByText(/vor 3 Std/)).toBeTruthy();
    expect(screen.getByText(/vor 5 Min/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Alle gelesen' }));
    fireEvent.click(screen.getByText('Consultant hat eine Frage'));
    await screen.findByTestId('elsewhere');
    expect(calls.filter((c) => c.path === '/notifications/read').map((c) => c.body)).toEqual([
      { ids: 'all' },
      { ids: ['n1'] },
    ]);
  });

  it('shows an empty list', async () => {
    mockApi({ 'GET /notifications': () => [] });
    renderAt(<NotificationBell />, '/');
    fireEvent.click(await screen.findByRole('button', { name: 'Benachrichtigungen' }));
    expect(await screen.findByText(/Noch nichts/)).toBeTruthy();
  });

  it('patches the list from live events', () => {
    const list = [note({})];
    expect(patchNotifications(list, { name: 'notification.created', data: note({ id: 'x' }) })).toHaveLength(2);
    expect(patchNotifications(list, { name: 'notification.created', data: note({}) })).toBe(list);
    expect(patchNotifications(list, { name: 'notifications.read', data: { ids: 'all' } })[0]!.read).toBe(true);
    expect(patchNotifications(list, { name: 'notifications.read', data: { ids: ['other'] } })[0]!.read).toBe(false);
    expect(patchNotifications(list, { name: 'ticket.deleted', data: { id: 'a', projectId: 'p' } })).toBe(list);
  });
});

describe('CommandPalette', () => {
  it('opens with Ctrl+K, filters and runs an entry', async () => {
    mockApi({ 'GET /projects': () => [board().project] });
    const { client } = renderAt(<CommandPalette />, '/', '/');
    client.setQueryData(['board', 'CBS'], board());
    await waitFor(() => expect(client.getQueryData(['projects'])).toBeTruthy());
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    const input = await screen.findByLabelText('Suche');
    fireEvent.change(input, { target: { value: 'zzz' } });
    expect(screen.getByText(/Nichts gefunden/)).toBeTruthy();
    fireEvent.change(input, { target: { value: 'cozy' } });
    expect(screen.getByText('Cozy')).toBeTruthy();
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    fireEvent.keyDown(input, { key: 'x' });
    fireEvent.mouseEnter(screen.getByText('Cozy: Einstellungen'));
    fireEvent.keyDown(input, { key: 'Enter' });
    await screen.findByTestId('elsewhere');
  });

  it('lists tickets and closes with Escape or a click outside', async () => {
    mockApi({ 'GET /projects': () => [] });
    const { client } = renderAt(<CommandPalette />, '/');
    client.setQueryData(['board', 'CBS'], board());
    act(() => useUi.getState().setPalette(true));
    fireEvent.change(await screen.findByLabelText('Suche'), { target: { value: 'CBS-2' } });
    expect(screen.getByText('2')).toBeTruthy();
    fireEvent.keyDown(screen.getByLabelText('Suche'), { key: 'Escape' });
    await waitFor(() => expect(useUi.getState().paletteOpen).toBe(false));
    act(() => useUi.getState().setPalette(true));
    fireEvent.click(await screen.findByText('Projekt anlegen'));
    expect(useUi.getState().paletteOpen).toBe(false);
  });
});

const SECTION_ROUTE = '/p/:projectKey/settings/:section?';

describe('ProjectSettingsPage', () => {
  it('loads, validates and saves settings', async () => {
    const calls = mockApi({
      'GET /projects/CBS/settings': () => ({ ...board().project, projectDoc: '# Ziel', agentConfig: AGENT_VIEW }),
      'PATCH /projects/CBS': (b) => ({ ...board().project, ...(b as object) }),
      'GET /server/claude-token': () => ({ present: false, updatedAt: null }),
    });
    renderAt(<ProjectSettingsPage />, '/p/CBS/settings/allgemein', SECTION_ROUTE);
    const name = await screen.findByLabelText('Projektname');
    expect((screen.getByRole('button', { name: 'Verwerfen' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(name, { target: { value: 'Cozy 2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'PATCH')).toBe(true));
    // only this section's fields are sent
    expect(calls.find((c) => c.method === 'PATCH')!.body).toEqual({
      name: 'Cozy 2',
      paused: false,
      projectDoc: '# Ziel',
      archiveAfterDays: null,
    });
  });

  it('HIVE-267: shows exactly one section navigation', async () => {
    mockApi({
      'GET /projects/CBS/settings': () => ({ ...board().project, projectDoc: '# Ziel', agentConfig: AGENT_VIEW }),
      'GET /server/claude-token': () => ({ present: false, updatedAt: null }),
    });
    renderAt(<ProjectSettingsPage />, '/p/CBS/settings/allgemein', SECTION_ROUTE);
    await screen.findByLabelText('Projektname');
    expect(screen.getAllByRole('navigation')).toHaveLength(1);
    expect(screen.getAllByRole('list')).toHaveLength(1);
  });

  it('validates the agent count and warns about 0', async () => {
    mockApi({
      'GET /projects/CBS/settings': () => ({ ...board().project, projectDoc: '', agentConfig: AGENT_VIEW }),
    });
    renderAt(<ProjectSettingsPage />, '/p/CBS/settings/agenten', SECTION_ROUTE);
    const max = await screen.findByLabelText('Max');
    fireEvent.change(max, { target: { value: '0' } });
    expect(await screen.findByText(/Mit 0 Agenten startet nichts/)).toBeTruthy();
    fireEvent.change(max, { target: { value: '12' } });
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(await screen.findByText(/maxParallelAgents/)).toBeTruthy();
  });

  it('redirects /settings to allgemein and marks the active section', async () => {
    mockApi({
      'GET /projects/CBS/settings': () => ({ ...board().project, projectDoc: '', agentConfig: AGENT_VIEW }),
    });
    renderAt(<ProjectSettingsPage />, '/p/CBS/settings', SECTION_ROUTE);
    await screen.findByLabelText('Projektname');
    expect(screen.getByRole('link', { name: 'Allgemein' }).getAttribute('aria-current')).toBe('page');
  });

  it('asks before leaving a section with unsaved changes', async () => {
    mockApi({
      'GET /projects/CBS/settings': () => ({ ...board().project, projectDoc: '', agentConfig: AGENT_VIEW }),
    });
    renderAt(<ProjectSettingsPage />, '/p/CBS/settings/allgemein', SECTION_ROUTE);
    fireEvent.change(await screen.findByLabelText('Projektname'), { target: { value: 'Neu' } });
    fireEvent.input(screen.getByLabelText('Projektname'));
    expect(await screen.findByText('Ungespeicherte Änderungen', { selector: 'span' })).toBeTruthy();
    fireEvent.click(screen.getByRole('link', { name: 'Budget' }));
    expect(await screen.findByRole('dialog')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Weiter bearbeiten' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('link', { name: 'Budget' }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Verwerfen' }).at(-1)!);
    expect(await screen.findByLabelText('Tagesbudget (Tokens)')).toBeTruthy();
  });

  it('warns about a budget of 0', async () => {
    mockApi({
      'GET /projects/CBS/settings': () => ({ ...board().project, projectDoc: '', agentConfig: AGENT_VIEW }),
    });
    renderAt(<ProjectSettingsPage />, '/p/CBS/settings/budget', SECTION_ROUTE);
    fireEvent.change(await screen.findByLabelText('Tagesbudget (Tokens)'), { target: { value: '0' } });
    expect(await screen.findByText(/Ein Budget von 0/)).toBeTruthy();
  });

  it('closes the leave dialog with Escape and saves before switching', async () => {
    const calls = mockApi({
      'GET /projects/CBS/settings': () => ({ ...board().project, projectDoc: '', agentConfig: AGENT_VIEW }),
      'PATCH /projects/CBS': (b) => ({ ...board().project, ...(b as object) }),
    });
    renderAt(<ProjectSettingsPage />, '/p/CBS/settings/allgemein', SECTION_ROUTE);
    fireEvent.change(await screen.findByLabelText('Projektname'), { target: { value: 'Neu' } });
    fireEvent.click(screen.getByRole('link', { name: 'Budget' }));
    fireEvent.keyDown(await screen.findByRole('dialog'), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('link', { name: 'Budget' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Speichern und wechseln' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'PATCH')).toBe(true));
    expect(await screen.findByLabelText('Tagesbudget (Tokens)')).toBeTruthy();
  });

  it('keeps the server option disabled without a token', async () => {
    mockApi({
      'GET /projects/CBS/settings': () => ({ ...board().project, projectDoc: '', agentConfig: AGENT_VIEW }),
      'GET /server/claude-token': () => ({ present: false, updatedAt: null }),
    });
    renderAt(<ProjectSettingsPage />, '/p/CBS/settings/ordner', SECTION_ROUTE);
    expect(((await screen.findByRole('option', { name: 'Server' })) as HTMLOptionElement).disabled).toBe(true);
  });

  it('sets, replaces and deletes the server token without ever showing it', async () => {
    let present: { present: boolean; updatedAt: string | null } = { present: false, updatedAt: null };
    const calls = mockApi({
      'GET /projects/CBS/settings': () => ({ ...board().project, projectDoc: '', agentConfig: AGENT_VIEW }),
      'GET /server/claude-token': () => present,
      'PUT /server/claude-token': () => (present = { present: true, updatedAt: '2026-01-02T10:00:00Z' }),
      'DELETE /server/claude-token': () => (present = { present: false, updatedAt: null }),
    });
    renderAt(<ProjectSettingsPage />, '/p/CBS/settings/ordner', SECTION_ROUTE);
    expect((await screen.findByTestId('token-status')).textContent).toMatch(/Noch kein Token/);
    fireEvent.click(screen.getByRole('button', { name: 'Token speichern' }));
    expect(await screen.findByText('Token ist zu kurz')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Token'), { target: { value: 'sk-ant-oat01-geheim-geheim-geheim' } });
    fireEvent.click(screen.getByRole('button', { name: 'Token speichern' }));
    await waitFor(() => expect(screen.getByTestId('token-status').textContent).toMatch(/Token vorhanden/));
    expect(document.body.textContent).not.toContain('geheim');
    expect(calls.find((c) => c.method === 'PUT')!.body).toEqual({ token: 'sk-ant-oat01-geheim-geheim-geheim' });
    expect((screen.getByRole('option', { name: 'Server' }) as HTMLOptionElement).disabled).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Token löschen' }));
    await waitFor(() => expect(screen.getByTestId('token-status').textContent).toMatch(/Noch kein Token/));
  });

  it('shows token errors', async () => {
    mockApi({
      'GET /projects/CBS/settings': () => ({ ...board().project, projectDoc: '', agentConfig: AGENT_VIEW }),
      'GET /server/claude-token': () => ({ present: false, updatedAt: null }),
      'PUT /server/claude-token': () => status(400, 'nein'),
    });
    renderAt(<ProjectSettingsPage />, '/p/CBS/settings/ordner', SECTION_ROUTE);
    fireEvent.change(await screen.findByLabelText('Token'), { target: { value: 'x'.repeat(30) } });
    fireEvent.click(screen.getByRole('button', { name: 'Token speichern' }));
    expect(await screen.findByText('nein')).toBeTruthy();
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new Error('offline'))),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Token speichern' }));
    expect(await screen.findByText('Server nicht erreichbar')).toBeTruthy();
  });

  it('shows an error state when the token status cannot be loaded', async () => {
    mockApi({
      'GET /projects/CBS/settings': () => ({ ...board().project, projectDoc: '', agentConfig: AGENT_VIEW }),
      'GET /server/claude-token': () => status(500, 'Token-Status kaputt'),
    });
    renderAt(<ProjectSettingsPage />, '/p/CBS/settings/ordner', SECTION_ROUTE);
    expect(await screen.findByText('Token-Status kaputt')).toBeTruthy();
  });

  it('shows server errors and load errors', async () => {
    mockApi({
      'GET /projects/CBS/settings': () => ({ ...board().project, projectDoc: '', agentConfig: AGENT_VIEW }),
      'PATCH /projects/CBS': () => status(400, 'kaputt'),
    });
    renderAt(<ProjectSettingsPage />, '/p/CBS/settings/allgemein', SECTION_ROUTE);
    fireEvent.click(await screen.findByRole('button', { name: 'Speichern' }));
    expect(await screen.findByText('kaputt')).toBeTruthy();
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new Error('offline'))),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(await screen.findByText('Server nicht erreichbar')).toBeTruthy();
  });

  it('shows an error state', async () => {
    mockApi({ 'GET /projects/CBS/settings': () => status(404, 'Projekt nicht gefunden') });
    renderAt(<ProjectSettingsPage />, '/p/CBS/settings/allgemein', SECTION_ROUTE);
    expect(await screen.findByText('Projekt nicht gefunden')).toBeTruthy();
  });
});

describe('Board columns and attachments', () => {
  it('adds, renames and deletes columns', async () => {
    const b = { ...board(), tickets: board().tickets.filter((t) => t.columnId === 'a') };
    const calls = mockApi({
      'GET /projects/CBS/board': () => b,
      'POST /projects/CBS/columns': (body) => ({
        id: 'c',
        projectId: 'p',
        name: (body as { name: string }).name,
        position: 2,
        triggerRole: null,
        queuePriority: 2,
      }),
      'PATCH /columns/:id': () => [],
      'DELETE /columns/:id': () => status(409, 'Die Spalte enthält noch Tickets'),
    });
    renderAt(<BoardPage />, '/p/CBS', '/p/:projectKey');
    fireEvent.click(await screen.findByRole('button', { name: 'Spalte hinzufügen' }));
    const input = screen.getByLabelText('Name der neuen Spalte');
    fireEvent.change(input, { target: { value: 'Review' } });
    fireEvent.submit(input);
    fireEvent.doubleClick(screen.getByText('Bereit'));
    const rename = screen.getByLabelText('Spaltenname');
    fireEvent.change(rename, { target: { value: 'Startklar' } });
    fireEvent.keyDown(rename, { key: 'Enter' });
    fireEvent.doubleClick(screen.getByText('Bereit'));
    fireEvent.click(screen.getByRole('button', { name: 'Spalte Bereit löschen' }));
    fireEvent.doubleClick(screen.getByText('Neu'));
    fireEvent.keyDown(screen.getByLabelText('Spaltenname'), { key: 'Escape' });
    await waitFor(() =>
      expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual(
        expect.arrayContaining(['POST /projects/CBS/columns', 'PATCH /columns/b', 'DELETE /columns/b']),
      ),
    );
  });

  it('uploads an attachment from the panel', async () => {
    const b = board();
    const detail = { ticket: b.tickets[0]!, comments: [], attachments: [] };
    mockApi({
      'GET /projects/CBS/board': () => b,
      'GET /tickets/:key': () => detail,
      'POST /tickets/:key/attachments': () => ({
        id: 'a9',
        ticketId: '1',
        fileName: 'bild.png',
        mimeType: 'image/png',
        sizeBytes: 3 * 1024 * 1024,
        createdAt: '',
      }),
    });
    renderAt(<BoardPage />, '/p/CBS/t/CBS-1', '/p/:projectKey/t/:ticketKey');
    fireEvent.click(await screen.findByRole('tab', { name: /Anhänge/ }));
    expect(await screen.findByText(/Keine Anhänge/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Datei anhängen' }));
    fireEvent.change(screen.getByLabelText('Datei auswählen'), {
      target: { files: [new File(['x'], 'bild.png', { type: 'image/png' })] },
    });
    expect(await screen.findByText('bild.png')).toBeTruthy();
    expect(screen.getByText('3,0 MB')).toBeTruthy();
  });

  it('shows meta placeholders and switches between the tabs', async () => {
    const b = board();
    mockApi({
      'GET /projects/CBS/board': () => b,
      'GET /tickets/:key': () => ({ ticket: b.tickets[0]!, comments: [], attachments: [] }),
      'GET /tickets/:key/runs': () => [],
    });
    renderAt(<BoardPage />, '/p/CBS/t/CBS-1', '/p/:projectKey/t/:ticketKey');
    const history = await screen.findByRole('tab', { name: /Verlauf/ });
    expect(history.getAttribute('aria-selected')).toBe('true');
    expect(screen.getByText('Noch keine Kommentare.')).toBeTruthy();
    expect(screen.getByText('Rechner')).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: /Lauf/ }));
    expect(await screen.findByText('Noch keine Daten.')).toBeTruthy();
    expect(screen.queryByText('Noch keine Kommentare.')).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: /Anhänge/ }));
    expect(await screen.findByText(/Keine Anhänge/)).toBeTruthy();
    expect(screen.queryByText('Noch keine Daten.')).toBeNull();
  });

  it('reports a failed upload', async () => {
    const b = board();
    mockApi({
      'GET /projects/CBS/board': () => b,
      'GET /tickets/:key': () => ({ ticket: b.tickets[0]!, comments: [], attachments: [] }),
      'POST /tickets/:key/attachments': () => status(413, 'Datei ist größer als 20 MB'),
    });
    renderAt(<BoardPage />, '/p/CBS/t/CBS-1', '/p/:projectKey/t/:ticketKey');
    fireEvent.click(await screen.findByRole('tab', { name: /Anhänge/ }));
    fireEvent.change(await screen.findByLabelText('Datei auswählen'), {
      target: { files: [new File(['x'], 'big.bin')] },
    });
    fireEvent.change(screen.getByLabelText('Datei auswählen'), { target: { files: [] } });
    await waitFor(() => expect(screen.queryByText('big.bin')).toBeNull());
  });
});
