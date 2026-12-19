import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient } from '@tanstack/react-query';
import type { Machine } from '@ab/shared';
import { mockApi, renderAt, status } from '../test-utils';
import { MachinesPage } from './MachinesPage';
import { machineKeys, patchMachines, sortMachines } from '../api/machines';
import { applyEvent } from '../live/useLiveEvents';
import { toast, Toaster } from '../ui/toast';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  toast.clear();
});

const m = (over: Partial<Machine> = {}): Machine => ({
  id: 'm1',
  name: 'Werkstatt-PC',
  online: true,
  appVersion: '0.4.0',
  lastSeenAt: null,
  revokedAt: null,
  claudeTokenEnabled: false,
  health: null,
  createdAt: '2026-12-10T10:00:00Z',
  ...over,
});
const token = 'hm_mt_' + 'a'.repeat(43);

describe('machine list helpers', () => {
  it('patches on events and sorts active and online first', () => {
    const list = [m()];
    expect(patchMachines(list, { name: 'machine.upserted', data: m({ online: false }) })[0]!.online).toBe(false);
    expect(patchMachines(list, { name: 'machine.upserted', data: m({ id: 'm2' }) })).toHaveLength(2);
    expect(patchMachines(list, { name: 'machine.deleted', data: { id: 'm1' } })).toEqual([]);
    expect(patchMachines(list, { name: 'notifications.read', data: { ids: 'all' } })).toBe(list);
    const sorted = sortMachines([
      m({ id: 'r', revokedAt: '2026-12-10T10:00:00Z' }),
      m({ id: 'off', online: false }),
      m({ id: 'on' }),
    ]);
    expect(sorted.map((x) => x.id)).toEqual(['on', 'off', 'r']);
  });

  it('applies live events to the cached list only when loaded', () => {
    const qc = new QueryClient();
    applyEvent(qc, { name: 'machine.upserted', data: m() });
    expect(qc.getQueryData(machineKeys.all)).toBeUndefined();
    qc.setQueryData(machineKeys.all, [m()]);
    applyEvent(qc, { name: 'machine.upserted', data: m({ online: false }) });
    expect(qc.getQueryData<Machine[]>(machineKeys.all)![0]!.online).toBe(false);
  });
});

