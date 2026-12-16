import { describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { parseShare } from './share';
import { boardApi, undoMove, UNDO_CONFLICT } from './api/board';
import { toast } from './ui/toast';

describe('parseShare', () => {
  it('joins text and url and counts files', () => {
    expect(parseShare('?title=A&text=B&url=https%3A%2F%2Fx.test&files=2')).toEqual({
      title: 'A',
      text: 'B\n\nhttps://x.test',
      files: 2,
    });
    expect(parseShare('')).toEqual({ title: '', text: '', files: 0 });
  });
});

describe('undoMove', () => {
  const from = { key: 'H-1', id: 'i', columnId: 'old', position: 3 };
  const detail = (columnId: string) => ({ ticket: { columnId } }) as never;

  it('moves back to the old column and position', async () => {
    vi.spyOn(boardApi, 'ticket').mockResolvedValue(detail('new'));
    const move = vi.spyOn(boardApi, 'moveTicket').mockResolvedValue({ id: 'i' } as never);
    expect(await undoMove(new QueryClient(), 'H', from, 'new')).toBe(true);
    expect(move).toHaveBeenCalledWith('H-1', 'old', 3);
  });

  it('does not overwrite when someone else moved the ticket', async () => {
    vi.spyOn(boardApi, 'ticket').mockResolvedValue(detail('elsewhere'));
    const move = vi.spyOn(boardApi, 'moveTicket').mockClear();
    const err = vi.spyOn(toast, 'error');
    expect(await undoMove(new QueryClient(), 'H', from, 'new')).toBe(false);
    expect(move).not.toHaveBeenCalled();
    expect(err).toHaveBeenCalledWith('Nicht rückgängig gemacht', UNDO_CONFLICT);
  });
});
