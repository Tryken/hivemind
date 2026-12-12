import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import { mockApi, renderAt, status } from '../test-utils';
import { Sidebar } from './Sidebar';
import { useUi } from '../stores/ui';

const api = (queue: () => unknown) =>
  mockApi({
    'GET /auth/me': () => ({ username: 'sven', totpEnabled: false }),
    'GET /health': () => ({ status: 'ok', version: '1.0.0', uptimeSeconds: 1 }),
    'GET /queue': queue,
  });

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
  useUi.setState({ sidebarCollapsed: false });
});

describe('Sidebar', () => {
  it('opens as overlay on narrow windows; Escape closes it and returns focus to the toggle', async () => {
    vi.stubGlobal('matchMedia', (q: string) => ({
      matches: true,
      media: q,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    api(() => ({ pausedUntil: null, running: 0, queued: 0 }));
    useUi.setState({ sidebarCollapsed: false });
    renderAt(<Sidebar onLogout={() => undefined} />, '/');
    expect(await screen.findByText('Keine Läufe aktiv')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    const open = await screen.findByRole('button', { name: 'Seitenleiste ausklappen' });
    expect(document.activeElement).toBe(open);
    expect(useUi.getState().sidebarCollapsed).toBe(true);
  });

  it('shows the limit pause, the update pause and load errors of the 5h window', async () => {
    api(() => ({ pausedUntil: '2026-01-01T10:30:00.000Z', pausedReason: 'limit', running: 0, queued: 1 }));
    const { unmount } = renderAt(<Sidebar onLogout={() => undefined} />, '/');
    expect(await screen.findByText(/Limit erreicht, weiter ab/)).toBeTruthy();
    unmount();

    api(() => ({ pausedUntil: null, pausedReason: 'update', running: 0, queued: 0 }));
    const second = renderAt(<Sidebar onLogout={() => undefined} />, '/');
    expect(await screen.findByText('Pausiert für Update')).toBeTruthy();
    second.unmount();

    api(() => status(500));
    renderAt(<Sidebar onLogout={() => undefined} />, '/');
    expect(await screen.findByText('Limit nicht ladbar')).toBeTruthy();
  });
});