describe('MachinesPage', () => {
  it('shows the empty state and registers a machine with validation', async () => {
    const calls = mockApi({
      'GET /machines': () => [],
      'POST /machines': (b) => m({ name: (b as { name: string }).name, online: false }),
    });
    render(<Toaster />);
    renderAt(<MachinesPage />, '/');
    expect(await screen.findByText('Noch kein Rechner verbunden')).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: 'Rechner hinzufügen' })[0]!);
    const form = screen.getByRole('form', { name: 'Rechner hinzufügen' });
    fireEvent.click(within(form).getByRole('button', { name: 'Rechner hinzufügen' }));
    expect(await screen.findByText('Name fehlt')).toBeTruthy();
    expect(screen.getByText('Das ist kein Rechner-Token aus der Hivemind-App')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Laptop' } });
    fireEvent.change(screen.getByLabelText('Rechner-Token'), { target: { value: token } });
    fireEvent.click(within(form).getByRole('button', { name: 'Rechner hinzufügen' }));
    expect(await screen.findByText('Laptop hinzugefügt')).toBeTruthy();
    expect(calls.find((c) => c.method === 'POST')!.body).toEqual({ name: 'Laptop', token });
    expect(await screen.findByRole('row', { name: /Laptop/ })).toBeTruthy();
    expect(screen.queryByRole('form', { name: 'Rechner hinzufügen' })).toBeNull();
  });

  it('shows server errors on the token field and can cancel', async () => {
    mockApi({ 'GET /machines': () => [], 'POST /machines': () => status(409, 'Schon zugeordnet') });
    renderAt(<MachinesPage />, '/');
    fireEvent.click((await screen.findAllByRole('button', { name: 'Rechner hinzufügen' }))[0]!);
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'X' } });
    fireEvent.change(screen.getByLabelText('Rechner-Token'), { target: { value: token } });
    fireEvent.click(within(screen.getByRole('form')).getByRole('button', { name: 'Rechner hinzufügen' }));
    expect(await screen.findByText('Schon zugeordnet')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Abbrechen' }));
    expect(await screen.findByText('Noch kein Rechner verbunden')).toBeTruthy();
  });

  const menuAction = (row: HTMLElement, name: string) => {
    fireEvent.click(within(row).getByRole('button', { name: /^Aktionen für/ }));
    fireEvent.click(within(row).getByRole('menuitem', { name }));
  };

  it('shows the offline hint in the empty state and headers without wrapping', async () => {
    mockApi({ 'GET /machines': () => [] });
    renderAt(<MachinesPage />, '/');
    expect(await screen.findByText(/Geht ein Rechner offline/)).toBeTruthy();
  });

  it('keeps table headers on one line', async () => {
    mockApi({ 'GET /machines': () => [m()] });
    renderAt(<MachinesPage />, '/');
    const head = (await screen.findByRole('columnheader', { name: 'Zuletzt gesehen' })).parentElement!;
    expect(head.className).toContain('whitespace-nowrap');
  });

  it('lists machines with status, pings, renames and revokes', async () => {
    let list = [
      m(),
      m({ id: 'm2', name: 'Laptop', online: false, appVersion: null, lastSeenAt: new Date().toISOString() }),
      m({ id: 'm3', name: 'Alt', online: false, lastSeenAt: null, revokedAt: '2026-12-01T00:00:00Z' }),
    ];
    let pingFails = false;
    mockApi({
      'GET /machines': () => list,
      'POST /machines/:id/ping': () => (pingFails ? status(503, 'Rechner ist offline') : { roundTripMs: 12 }),
      'PATCH /machines/:id': (b) => (list = list.map((x) => (x.id === 'm1' ? { ...x, ...(b as object) } : x)))[0],
      'DELETE /machines/:id': () => ({ ...list[0]!, revokedAt: '2026-12-10T12:00:00Z' }),
    });
    render(<Toaster />);
    renderAt(<MachinesPage />, '/');
    const row = await screen.findByRole('row', { name: /Werkstatt-PC/ });
    expect(within(row).getByText('Online')).toBeTruthy();
    expect(within(screen.getByRole('row', { name: /Laptop/ })).getByText('gerade eben')).toBeTruthy();
    expect(within(screen.getByRole('row', { name: /Alt/ })).getByText('Gesperrt')).toBeTruthy();
    expect(within(screen.getByRole('row', { name: /Alt/ })).getByText('noch nie')).toBeTruthy();

    // HIVE-266: row actions live in the "…" menu
    expect(within(row).queryByRole('button', { name: 'Verbindung testen' })).toBeNull();
    menuAction(row, 'Verbindung testen');
    expect(await screen.findByText('Antwortzeit 12 ms')).toBeTruthy();
    pingFails = true;
    menuAction(row, 'Verbindung testen');
    expect(await screen.findByText('Werkstatt-PC antwortet nicht')).toBeTruthy();

    // rename: unchanged name just closes the editor, a new one saves
    menuAction(row, 'Umbenennen');
    fireEvent.click(within(row).getByRole('button', { name: 'Speichern' }));
    menuAction(row, 'Umbenennen');
    fireEvent.change(within(row).getByLabelText('Neuer Name'), { target: { value: 'Werkstatt' } });
    fireEvent.click(within(row).getByRole('button', { name: 'Speichern' }));
    expect(await screen.findByRole('row', { name: /Werkstatt\b/ })).toBeTruthy();

    vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    const r = screen.getByRole('row', { name: /Werkstatt/ });
    menuAction(r, 'Sperren');
    menuAction(r, 'Sperren');
    await waitFor(() => expect(screen.getAllByText('Gesperrt')).toHaveLength(2));
  });

  it('updates the app of a machine and reports every outcome (HIVE-49)', async () => {
    const answers: unknown[] = [
      { result: 'installing', version: '0.2.0' },
      { result: 'current', version: '0.1.0' },
      { result: 'current' },
      { result: 'busy' },
      { result: 'dev' },
      status(503, 'Rechner ist offline'),
    ];
    mockApi({ 'GET /machines': () => [m()], 'POST /machines/:id/update': () => answers.shift() });
    render(<Toaster />);
    renderAt(<MachinesPage />, '/');
    const row = await screen.findByRole('row', { name: /Werkstatt-PC/ });
    const click = () => menuAction(row, 'App aktualisieren');
    click();
    expect(await screen.findByText('Werkstatt-PC aktualisiert auf v0.2.0')).toBeTruthy();
    click();
    expect(await screen.findByText('v0.1.0')).toBeTruthy();
    click();
    await waitFor(() => expect(screen.getAllByText('Werkstatt-PC ist aktuell').length).toBeGreaterThan(1));
    click();
    expect(await screen.findByText('Werkstatt-PC arbeitet gerade')).toBeTruthy();
    click();
    expect(await screen.findByText('Werkstatt-PC kann sich nicht aktualisieren')).toBeTruthy();
    click();
    expect(await screen.findByText('Werkstatt-PC antwortet nicht')).toBeTruthy();
  });

  it('reports rename and revoke errors', async () => {
    mockApi({
      'GET /machines': () => [m()],
      'PATCH /machines/:id': () => status(400, 'Name zu lang'),
      'DELETE /machines/:id': () => status(404, 'Rechner nicht gefunden'),
    });
    render(<Toaster />);
    renderAt(<MachinesPage />, '/');
    const row = await screen.findByRole('row', { name: /Werkstatt-PC/ });
    menuAction(row, 'Umbenennen');
    fireEvent.change(within(row).getByLabelText('Neuer Name'), { target: { value: 'Neu' } });
    fireEvent.click(within(row).getByRole('button', { name: 'Speichern' }));
    expect(await screen.findByText('Name zu lang')).toBeTruthy();
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    menuAction(row, 'Sperren');
    expect(await screen.findByText('Rechner nicht gefunden')).toBeTruthy();
  });

  it('shows skeleton, then an error state with retry', async () => {
    mockApi({ 'GET /machines': () => new Response('x', { status: 500 }) });
    renderAt(<MachinesPage />, '/');
    expect(screen.getByLabelText('Lädt')).toBeTruthy();
    expect(await screen.findByRole('alert')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }));
  });
});
