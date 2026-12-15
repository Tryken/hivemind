import { describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import type { Ticket } from '@ab/shared';
import { boardApi, undoArchive, UNDO_ARCHIVE_CONFLICT } from './api/board';
import { ApiError } from './api/client';
import { toast } from './ui/toast';

describe('undoArchive (HIVE-152)', () => {
  const ticket = { key: 'H-1', id: 'i', position: 2 } as Ticket;

  it('restores to the old position', async () => {
    const restore = vi.spyOn(boardApi, 'restoreTicket').mockResolvedValue({ id: 'i' } as Ticket);
    expect(await undoArchive(new QueryClient(), 'H', ticket)).toBe(true);
    expect(restore).toHaveBeenCalledWith('H-1', 2);
  });

  it('shows a clear message when the ticket was restored in the meantime', async () => {
    vi.spyOn(boardApi, 'restoreTicket').mockRejectedValue(new ApiError(409, 'Das Ticket ist nicht archiviert'));
    const err = vi.spyOn(toast, 'error');
    expect(await undoArchive(new QueryClient(), 'H', ticket)).toBe(false);
    expect(err).toHaveBeenCalledWith('Nicht rückgängig gemacht', UNDO_ARCHIVE_CONFLICT);
  });
});
