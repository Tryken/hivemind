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
  const stubWidth = (width: number) =>
    vi.stubGlobal('matchMedia', (q: string) => {
      const max = /max-width:\s*(\d+)px/.exec(q);
      return {
        matches: max ? width <= Number(max[1]) : false,
        media: q,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      };
    });

  it('shows the bottom bar at 767 px and no sidebar', async () => {
    stubWidth(767);
    api(() => ({ pausedUntil: null, running: 0, queued: 0 }));
    renderAt(<Sidebar onLogout={() => undefined} />, '/');
    expect(screen.getByRole('link', { name: 'Posteingang' })).toBeTruthy();
    expect(screen.getByText('Board')).toBeTruthy();
    expect(screen.getByText('Chat')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Mehr' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Seitenleiste/ })).toBeNull();
  });

  it('leads to the project list from the phone bar without a project (HIVE-134)', async () => {
    stubWidth(400);
    api(() => ({ pausedUntil: null, running: 0, queued: 0 }));
    renderAt(<Sidebar onLogout={() => undefined} />, '/posteingang');
    // "/" redirects to the inbox on phones, so every project entry must target /projekte
    expect(screen.getByRole('link', { name: 'Posteingang' }).getAttribute('href')).toBe('/posteingang');
    expect(screen.getByRole('link', { name: 'Posteingang' }).getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('link', { name: 'Board' }).getAttribute('href')).toBe('/projekte');
    expect(screen.getByRole('link', { name: 'Chat' }).getAttribute('href')).toBe('/projekte');
    fireEvent.click(screen.getByRole('button', { name: 'Mehr' }));
    expect(screen.getByRole('link', { name: 'Projekte' }).getAttribute('href')).toBe('/projekte');
  });

  it('leads the phone Board tab to the last board (HIVE-175)', async () => {
    stubWidth(400);
    api(() => ({ pausedUntil: null, running: 0, queued: 0 }));
    localStorage.setItem('ab.lastBoard', 'CBS');
    renderAt(<Sidebar onLogout={() => undefined} />, '/posteingang');
    expect(screen.getByRole('link', { name: 'Board' }).getAttribute('href')).toBe('/p/CBS');
  });

  it('leads the desktop Board entry to the last board without a project (HIVE-175)', async () => {
    stubWidth(1200);
    api(() => ({ pausedUntil: null, running: 0, queued: 0 }));
    localStorage.setItem('ab.lastBoard', 'CBS');
    renderAt(<Sidebar onLogout={() => undefined} />, '/');
    expect(screen.getByRole('link', { name: /Board/ }).getAttribute('href')).toBe('/p/CBS');
  });

  it('keeps Board and Chat on the project inside a project (HIVE-134)', async () => {
    stubWidth(400);
    api(() => ({ pausedUntil: null, running: 0, queued: 0 }));
    renderAt(<Sidebar onLogout={() => undefined} />, '/p/HIVE/chat', '/p/:projectKey/chat');
    expect(screen.getByRole('link', { name: 'Board' }).getAttribute('href')).toBe('/p/HIVE');
    expect(screen.getByRole('link', { name: 'Chat' }).getAttribute('href')).toBe('/p/HIVE/chat');
    expect(screen.getByRole('link', { name: 'Chat' }).getAttribute('aria-current')).toBe('page');
  });

  it('shows the sidebar at 768 px and no bottom bar', async () => {
    stubWidth(768);
    api(() => ({ pausedUntil: null, running: 0, queued: 0 }));
    renderAt(<Sidebar onLogout={() => undefined} />, '/');
    expect(screen.getByRole('button', { name: 'Seitenleiste einklappen' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Mehr' })).toBeNull();
  });

  it('groups the desktop sidebar and collapses a group (HIVE-110)', async () => {
    stubWidth(1200);
    api(() => ({ pausedUntil: null, running: 0, queued: 0 }));
    renderAt(<Sidebar onLogout={() => undefined} />, '/');
    expect(screen.getByRole('button', { name: 'Projekt' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Arbeitsplatz' })).toBeTruthy();
    expect(screen.getByText('Konto')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Posteingang' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Laufende Agenten' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Arbeitsplatz' }));
    expect(screen.queryByRole('link', { name: 'Laufende Agenten' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Arbeitsplatz' }).getAttribute('aria-expanded')).toBe('false');
  });

  it('links aria-controls to a real group, shows Docs sub-items and moves focus with arrows', async () => {
    stubWidth(1200);
    api(() => ({ pausedUntil: null, running: 0, queued: 0 }));
    renderAt(<Sidebar onLogout={() => undefined} />, '/p/HIVE/docs', '/p/:projectKey/docs');
    const btn = screen.getByRole('button', { name: 'Arbeitsplatz' });
    expect(document.getElementById(btn.getAttribute('aria-controls') ?? '')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Entscheidungen' }).getAttribute('href')).toBe('/p/HIVE/docs#docs-entscheidungen');
    const docs = screen.getByRole('link', { name: 'Docs' });
    docs.focus();
    fireEvent.keyDown(docs, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(screen.getByRole('link', { name: 'Inhalt' }));
    fireEvent.keyDown(document.activeElement as Element, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(docs);
    fireEvent.click(screen.getByRole('button', { name: 'Konto' }));
    expect(screen.getByRole('button', { name: 'Konto' }).getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('link', { name: 'Sicherheit' })).toBeNull();
    // footer stays visible
    expect(screen.getByRole('button', { name: 'Abmelden' })).toBeTruthy();
  });

  it('never shows "undefined" for missing queue values (HIVE-260)', async () => {
    stubWidth(1200);
    api(() => ({ pausedUntil: null }));
    renderAt(<Sidebar onLogout={() => undefined} />, '/');
    expect(await screen.findByText('–')).toBeTruthy();
    expect(document.body.textContent).not.toContain('undefined');
  });

  it('shows "Kein Projekt gewählt" without a project and no dimmed entries (HIVE-260)', async () => {
    stubWidth(1200);
    api(() => ({ pausedUntil: null, running: 0, queued: 0 }));
    renderAt(<Sidebar onLogout={() => undefined} />, '/');
    expect(screen.getByText('Kein Projekt gewählt')).toBeTruthy();
    expect(screen.queryByText('Backlog')).toBeNull();
  });

  it('keeps the same Arbeitsplatz entries on every route and labels both usage entries (HIVE-260)', async () => {
    stubWidth(1200);
    api(() => ({ pausedUntil: null, running: 0, queued: 0 }));
    const names = () =>
      Array.from(document.querySelectorAll('#nav-gruppe-arbeitsplatz a')).map((a) => a.textContent);
    const { unmount } = renderAt(<Sidebar onLogout={() => undefined} />, '/');
    const first = names();
    expect(first).toContain('Verbrauch gesamt');
    unmount();
    renderAt(<Sidebar onLogout={() => undefined} />, '/p/HIVE/usage', '/p/:projectKey/usage');
    expect(names()).toEqual(first);
    expect(screen.getByRole('link', { name: 'Verbrauch (Projekt)' })).toBeTruthy();
  });

  it('renders separators when collapsed (HIVE-260)', async () => {
    stubWidth(1200);
    useUi.setState({ sidebarCollapsed: true });
    api(() => ({ pausedUntil: null, running: 0, queued: 0 }));
    renderAt(<Sidebar onLogout={() => undefined} />, '/');
    expect(document.querySelectorAll('nav hr').length).toBeGreaterThanOrEqual(3);
  });

  it('shows a retry button when the server is unreachable', async () => {
    stubWidth(1200);
    mockApi({
      'GET /auth/me': () => ({ username: 'sven', totpEnabled: false }),
      'GET /health': () => status(500),
      'GET /queue': () => ({ pausedUntil: null, running: 0, queued: 0 }),
    });
    renderAt(<Sidebar onLogout={() => undefined} />, '/');
    expect(await screen.findByText('Server nicht erreichbar')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Erneut versuchen' })).toBeTruthy();
  });

  it('opens the more sheet; Escape closes it and returns focus to Mehr', async () => {
    stubWidth(400);
    api(() => ({ pausedUntil: null, running: 0, queued: 0 }));
    renderAt(<Sidebar onLogout={() => undefined} />, '/');
    const more = screen.getByRole('button', { name: 'Mehr' });
    fireEvent.click(more);
    expect(screen.getByRole('dialog', { name: 'Mehr' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Laufende Agenten' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Rechner' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Sicherheit' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Abmelden' })).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Mehr' })).toBeNull();
    expect(document.activeElement).toBe(more);
  });

  it('locks scrolling while the sheet is open and restores it on close (HIVE-172)', async () => {
    stubWidth(400);
    api(() => ({ pausedUntil: null, running: 0, queued: 0 }));
    const main = document.createElement('main');
    main.style.overflow = 'auto';
    document.body.appendChild(main);
    renderAt(<Sidebar onLogout={() => undefined} />, '/');
    fireEvent.click(screen.getByRole('button', { name: 'Mehr' }));
    expect(document.body.style.overflow).toBe('hidden');
    expect(main.style.overflow).toBe('hidden');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(document.body.style.overflow).toBe('');
    expect(main.style.overflow).toBe('auto');
    main.remove();
  });

  it('closes the sheet when the backdrop is tapped (HIVE-172)', async () => {
    stubWidth(400);
    api(() => ({ pausedUntil: null, running: 0, queued: 0 }));
    renderAt(<Sidebar onLogout={() => undefined} />, '/');
    fireEvent.click(screen.getByRole('button', { name: 'Mehr' }));
    fireEvent.click(screen.getByTestId('more-backdrop'));
    expect(screen.queryByRole('dialog', { name: 'Mehr' })).toBeNull();
  });

  it('shows 5h and weekly windows with percent and bars, warning from 80 percent (HIVE-65)', async () => {
    api(() => ({
      pausedUntil: null,
      running: 1,
      queued: 0,
      windows: {
        five_hour: { utilization: 42, resetsAt: Date.parse('2026-01-01T13:30:00.000Z') },
        seven_day: { utilization: 85, resetsAt: Date.parse('2026-01-06T08:00:00.000Z') },
      },
    }));
    renderAt(<Sidebar onLogout={() => undefined} />, '/');
    expect(await screen.findByText(/^5h-Fenster 42 %, neu ab/)).toBeTruthy();
    const week = screen.getByText(/^Woche 85 %, neu ab/);
    expect(week.className).toContain('text-wait');
    expect(screen.getByText(/^5h-Fenster 42 %/).className).not.toContain('text-wait');
    expect(screen.getByRole('progressbar', { name: 'Woche' }).getAttribute('aria-valuenow')).toBe('85');
    expect(screen.getByRole('progressbar', { name: '5h-Fenster' }).getAttribute('aria-valuenow')).toBe('42');
  });

  it('shows a dash instead of 0 percent for an unknown utilization (HIVE-79)', async () => {
    api(() => ({
      pausedUntil: null,
      running: 1,
      queued: 0,
      windows: { five_hour: { utilization: null, resetsAt: null }, seven_day: { utilization: 7, resetsAt: null } },
    }));
    renderAt(<Sidebar onLogout={() => undefined} />, '/');
    expect(await screen.findByText('5h-Fenster –')).toBeTruthy();
    expect(screen.getByText('Woche 7 %')).toBeTruthy();
    expect(screen.getByRole('progressbar', { name: '5h-Fenster' }).getAttribute('aria-valuenow')).toBeNull();
  });

  it('shows when the windows were last updated and marks old values', async () => {
    const at = (ms: number) => ({
      pausedUntil: null,
      running: 0,
      queued: 0,
      windows: { seven_day: { utilization: 51, resetsAt: null } },
      windowsUpdatedAt: new Date(Date.now() - ms).toISOString(),
    });
    api(() => at(60_000));
    const { unmount } = renderAt(<Sidebar onLogout={() => undefined} />, '/');
    const fresh = await screen.findByTestId('windows-updated-at');
    expect(fresh.textContent).toMatch(/^Stand \d\d:\d\d$/);
    unmount();
    api(() => at(2 * 60 * 60_000));
    renderAt(<Sidebar onLogout={() => undefined} />, '/');
    expect((await screen.findByTestId('windows-updated-at')).textContent).toMatch(/, veraltet$/);
  });

  it('keeps the limit text when a window is reached and explains the weekly budget', async () => {
    api(() => ({
      pausedUntil: '2026-01-06T08:00:00.000Z',
      pausedReason: 'weekly',
      running: 0,
      queued: 1,
      windows: { five_hour: { utilization: 10, resetsAt: null }, seven_day: { utilization: 100, resetsAt: 1 } },
    }));
    const { unmount } = renderAt(<Sidebar onLogout={() => undefined} />, '/');
    expect(await screen.findByText(/^Woche: Limit erreicht, weiter ab/)).toBeTruthy();
    expect(screen.getByText('5h-Fenster 10 %')).toBeTruthy();
    unmount();

    api(() => ({
      pausedUntil: '2026-01-06T08:00:00.000Z',
      pausedReason: 'budget',
      weeklyBudget: 70,
      running: 0,
      queued: 1,
      windows: { seven_day: { utilization: 72, resetsAt: 1 } },
    }));
    renderAt(<Sidebar onLogout={() => undefined} />, '/');
    expect(await screen.findByText('Wochenbudget erreicht (70 %), Agenten pausiert')).toBeTruthy();
  });

  it('shows the usage note without and with windows (HIVE-87)', async () => {
    const note = 'Nutzung nicht abrufbar: Token ohne Profilrecht, `claude login` auf einem Rechner ausführen';
    api(() => ({ pausedUntil: null, running: 0, queued: 0, windows: {}, usageNote: note }));
    const a = renderAt(<Sidebar onLogout={() => undefined} />, '/');
    expect(await screen.findByText(note)).toBeTruthy();
    a.unmount();
    api(() => ({ pausedUntil: null, running: 0, queued: 0, windows: { seven_day: { utilization: 5, resetsAt: null } }, usageNote: note }));
    renderAt(<Sidebar onLogout={() => undefined} />, '/');
    expect(await screen.findByText(note)).toBeTruthy();
  });

  it('shows the daily budget as third row, reached and overridden (HIVE-65)', async () => {
    const daily = { enabled: true, allowance: 10, used: 4.5, base: 60, override: null, raisedBy: null };
    const base = { pausedUntil: null, running: 0, queued: 0, weeklyBudget: 80, windows: { seven_day: { utilization: 64.5, resetsAt: null } } };
    api(() => ({ ...base, daily }));
    const a = renderAt(<Sidebar onLogout={() => undefined} />, '/');
    expect(await screen.findByText('Tagesbudget 4,5 von 10 %')).toBeTruthy();
    a.unmount();

    api(() => ({ ...base, pausedUntil: '2026-01-06T23:00:00.000Z', pausedReason: 'daily', daily: { ...daily, used: 10 } }));
    const b = renderAt(<Sidebar onLogout={() => undefined} />, '/');
    expect(await screen.findByText('Tagesbudget erreicht, weiter ab 00:00')).toBeTruthy();
    b.unmount();

    api(() => ({ ...base, daily: { ...daily, override: 'raise', raisedBy: 5 } }));
    const c = renderAt(<Sidebar onLogout={() => undefined} />, '/');
    expect(await screen.findByText('Tagesbudget 4,5 von 15 %')).toBeTruthy();
    c.unmount();

    api(() => ({ ...base, daily: { ...daily, override: 'off' } }));
    renderAt(<Sidebar onLogout={() => undefined} />, '/');
    expect(await screen.findByText('Tagesbudget heute aus')).toBeTruthy();
  });

  it('shows the windows with a tooltip when collapsed', async () => {
    useUi.setState({ sidebarCollapsed: true });
    api(() => ({
      pausedUntil: null,
      running: 0,
      queued: 0,
      windows: { five_hour: { utilization: 42, resetsAt: null }, seven_day: { utilization: 63, resetsAt: null } },
    }));
    renderAt(<Sidebar onLogout={() => undefined} />, '/');
    expect(await screen.findByTitle('5h-Fenster 42 %, Woche 63 %')).toBeTruthy();
  });

  it('shows the limit pause,the update pause and load errors of the 5h window', async () => {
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
