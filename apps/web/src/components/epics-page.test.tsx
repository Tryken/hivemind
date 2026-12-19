import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const mocks = vi.hoisted(() => ({
  epics: { isPending: false, isError: false, data: [] as unknown[], refetch: vi.fn(), error: null as unknown },
  board: { data: undefined as unknown },
  create: vi.fn(),
  rename: vi.fn(),
  remove: vi.fn(),
  assign: vi.fn(),
}));

vi.mock('../api/epics', async (orig) => ({
  ...(await orig<typeof import('../api/epics')>()),
  useEpics: () => mocks.epics,
  useEpicActions: () => ({
    create: { mutate: mocks.create, isPending: false },
    rename: { mutate: mocks.rename, isPending: false },
    remove: { mutate: mocks.remove },
    assign: { mutate: mocks.assign },
  }),
}));
vi.mock('../api/board', () => ({ useBoard: () => mocks.board }));

import { EpicsPage } from '../pages/EpicsPage';

const epic = {
  id: 'e1',
  projectId: 'p',
  name: 'Login',
  createdAt: '',
  progress: { doneTickets: 1, totalTickets: 2, donePoints: 3, totalPoints: 8 },
};
const view = () =>
  render(
    <MemoryRouter initialEntries={['/p/HIVE/epics']}>
      <Routes>
        <Route path="/p/:projectKey/epics" element={<EpicsPage />} />
      </Routes>
    </MemoryRouter>,
  );

describe('EpicsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.epics = { isPending: false, isError: false, data: [], refetch: vi.fn(), error: null };
    mocks.board = {
      data: {
        columns: [
          { id: 'c1', name: 'Fertig' },
          { id: 'c2', name: 'Bereit' },
        ],
        tickets: [
          { id: 't1', key: 'HIVE-1', title: 'Eins', epicId: 'e1', columnId: 'c1', storyPoints: 3 },
          { id: 't2', key: 'HIVE-2', title: 'Zwei', epicId: 'e1', columnId: 'c2', storyPoints: 5 },
        ],
      },
    };
  });

  it('shows skeleton, error and empty states', () => {
    mocks.epics = { ...mocks.epics, isPending: true };
    const a = view();
    expect(screen.getByLabelText('Lädt')).toBeTruthy();
    a.unmount();
    mocks.epics = { ...mocks.epics, isPending: false, isError: true, error: new Error('kaputt') };
    const b = view();
    expect(screen.getByText('kaputt')).toBeTruthy();
    b.unmount();
    mocks.epics = { ...mocks.epics, isError: false };
    view();
    expect(screen.getByText('Noch keine Epics')).toBeTruthy();
  });

  it('creates an epic', () => {
    view();
    fireEvent.change(screen.getByLabelText('Epic-Name'), { target: { value: 'Suche' } });
    fireEvent.click(screen.getByRole('button', { name: 'Epic anlegen' }));
    expect(mocks.create).toHaveBeenCalledWith('Suche');
  });

  it('lists tickets with progress, removes a ticket, renames and deletes the epic', () => {
    mocks.epics = { ...mocks.epics, data: [epic] };
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    view();
    expect(screen.getByText('1 von 2 fertig · 3 von 8 Punkten')).toBeTruthy();
    expect(screen.getByText('HIVE-2')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('HIVE-2 aus Epic entfernen'));
    expect(mocks.assign).toHaveBeenCalledWith({ ticketKey: 'HIVE-2', epicId: null });
    fireEvent.click(screen.getByLabelText('Login löschen'));
    expect(mocks.remove).toHaveBeenCalledWith('e1');
    fireEvent.click(screen.getByLabelText('Login umbenennen'));
    const input = screen.getAllByLabelText('Epic-Name')[1]!;
    fireEvent.change(input, { target: { value: 'Anmeldung' } });
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(mocks.rename).toHaveBeenCalledWith({ id: 'e1', name: 'Anmeldung' }, expect.anything());
    fireEvent.click(screen.getByRole('button', { name: 'Abbrechen' }));
    expect(screen.queryByRole('button', { name: 'Speichern' })).toBeNull();
  });
});
