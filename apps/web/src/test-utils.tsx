import type { ReactElement } from 'react';
import { render } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { vi } from 'vitest';

type Handler = (body: unknown, url: string) => unknown;
/** Routes fetch calls by "METHOD /path" to handlers; a handler may return a Response for status codes. */
export function mockApi(routes: Record<string, Handler>) {
  const calls: { method: string; path: string; body: unknown }[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    const path = url.replace(/^\/api/, '');
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : init?.body;
    calls.push({ method, path, body });
    const key = Object.keys(routes).find((k) => {
      const [m, p] = k.split(' ');
      return m === method && new RegExp(`^${p!.replace(/:[a-zA-Z]+/g, '[^/]+')}$`).test(path);
    });
    if (!key) return new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 });
    const result = routes[key]!(body, path);
    if (result instanceof Response) return result;
    return result === undefined
      ? new Response(null, { status: 204 })
      : new Response(JSON.stringify(result), { status: 200 });
  });
  vi.stubGlobal('fetch', fetchMock);
  return calls;
}

export const status = (code: number, message = 'Fehler') => new Response(JSON.stringify({ message }), { status: code });

export function renderAt(ui: ReactElement, path: string, routePath = '*') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return {
    client,
    ...render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path={routePath} element={ui} />
            <Route path="*" element={<div data-testid="elsewhere" />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    ),
  };
}
