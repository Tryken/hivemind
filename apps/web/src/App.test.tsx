import { describe, expect, it, vi, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { App } from './App';
import { fetchHealth } from './api/health';

function renderApp() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <App />
    </QueryClientProvider>,
  );
}

afterEach(() => vi.unstubAllGlobals());

describe('App shell', () => {
  it('shows the empty state and a connected server', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ status: 'ok', version: '0.0.0', uptimeSeconds: 3 }))),
    );
    renderApp();
    expect(screen.getByText('Noch keine Projekte')).toBeTruthy();
    expect(await screen.findByText('Server verbunden · v0.0.0')).toBeTruthy();
  });

  it('shows when the server is unreachable', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('nope', { status: 502 })),
    );
    renderApp();
    expect(await screen.findByText('Server nicht erreichbar')).toBeTruthy();
  });

  it('switches the theme', () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise(() => {})),
    );
    renderApp();
    fireEvent.click(screen.getByRole('radio', { name: 'Hell' }));
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(screen.getByRole('radio', { name: 'Hell' }).getAttribute('aria-checked')).toBe('true');
  });
});

describe('fetchHealth', () => {
  it('rejects malformed payloads', async () => {
    const fake = vi.fn(async () => new Response(JSON.stringify({ status: 'down' }))) as unknown as typeof fetch;
    await expect(fetchHealth(fake)).rejects.toThrow();
  });
});
