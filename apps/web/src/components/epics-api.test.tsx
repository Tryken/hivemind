import { describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';

const apiMock = vi.hoisted(() => vi.fn());
vi.mock('../api/client', () => ({ api: apiMock, ApiError: class extends Error {} }));
vi.mock('../ui/toast', () => ({ toast: { error: vi.fn(), success: vi.fn(), undo: vi.fn() } }));

import { useEpicActions, useEpics } from '../api/epics';
import { toast } from '../ui/toast';

const setup = () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(['board', 'HIVE'], { tickets: [{ id: 't', key: 'HIVE-1', epicId: 'e1' }] });
  qc.setQueryData(['ticket', 'HIVE-1'], { ticket: { key: 'HIVE-1', epicId: 'e1' } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
  return { qc, wrapper };
};

describe('epic api hooks', () => {
  it('loads the epics of a project', async () => {
    apiMock.mockResolvedValueOnce([{ id: 'e1' }]);
    const { wrapper } = setup();
    const { result } = renderHook(() => useEpics('HIVE'), { wrapper });
    await waitFor(() => expect(result.current.data).toEqual([{ id: 'e1' }]));
    expect(apiMock).toHaveBeenCalledWith('/projects/HIVE/epics');
  });

  it('creates, renames, assigns, unassigns and deletes', async () => {
    apiMock.mockResolvedValue({ ok: true });
    const { wrapper, qc } = setup();
    const { result } = renderHook(() => useEpicActions('HIVE'), { wrapper });
    await act(() => result.current.create.mutateAsync('Neu'));
    expect(apiMock).toHaveBeenCalledWith('/projects/HIVE/epics', { method: 'POST', body: { name: 'Neu' } });
    await act(() => result.current.rename.mutateAsync({ id: 'e1', name: 'X' }));
    expect(apiMock).toHaveBeenCalledWith('/epics/e1', { method: 'PATCH', body: { name: 'X' } });
    await act(() => result.current.assign.mutateAsync({ ticketKey: 'HIVE-1', epicId: 'e2' }));
    expect(apiMock).toHaveBeenCalledWith('/tickets/HIVE-1/epic', { method: 'PUT', body: { epicId: 'e2' } });
    expect((qc.getQueryData(['ticket', 'HIVE-1']) as { ticket: { epicId: string } }).ticket.epicId).toBe('e2');
    await act(() => result.current.assign.mutateAsync({ ticketKey: 'HIVE-1', epicId: null }));
    expect(apiMock).toHaveBeenCalledWith('/tickets/HIVE-1/epic', { method: 'DELETE' });
    expect((qc.getQueryData(['board', 'HIVE']) as { tickets: { epicId: unknown }[] }).tickets[0]!.epicId).toBeNull();
    qc.setQueryData(['board', 'HIVE'], { tickets: [{ id: 't', key: 'HIVE-1', epicId: 'e1' }] });
    await act(() => result.current.remove.mutateAsync('e1'));
    expect((qc.getQueryData(['board', 'HIVE']) as { tickets: { epicId: unknown }[] }).tickets[0]!.epicId).toBeNull();
  });

  it('reports failures as toast', async () => {
    apiMock.mockRejectedValue(new Error('nein'));
    const { wrapper } = setup();
    const { result } = renderHook(() => useEpicActions('HIVE'), { wrapper });
    await act(() => result.current.create.mutateAsync('A').catch(() => undefined));
    expect(toast.error).toHaveBeenCalledWith('Epic nicht angelegt', 'nein');
  });
});
