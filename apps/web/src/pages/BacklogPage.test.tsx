import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BacklogPage } from './BacklogPage';

const createMutate = vi.fn();
const moveMutate = vi.fn();
const moveTicket = vi.fn();
const refetch = vi.fn();
let board: { isPending: boolean; isError: boolean; error?: Error; data?: unknown; refetch: () => void };
let dragEnd: ((e: unknown) => void) | undefined;

vi.mock('../api/board', () => ({
  keys: { board: (k: string) => ['board', k] },
  boardApi: { moveTicket: (...a: unknown[]) => moveTicket(...a) },
  useBoard: () => board,
  useCreateTicket: () => ({ mutate: createMutate }),
  useMoveTicket: () => ({ mutate: moveMutate }),
}));
vi.mock('../ui/toast', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('@dnd-kit/core', async (orig) => {
  const m = await orig<typeof import('@dnd-kit/core')>();
  return {
    ...m,
    DndContext: (p: { onDragEnd: (e: unknown) => void; children: unknown }) => {
      dragEnd = p.onDragEnd;
      return <>{p.children as never}</>;
    },
  };
});

const col = (id: string, name: string, kind = 'normal') => ({ id, name, kind, position: 0, triggerRole: null });
const tk = (n: number, over: object = {}) => ({
  id: `t${n}`,
  key: `HIVE-${n}`,
  title: `Idee ${n}`,
  columnId: 'b',
  position: n,
  description: '',
  storyPoints: null,
  tags: [],
  type: 'story',
  priority: 3,
  ...over,
});
const data = (tickets: object[]) => ({
  project: { key: 'HIVE' },
  columns: [col('b', 'Backlog', 'backlog'), col('n', 'Neu'), col('r', 'Bereit')],
  tickets,
});

const ui = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/p/HIVE/backlog']}>
        <Routes>
          <Route path="/p/:projectKey/backlog" element={<BacklogPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );

beforeEach(() => {
  vi.clearAllMocks();
  moveTicket.mockResolvedValue({});
  board = { isPending: false, isError: false, data: data([]), refetch };
});

describe('BacklogPage (HIVE-131)', () => {
  it('shows a skeleton while loading', () => {
    board = { isPending: true, isError: false, refetch };
    expect(ui().container.querySelector('[aria-busy="true"]')).toBeTruthy();
  });

  it('shows an error with retry', () => {
    board = { isPending: false, isError: true, error: new Error('kaputt'), refetch };
    ui();
    fireEvent.click(screen.getByRole('button'));
    expect(refetch).toHaveBeenCalled();
  });

  it('shows the empty state', () => {
    ui();
    expect(screen.getByText('Der Backlog ist leer')).toBeTruthy();
  });

  it('creates a ticket in the backlog column on Enter', () => {
    ui();
    const input = screen.getByLabelText('Neues Ticket');
    fireEvent.change(input, { target: { value: '  Neue Idee ' } });
    fireEvent.submit(input.closest('form')!);
    expect(createMutate).toHaveBeenCalledWith({ title: 'Neue Idee', columnId: 'b' });
    expect((input as HTMLInputElement).value).toBe('');
  });

  it('ignores an empty title', () => {
    ui();
    fireEvent.submit(screen.getByLabelText('Neues Ticket').closest('form')!);
    expect(createMutate).not.toHaveBeenCalled();
  });

  it('reorders through the drag end handler (pointer and keyboard)', () => {
    board.data = data([tk(1), tk(2), tk(3)]);
    ui();
    dragEnd!({ active: { id: 't1' }, over: { id: 't3' } });
    expect(moveMutate).toHaveBeenCalledWith(expect.objectContaining({ columnId: 'b', position: 2 }));
    moveMutate.mockClear();
    dragEnd!({ active: { id: 't1' }, over: { id: 't1' } });
    expect(moveMutate).not.toHaveBeenCalled();
  });

  it('sums points of the selection', () => {
    board.data = data([tk(1, { storyPoints: 3 }), tk(2, { storyPoints: 5 }), tk(3, { storyPoints: 8 })]);
    ui();
    fireEvent.click(screen.getByLabelText('HIVE-1 auswählen'));
    fireEvent.click(screen.getByLabelText('HIVE-2 auswählen'));
    expect(screen.getByText('2 ausgewählt, 8 Punkte')).toBeTruthy();
  });

  it('blocks "Nach Bereit" with a hint when description or criteria are missing', () => {
    board.data = data([tk(1), tk(2, { description: 'Text\n- [ ] Kriterium' })]);
    ui();
    fireEvent.click(screen.getByLabelText('HIVE-1 auswählen'));
    expect(screen.getByText(/Nach Bereit geht nicht: HIVE-1 \(Beschreibung fehlt\)/)).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Nach Bereit verschieben' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Nach Neu verschieben' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('keeps the points cell at the same column index with missing description and tags (HIVE-266)', () => {
    board.data = data([tk(1, { storyPoints: 5 }), tk(2, { storyPoints: null, tags: ['idee'] })]);
    ui();
    fireEvent.click(screen.getByLabelText('HIVE-2 auswählen'));
    const rows = screen.getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    const last = (r: HTMLElement) => r.lastElementChild as HTMLElement;
    expect(rows[0]!.children.length).toBe(rows[1]!.children.length);
    expect(last(rows[1]!).textContent).toBe('–');
    expect(last(rows[0]!).textContent).toContain('5');
    expect(rows[1]!.className).toContain('grid-cols-[');
  });

  it('moves the selection to "Bereit" when ready, "Neu" always', async () => {
    board.data = data([tk(2, { description: 'Text\n- [ ] Kriterium' })]);
    ui();
    fireEvent.click(screen.getByLabelText('HIVE-2 auswählen'));
    fireEvent.click(screen.getByText('Nach Bereit verschieben'));
    await waitFor(() => expect(moveTicket).toHaveBeenCalledWith('HIVE-2', 'r', 9999));
    fireEvent.click(screen.getByLabelText('HIVE-2 auswählen'));
    fireEvent.click(screen.getByText('Nach Neu verschieben'));
    await waitFor(() => expect(moveTicket).toHaveBeenCalledWith('HIVE-2', 'n', 9999));
  });
});
