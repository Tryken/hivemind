import { describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import type { Board, Ticket } from '@ab/shared';
import { boardApi, keys, undoArchive, UNDO_ARCHIVE_CONFLICT } from './api/board';
import { ApiError } from './api/client';
import { toast } from './ui/toast';

describe('undoArchive (HIVE-152)', () => {
  const ticket = { key: 'H-1', id: 'i', position: 2 } as Ticket;

  it('restores to the old position', async () => {
    const restore = vi.spyOn(boardApi, 'restoreTicket').mockResolvedValue({ id: 'i' } as Ticket);
    expect(await undoArchive(new QueryClient(), 'H', ticket)).toBe(true);
    expect(restore).toHaveBeenCalledWith('H-1', 2);
  });

  it('patches the board cache with the restored ticket (column and position)', async () => {
    const qc = new QueryClient();
    const board = { project: { key: 'H' }, columns: [], tickets: [] } as unknown as Board;
    qc.setQueryData(keys.board('H'), board);
    vi.spyOn(boardApi, 'restoreTicket').mockResolvedValue({ id: 'i', key: 'H-1', columnId: 'c2', position: 2 } as Ticket);
    await undoArchive(qc, 'H', ticket);
    const after = qc.getQueryData<Board>(keys.board('H'));
    expect(after?.tickets).toEqual([expect.objectContaining({ id: 'i', columnId: 'c2', position: 2 })]);
  });

  it('does not overwrite a ticket that was moved or restored in the meantime', async () => {
    const qc = new QueryClient();
    const moved = { id: 'i', key: 'H-1', columnId: 'c3', position: 0 } as Ticket;
    qc.setQueryData(keys.board('H'), { project: { key: 'H' }, columns: [], tickets: [moved] } as unknown as Board);
    vi.spyOn(boardApi, 'restoreTicket').mockRejectedValue(new ApiError(409, 'Das Ticket ist nicht archiviert'));
    const err = vi.spyOn(toast, 'error');
    expect(await undoArchive(qc, 'H', ticket)).toBe(false);
    expect(err).toHaveBeenCalledWith('Nicht rückgängig gemacht', UNDO_ARCHIVE_CONFLICT);
    expect(qc.getQueryData<Board>(keys.board('H'))?.tickets).toEqual([moved]);
  });

  it('shows a clear message when the ticket was restored in the meantime', async () => {
    vi.spyOn(boardApi, 'restoreTicket').mockRejectedValue(new ApiError(409, 'Das Ticket ist nicht archiviert'));
    const err = vi.spyOn(toast, 'error');
    expect(await undoArchive(new QueryClient(), 'H', ticket)).toBe(false);
    expect(err).toHaveBeenCalledWith('Nicht rückgängig gemacht', UNDO_ARCHIVE_CONFLICT);
  });
});
