import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useResumeTicket } from './board';

function wrap(client: QueryClient) {
  return ({ children }: { children: React.ReactNode }) => createElement(QueryClientProvider, { client }, children);
}

afterEach(() => vi.unstubAllGlobals());

describe('useResumeTicket (HIVE-159)', () => {
  it('posts to /resume and invalidates ticket and inbox', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ key: 'HIVE-1' }), { status: 200, headers: { 'content-type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);
    const client = new QueryClient();
    const spy = vi.spyOn(client, 'invalidateQueries');
    const { result } = renderHook(() => useResumeTicket('HIVE-1'), { wrapper: wrap(client) });
    result.current.mutate();
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(2));
    expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toContain('/tickets/HIVE-1/resume');
  });

  it('survives a failing request', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('down'))));
    const client = new QueryClient();
    const { result } = renderHook(() => useResumeTicket('HIVE-1'), { wrapper: wrap(client) });
    result.current.mutate();
    await waitFor(() => expect(result.current.isError).toBe(true));
  });
});
