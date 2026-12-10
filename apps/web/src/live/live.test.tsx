import { describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { applyEvent, eventsUrl, useLiveEvents } from './useLiveEvents';
import { board } from '../board/logic.test';

class FakeSocket {
  static last: FakeSocket;
  onopen?: () => void;
  onmessage?: (e: { data: string }) => void;
  onclose?: () => void;
  closed = false;
  constructor(readonly url: string) {
    FakeSocket.last = this;
  }
  close() {
    this.closed = true;
  }
}

describe('live events', () => {
  it('builds the socket url from the page location', () => {
    expect(eventsUrl({ protocol: 'https:', host: 'hm.example.de' })).toBe('wss://hm.example.de/api/events');
    expect(eventsUrl({ protocol: 'http:', host: 'localhost:5173' })).toBe('ws://localhost:5173/api/events');
  });

  it('patches cached boards and tickets and invalidates projects', () => {
    const qc = new QueryClient();
    qc.setQueryData(['board', 'CBS'], board());
    qc.setQueryData(['ticket', 'CBS-1'], { ticket: board().tickets[0], comments: [], attachments: [] });
    const spy = vi.spyOn(qc, 'invalidateQueries');
    applyEvent(qc, { name: 'ticket.deleted', data: { id: '2', projectId: 'p' } });
    expect(qc.getQueryData<ReturnType<typeof board>>(['board', 'CBS'])!.tickets).toHaveLength(3);
    applyEvent(qc, { name: 'project.upserted', data: board().project });
    expect(spy).toHaveBeenCalledWith({ queryKey: ['projects'] });
  });

  it('connects, applies messages and reconnects with backoff', () => {
    vi.useFakeTimers();
    const qc = new QueryClient();
    qc.setQueryData(['board', 'CBS'], board());
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={qc}>{children}</QueryClientProvider>
    );
    const make = (u: string) => new FakeSocket(u) as unknown as WebSocket;
    const { unmount } = renderHook(() => useLiveEvents(true, make), { wrapper });
    const first = FakeSocket.last;
    first.onopen!();
    first.onmessage!({
      data: JSON.stringify({
        id: '1',
        type: 'event',
        payload: { name: 'ticket.deleted', data: { id: '1', projectId: 'p' } },
      }),
    });
    first.onmessage!({ data: 'garbage' });
    expect(qc.getQueryData<ReturnType<typeof board>>(['board', 'CBS'])!.tickets).toHaveLength(3);
    first.onclose!();
    vi.advanceTimersByTime(1000);
    const second = FakeSocket.last;
    expect(second).not.toBe(first);
    const spy = vi.spyOn(qc, 'invalidateQueries');
    second.onopen!();
    expect(spy).toHaveBeenCalled();
    unmount();
    expect(second.closed).toBe(true);
    second.onclose!();
    vi.useRealTimers();
  });

  it('stays idle when disabled', () => {
    const qc = new QueryClient();
    const make = vi.fn();
    renderHook(() => useLiveEvents(false, make), {
      wrapper: ({ children }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>,
    });
    expect(make).not.toHaveBeenCalled();
  });
});
