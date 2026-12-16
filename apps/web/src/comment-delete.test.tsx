import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render, renderHook, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import type { Comment, TicketDetail } from '@ab/shared';
import { boardApi, keys, useDeleteComment } from './api/board';
import { Toaster, toast } from './ui/toast';

const comment = { id: 'c1', ticketId: 't', body: 'Hallo', deletedAt: null } as unknown as Comment;
const removed = { ...comment, body: '', deletedAt: '2026-01-01T00:00:00Z' } as Comment;

function setup() {
  const qc = new QueryClient();
  qc.setQueryData(keys.ticket('H-1'), { ticket: {}, comments: [comment] } as unknown as TicketDetail);
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
  return { qc, ...renderHook(() => useDeleteComment('H-1'), { wrapper }) };
}

afterEach(() => {
  toast.clear();
  vi.restoreAllMocks();
});

describe('useDeleteComment (HIVE-153)', () => {
  it('marks the comment removed, shows the undo toast and restores on undo', async () => {
    vi.spyOn(boardApi, 'deleteComment').mockResolvedValue(removed);
    const restore = vi.spyOn(boardApi, 'restoreComment').mockResolvedValue(comment);
    const { qc, result } = setup();
    act(() => result.current('c1'));
    await waitFor(() => expect(toast.items()[0]?.undo).toBeTruthy());
    expect(qc.getQueryData<TicketDetail>(keys.ticket('H-1'))?.comments[0]?.deletedAt).toBeTruthy();
    act(() => toast.items()[0]!.undo!.run());
    await waitFor(() => expect(qc.getQueryData<TicketDetail>(keys.ticket('H-1'))?.comments[0]?.deletedAt).toBeNull());
    expect(restore).toHaveBeenCalledWith('H-1', 'c1');
  });

  it('reports a failed restore', async () => {
    vi.spyOn(boardApi, 'deleteComment').mockResolvedValue(removed);
    vi.spyOn(boardApi, 'restoreComment').mockRejectedValue(new Error('zu spät'));
    const err = vi.spyOn(toast, 'error');
    const { result } = setup();
    act(() => result.current('c1'));
    await waitFor(() => expect(toast.items()[0]?.undo).toBeTruthy());
    act(() => toast.items()[0]!.undo!.run());
    await waitFor(() => expect(err).toHaveBeenCalledWith('Wiederherstellen fehlgeschlagen', 'zu spät'));
  });

  it('keeps the comment on failure and retries via the toast; Escape closes it', async () => {
    const del = vi.spyOn(boardApi, 'deleteComment').mockRejectedValueOnce(new Error('kaputt')).mockResolvedValue(removed);
    const { result } = setup();
    render(<Toaster />);
    act(() => result.current('c1'));
    await userEvent.click(await screen.findByRole('button', { name: 'Erneut versuchen' }));
    await waitFor(() => expect(del).toHaveBeenCalledTimes(2));
    await screen.findByRole('button', { name: /Rückgängig/ });
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(toast.items()).toHaveLength(0));
  });
});
