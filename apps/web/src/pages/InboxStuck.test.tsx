import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { StuckItem } from '@ab/shared';
import { StuckSection } from './InboxPage';

const start = vi.fn();
const refetch = vi.fn();
let query: { isPending: boolean; isError: boolean; data: StuckItem[] | undefined; refetch: () => void };

vi.mock('../api/runs', () => ({ useStartRun: () => ({ mutate: start, isPending: false }), useAnswer: () => ({}) }));
vi.mock('../api/waitReasons', () => ({ useStuckTickets: () => query }));

const item: StuckItem = {
  ticketKey: 'HIVE-5',
  projectKey: 'HIVE',
  title: 'Hängendes Ticket',
  reason: { type: 'stuck', text: 'hängt seit 20 Min, kein Lauf', detail: 'x', since: '2026-01-01T00:00:00Z' },
};

const ui = () =>
  render(
    <MemoryRouter>
      <StuckSection />
    </MemoryRouter>,
  );

beforeEach(() => {
  start.mockClear();
  query = { isPending: false, isError: false, data: undefined, refetch };
});

describe('inbox "Hängt" section', () => {
  it('shows a skeleton while loading', () => {
    query.isPending = true;
    ui();
    expect(screen.getByLabelText('Hängende Tickets laden')).toBeTruthy();
  });
  it('shows an error with retry', () => {
    query.isError = true;
    ui();
    fireEvent.click(screen.getByRole('button'));
    expect(refetch).toHaveBeenCalled();
  });
  it('renders nothing when empty', () => {
    query.data = [];
    expect(ui().container.textContent).toBe('');
  });
  it('lists stuck tickets with restart button and link', () => {
    query.data = [item];
    ui();
    expect(screen.getByText('Hängendes Ticket')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Neu starten' }));
    expect(start).toHaveBeenCalledWith('developer');
    expect(screen.getByRole('link', { name: 'Ticket öffnen' }).getAttribute('href')).toBe('/p/HIVE/t/HIVE-5');
  });
});
