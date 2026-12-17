import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { mockApi, renderAt, status } from '../test-utils';
import { DesignPage } from './DesignPage';

const route = '/p/:projectKey/design';
const open = (search = '') => renderAt(<DesignPage />, `/p/CBS/design${search}`, route);
afterEach(() => vi.unstubAllGlobals());

const draft = (id: string, name: string, previewUrl: string | null, screenshots: unknown[] = []) => ({
  id,
  name,
  path: `${id}-${name}.html`,
  previewUrl,
  screenshots,
});

describe('DesignPage', () => {
  it('shows skeleton, then drafts; the viewer iframe is sandboxed without allow-same-origin', async () => {
    mockApi({
      'GET /projects/CBS/design': () => ({
        syncedAt: '2026-12-12T10:00:00.000Z',
        drafts: [
          draft('P-01', 'start', '/api/img.png'),
          draft('P-02', 'board', null, [{ name: 'a.png', url: '/api/s/a.png', createdAt: 'x' }]),
        ],
      }),
      'GET /projects/CBS/design/draft.*': () => ({ html: '<p>Entwurf</p>' }),
      'GET /projects/CBS/design/tokens': () => ({ json: '{"a":1}', css: null }),
    });
    open('?d=P-02');
    expect(screen.getByRole('status', { name: 'Entwürfe laden' })).toBeTruthy();
    expect(await screen.findByRole('heading', { name: /board/ })).toBeTruthy();
    expect(screen.getByAltText('Vorschau P-01')).toBeTruthy();
    const frames = await screen.findAllByTitle(/Entwurf P-02|Vorschau P-02/);
    for (const f of frames) {
      const sandbox = f.getAttribute('sandbox') ?? '';
      expect(sandbox).toBe('allow-scripts');
      expect(sandbox).not.toContain('allow-same-origin');
    }
    expect(screen.getByAltText('a.png')).toBeTruthy();
    await userEvent.click(screen.getByText('Design-Tokens (nur lesbar)'));
    expect(await screen.findByLabelText('tokens.json')).toBeTruthy();
  });

  it('switches the selected draft and uploads a screenshot', async () => {
    const calls = mockApi({
      'GET /projects/CBS/design': () => ({ syncedAt: null, drafts: [draft('P-01', 'a', '/i.png'), draft('P-02', 'b', '/j.png')] }),
      'GET /projects/CBS/design/draft.*': () => ({ html: '<p>x</p>' }),
      'GET /projects/CBS/design/tokens': () => ({ json: null, css: null }),
      'POST /projects/CBS/design/P-02/screenshots': () => ({ name: 'x' }),
    });
    open();
    await screen.findByRole('heading', { name: /a/ });
    await userEvent.click(screen.getAllByRole('button').find((b) => b.textContent?.includes('P-02'))!);
    expect(await screen.findByRole('heading', { name: /P-02/ })).toBeTruthy();
    const input = screen.getByLabelText('Screenshot auswählen');
    await userEvent.upload(input, new File(['x'], 'u.png', { type: 'image/png' }));
    await vi.waitFor(() => expect(calls.some((c) => c.method === 'POST')).toBe(true));
  });

  it('shows the empty state and the error state with retry', async () => {
    mockApi({ 'GET /projects/CBS/design': () => ({ syncedAt: null, drafts: [] }) });
    open();
    expect(await screen.findByText('Noch keine Entwürfe')).toBeTruthy();
  });

  it('HIVE-105: shows file count, last sync time and error; button triggers a sync', async () => {
    const calls = mockApi({
      'GET /projects/CBS/design': () => ({ syncedAt: null, fileCount: 12, syncError: 'Der Rechner des Projekts ist offline', drafts: [] }),
      'POST /projects/CBS/design/sync': () => ({ ok: false, error: 'x' }),
    });
    open();
    expect(await screen.findByText(/Noch nicht abgeglichen/)).toBeTruthy();
    expect(screen.getByText(/12 Dateien/)).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain('offline');
    await userEvent.click(screen.getByRole('button', { name: 'Jetzt abgleichen' }));
    await vi.waitFor(() => expect(calls.some((c) => c.method === 'POST')).toBe(true));
  });

  it('HIVE-133: Stand-Zeile mit Quelle GitHub und Hinweis bei Abweichung des Rechners', async () => {
    mockApi({
      'GET /projects/CBS/design': () => ({
        syncedAt: new Date().toISOString(),
        fileCount: 3,
        syncError: null,
        drafts: [],
        stand: { source: 'github', ref: 'dev', commit: 'a1b2c3d4e5', fallbackReason: null, machineDiffers: 2 },
      }),
    });
    open();
    expect(await screen.findByText(/Stand: dev · a1b2c3d · gerade eben/)).toBeTruthy();
    expect(screen.getByText('Quelle GitHub')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toContain('2 Dateien einen anderen Stand als GitHub');
  });

  it('HIVE-133: Rückfall zeigt Quelle Rechner mit Grund', async () => {
    mockApi({
      'GET /projects/CBS/design': () => ({
        syncedAt: new Date().toISOString(),
        fileCount: 1,
        syncError: null,
        drafts: [],
        stand: { source: 'machine', ref: 'dev', commit: null, fallbackReason: 'Das GitHub-Rate-Limit ist erreicht' },
      }),
    });
    open();
    expect(await screen.findByText('Quelle Rechner')).toBeTruthy();
    expect(screen.getByText(/Rate-Limit ist erreicht, der Rechner liefert/)).toBeTruthy();
  });

  it('HIVE-165: Handy zeigt Karten, Reiter und Vollbild-Betrachter mit Zurück-Pfeil', async () => {
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: true, media: q, addEventListener: () => {}, removeEventListener: () => {} }));
    mockApi({
      'GET /projects/CBS/design': () => ({ syncedAt: null, drafts: [draft('P-01', 'start', '/api/img.png')] }),
      'GET /projects/CBS/design/draft.*': () => ({ html: '<p>x</p>' }),
      'GET /projects/CBS/design/tokens': () => ({ json: '{"a":1}', css: null }),
    });
    open();
    await userEvent.click(await screen.findByRole('tab', { name: 'Design-System' }));
    expect(await screen.findByLabelText('tokens.json')).toBeTruthy();
    await userEvent.click(screen.getByRole('tab', { name: 'Entwürfe' }));
    await userEvent.click(await screen.findByRole('button', { name: /start/ }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toBeTruthy();
    const pane = screen.getByTestId('zoom-pane');
    expect(pane.style.touchAction).toBe('none');
    const content = screen.getByTestId('zoom-content');
    // double tap zooms in, a second double tap returns to "fit"
    const tap = () => {
      fireEvent.pointerDown(pane, { pointerId: 1, clientX: 50, clientY: 50 });
      fireEvent.pointerUp(pane, { pointerId: 1, clientX: 50, clientY: 50 });
    };
    tap();
    tap();
    const zoomed = content.style.transform;
    expect(zoomed).toMatch(/scale\(/);
    fireEvent.pointerDown(pane, { pointerId: 1, clientX: 50, clientY: 50 });
    fireEvent.pointerMove(pane, { pointerId: 1, clientX: 40, clientY: 40 });
    fireEvent.pointerDown(pane, { pointerId: 2, clientX: 100, clientY: 50 });
    fireEvent.pointerMove(pane, { pointerId: 2, clientX: 160, clientY: 50 });
    fireEvent.pointerUp(pane, { pointerId: 2 });
    fireEvent.pointerUp(pane, { pointerId: 1 });
    await userEvent.click(screen.getByRole('button', { name: 'Zurück zur Liste' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('shows an error with retry', async () => {
    let fail = true;
    mockApi({ 'GET /projects/CBS/design': () => (fail ? status(500, 'Kaputt') : { syncedAt: null, drafts: [] }) });
    open();
    expect(await screen.findByText('Kaputt')).toBeTruthy();
    fail = false;
    await userEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }));
    expect(await screen.findByText('Noch keine Entwürfe')).toBeTruthy();
  });
});
