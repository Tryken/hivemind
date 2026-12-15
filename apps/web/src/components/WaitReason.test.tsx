import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { WaitReason } from '@ab/shared';
import { WaitReasonAction, WaitReasonLine, WaitReasonSection } from './WaitReason';

const start = vi.fn();
const refetch = vi.fn();
let query: { isPending: boolean; isError: boolean; data: WaitReason | null | undefined; refetch: () => void };

vi.mock('../api/runs', () => ({ useStartRun: () => ({ mutate: start, isPending: false }) }));
vi.mock('../api/waitReasons', () => ({ useTicketWaitReason: () => query }));

const stuck: WaitReason = { type: 'stuck', text: 'hängt seit 20 Min, kein Lauf', detail: 'x', since: '2026-01-01T00:00:00Z' };
const dep: WaitReason = { type: 'dependency', text: 'wartet auf HIVE-12', detail: 'Vorgänger offen', ticketKey: 'HIVE-12' };
const offline = { type: 'machine_offline', text: 'Rechner offline', until: null, rank: 1 } as WaitReason;
const noAgent = { type: 'no_agent', text: 'Spalte hat keinen Agenten' } as WaitReason;
const queued = { type: 'queued', text: 'Warteschlange, Platz 3', rank: 3 } as WaitReason;

const ui = (n: React.ReactNode) => render(<MemoryRouter>{n}</MemoryRouter>);

beforeEach(() => {
  start.mockClear();
  refetch.mockClear();
  query = { isPending: false, isError: false, data: undefined, refetch };
});

describe('WaitReasonLine', () => {
  it('shows the text and wraps instead of overflowing', () => {
    ui(<WaitReasonLine reason={dep} />);
    expect(screen.getByText('wartet auf HIVE-12').className).toContain('break-words');
  });
  it('highlights stuck', () => {
    ui(<WaitReasonLine reason={stuck} />);
    expect(screen.getByText(stuck.text).className).toContain('font-semibold');
  });
});

describe('WaitReasonAction', () => {
  it('forces the start for a dependency', () => {
    ui(<WaitReasonAction ticketKey="HIVE-1" reason={dep} />);
    fireEvent.click(screen.getByRole('button', { name: 'Trotzdem starten' }));
    expect(start).toHaveBeenCalledWith({ role: 'developer', force: true });
  });
  it('restarts a stuck ticket', () => {
    ui(<WaitReasonAction ticketKey="HIVE-1" reason={stuck} />);
    fireEvent.click(screen.getByRole('button', { name: 'Neu starten' }));
    expect(start).toHaveBeenCalledWith('developer');
  });
  it('starts an agent when the column has none', () => {
    ui(<WaitReasonAction ticketKey="HIVE-1" reason={noAgent} />);
    fireEvent.click(screen.getByRole('button', { name: 'Agent starten' }));
    expect(start).toHaveBeenCalledWith('developer');
  });
  it('links to the machines when offline', () => {
    ui(<WaitReasonAction ticketKey="HIVE-1" reason={offline} />);
    expect(screen.getByRole('link', { name: 'Rechner ansehen' }).getAttribute('href')).toBe('/machines');
  });
  it('has no button for a plain queue position', () => {
    ui(<WaitReasonAction ticketKey="HIVE-1" reason={queued} />);
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
  });
});

describe('WaitReasonSection', () => {
  it('shows a skeleton while loading', () => {
    query.isPending = true;
    ui(<WaitReasonSection ticketKey="HIVE-1" />);
    expect(screen.getByLabelText('Wartegrund lädt')).toBeTruthy();
  });
  it('shows an error with retry', () => {
    query.isError = true;
    ui(<WaitReasonSection ticketKey="HIVE-1" />);
    expect(screen.getByText('Wartegrund nicht verfügbar')).toBeTruthy();
    fireEvent.click(screen.getByRole('button'));
    expect(refetch).toHaveBeenCalled();
  });
  it('renders nothing without a reason', () => {
    query.data = null;
    const { container } = ui(<WaitReasonSection ticketKey="HIVE-1" />);
    expect(container.textContent).toBe('');
  });
  it('shows reason and detail', () => {
    query.data = dep;
    ui(<WaitReasonSection ticketKey="HIVE-1" />);
    expect(screen.getByText('wartet auf HIVE-12')).toBeTruthy();
    expect(screen.getByText('Vorgänger offen')).toBeTruthy();
  });
  it('titles a stuck ticket "Hängt" with the restart button', () => {
    query.data = stuck;
    ui(<WaitReasonSection ticketKey="HIVE-1" />);
    expect(screen.getByText('Hängt')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Neu starten' })).toBeTruthy();
  });
});
