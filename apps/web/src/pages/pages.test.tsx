import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { Board, TicketDetail } from '@ab/shared';
import { mockApi, renderAt, status } from '../test-utils';
import { ProjectsPage } from './ProjectsPage';
import { BoardPage, TicketCard } from './BoardPage';
import { board as makeBoard } from '../board/logic.test';
import { App } from '../App';
import { toast, Toaster } from '../ui/toast';
import { render } from '@testing-library/react';

afterEach(() => {
  vi.unstubAllGlobals();
  toast.clear();
});

const detail = (b: Board): TicketDetail => ({
  ticket: { ...b.tickets[0]!, description: '## Ziel\n- [ ] Speichern' },
  comments: [
    {
      id: 'c1',
      ticketId: '1',
      authorRole: 'developer',
      authorName: 'Entwickler',
      body: 'Erledigt **fast**',
      createdAt: '2026-12-10T10:00:00Z',
    },
  ],
  attachments: [
    {
      id: 'a1',
      ticketId: '1',
      fileName: 'shop.png',
      mimeType: 'image/png',
      sizeBytes: 2048,
      createdAt: '2026-12-10T10:00:00Z',
    },
    {
      id: 'a2',
      ticketId: '1',
      fileName: 'log.txt',
      mimeType: 'text/plain',
      sizeBytes: 300,
      createdAt: '2026-12-10T10:00:00Z',
    },
  ],
});

describe('ProjectsPage', () => {
  it('shows the empty state and creates a project with a suggested key', async () => {
    const calls = mockApi({
      'GET /projects': () => [],
      'GET /machines': () => [
        { id: '3f2b8c1e-5d47-4a9b-8e21-6c0d9f4a7b13', name: 'Dev-PC', online: true, revokedAt: null },
        { id: 'm2', name: 'Alt-PC', online: false, revokedAt: '2026-01-01T00:00:00Z' },
      ],
      'POST /projects': (b) => ({ id: 'p', ...(b as object), paused: false, createdAt: '' }),
    });
    renderAt(<ProjectsPage />, '/', '/');
    fireEvent.click(await screen.findByRole('button', { name: 'Projekt anlegen' }));
    fireEvent.change(screen.getByPlaceholderText('Cozy Business Spiel'), { target: { value: 'Cozy Business Spiel' } });
    expect(screen.getByDisplayValue('CBS')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Weiter' }));
    // machine step: revoked machines are hidden
    expect(await screen.findByText('Dev-PC')).toBeTruthy();
    expect(screen.queryByText('Alt-PC')).toBeNull();
    fireEvent.click(screen.getByLabelText('Dev-PC'));
    fireEvent.click(screen.getByRole('button', { name: 'Weiter' }));
    fireEvent.change(screen.getByLabelText('Pfad auf der Maschine'), { target: { value: 'D:/repo' } });
    fireEvent.change(screen.getByLabelText('Agenten gleichzeitig'), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Weiter' }));
    // summary, then back keeps the input
    expect(screen.getByText('D:/repo')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Zurück' }));
    expect((screen.getByLabelText('Pfad auf der Maschine') as HTMLInputElement).value).toBe('D:/repo');
    fireEvent.click(screen.getByRole('button', { name: 'Weiter' }));
    fireEvent.click(screen.getByRole('button', { name: 'Projekt anlegen' }));
    await screen.findByTestId('elsewhere');
    expect(calls.find((c) => c.method === 'POST')!.body).toEqual({
      name: 'Cozy Business Spiel',
      key: 'CBS',
      machineId: '3f2b8c1e-5d47-4a9b-8e21-6c0d9f4a7b13',
      repoPath: 'D:/repo',
      repoUrl: null,
      maxParallelAgents: 2,
    });
  });

  it('shows the empty machine hint and validates the basics', async () => {
    mockApi({
      'GET /projects': () => [{ id: 'p', key: 'CBS', name: 'Cozy', paused: false, createdAt: '' }],
      'GET /machines': () => [],
      'POST /projects': () => status(409, 'Das Kürzel CBS ist schon vergeben'),
    });
    renderAt(<ProjectsPage />, '/');
    expect(await screen.findByText('Cozy')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Projekt anlegen' }));
    fireEvent.change(screen.getByPlaceholderText('Cozy Business Spiel'), { target: { value: 'X' } });
    fireEvent.change(screen.getByLabelText('Kürzel'), { target: { value: '1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Weiter' }));
    expect(await screen.findByText(/Kürzel: 2 bis 10 Zeichen/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Kürzel'), { target: { value: 'CBS' } });
    fireEvent.click(screen.getByRole('button', { name: 'Weiter' }));
    expect(await screen.findByText('Keine Maschine verbunden')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Weiter' }));
    fireEvent.change(screen.getByLabelText('Agenten gleichzeitig'), { target: { value: '0' } });
    fireEvent.click(screen.getByRole('button', { name: 'Weiter' }));
    expect(await screen.findByText('Mindestens 1 Agent')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Agenten gleichzeitig'), { target: { value: '1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Weiter' }));
    fireEvent.click(screen.getByRole('button', { name: 'Projekt anlegen' }));
    expect(await screen.findByText('Das Kürzel CBS ist schon vergeben')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Abbrechen' }));
  });

  it('shows an error state', async () => {
    mockApi({ 'GET /projects': () => status(500, 'kaputt') });
    renderAt(<ProjectsPage />, '/');
    expect(await screen.findByText('kaputt')).toBeTruthy();
  });
});

describe('BoardPage', () => {
  it('renders columns, creates a ticket and opens the panel', async () => {
    const b = makeBoard();
    const calls = mockApi({
      'GET /projects/CBS/board': () => b,
      'POST /projects/CBS/tickets': (body) => ({
        ...b.tickets[0]!,
        id: '9',
        key: 'CBS-9',
        title: (body as { title: string }).title,
      }),
      'GET /tickets/:key': () => detail(b),
    });
    renderAt(<BoardPage />, '/p/CBS', '/p/:projectKey');
    expect(await screen.findByRole('region', { name: 'Neu' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Ticket in Bereit anlegen' }));
    const input = screen.getByLabelText('Titel des neuen Tickets');
    fireEvent.change(input, { target: { value: 'Shop-UI' } });
    fireEvent.submit(input);
    expect(await screen.findByText('Shop-UI')).toBeTruthy();
    expect(calls.find((c) => c.method === 'POST')!.body).toMatchObject({ title: 'Shop-UI', columnId: 'b' });
    fireEvent.mouseEnter(screen.getByText('CBS-1').closest('article')!);
    fireEvent.click(screen.getByText('CBS-1'));
  });

  it('links the project name to the project list (HIVE-175)', async () => {
    const b = makeBoard();
    mockApi({ 'GET /projects/CBS/board': () => b });
    renderAt(<BoardPage />, '/p/CBS', '/p/:projectKey');
    const link = await screen.findByRole('link', { name: b.project.name });
    expect(link.getAttribute('href')).toBe('/projekte');
  });

  it('loads more tickets of a long column', async () => {
    const b = { ...makeBoard(), hidden: { b: 2 } };
    let fail = true;
    const calls = mockApi({
      'GET /projects/CBS/board': () => b,
      'GET /columns/:id/tickets.*': () =>
        fail ? status(500, 'kaputt') : [{ ...b.tickets[3]!, id: '8', key: 'CBS-8', title: 'Spät', position: 1 }],
    });
    render(<Toaster />);
    renderAt(<BoardPage />, '/p/CBS', '/p/:projectKey');
    const button = await screen.findByRole('button', { name: 'Mehr laden (2)' });
    fireEvent.click(button);
    expect(await screen.findByText('Weitere Tickets nicht geladen')).toBeTruthy();
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Mehr laden (2)' }));
    expect(await screen.findByText('Spät')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Mehr laden (1)' })).toBeTruthy();
    expect(calls.filter((c) => c.path.startsWith('/columns/b/tickets?offset=1'))).toHaveLength(2);
  });

  describe('virtualized columns', () => {
    const many = (n: number, hidden = 0): Board => {
      const b = makeBoard();
      const extra = Array.from({ length: n }, (_, i) => ({
        ...b.tickets[3]!,
        id: `v${i}`,
        key: `CBS-v${i}`,
        title: `Karte ${i}`,
        columnId: 'b',
        position: i + 1,
      }));
      return { ...b, tickets: [...b.tickets, ...extra], hidden: hidden ? { b: hidden } : undefined };
    };
    const stubLayout = () => {
      vi.stubGlobal(
        'ResizeObserver',
        class {
          observe() {}
          unobserve() {}
          disconnect() {}
        },
      );
      vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(600);
      vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(288);
      // the virtualizer reads the scroll element via getBoundingClientRect, which is all zero in jsdom
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 288, 600));
    };
    afterEach(() => vi.restoreAllMocks());

    it('renders every card up to the threshold', async () => {
      stubLayout();
      mockApi({ 'GET /projects/CBS/board': () => many(49) }); // 1 + 49 = 50 in column b
      renderAt(<BoardPage />, '/p/CBS', '/p/:projectKey');
      await screen.findByRole('region', { name: 'Bereit' });
      expect(screen.getByText('CBS-v48')).toBeTruthy();
      expect(screen.getByRole('region', { name: 'Bereit' }).querySelectorAll('article')).toHaveLength(50);
    });

    it('renders only a window of cards above the threshold, count stays total', async () => {
      stubLayout();
      mockApi({ 'GET /projects/CBS/board': () => many(50, 7) }); // 51 loaded
      renderAt(<BoardPage />, '/p/CBS', '/p/:projectKey');
      const region = await screen.findByRole('region', { name: 'Bereit' });
      const rendered = region.querySelectorAll('article').length;
      expect(rendered).toBeGreaterThan(0);
      expect(rendered).toBeLessThan(51);
      expect(screen.queryByText('CBS-v49')).toBeNull();
      expect(region.querySelector('header')!.textContent).toContain('58');
      expect(screen.getByRole('button', { name: 'Mehr laden (7)' })).toBeTruthy();
    });

    it('loads more with offset = loaded count', async () => {
      stubLayout();
      const calls = mockApi({
        'GET /projects/CBS/board': () => many(50, 2),
        'GET /columns/:id/tickets.*': () => [],
      });
      renderAt(<BoardPage />, '/p/CBS', '/p/:projectKey');
      fireEvent.click(await screen.findByRole('button', { name: 'Mehr laden (2)' }));
      await waitFor(() => expect(calls.some((c) => c.path.startsWith('/columns/b/tickets?offset=51'))).toBe(true));
    });
  });

  it('HIVE-179: a comment with screenshots shows thumbnails that open the attachments tab', async () => {
    const b = makeBoard();
    const id = '11111111-1111-1111-1111-111111111111';
    const d = detail(b);
    d.comments[0]!.body = `Fertig attachment:CBS-1/${id}`;
    d.attachments = [
      { id, ticketId: '1', fileName: 'neu.png', mimeType: 'image/png', sizeBytes: 100, hasThumbnail: true, createdAt: '2026-12-10T10:00:00Z' },
    ];
    mockApi({ 'GET /projects/CBS/board': () => b, 'GET /tickets/:key': () => d });
    renderAt(<BoardPage />, '/p/CBS/t/CBS-1', '/p/:projectKey/t/:ticketKey');
    const btn = await screen.findByRole('button', { name: 'neu.png vergrößern' });
    expect(screen.queryByText(/attachment:/)).toBeNull();
    fireEvent.click(btn);
    await waitFor(() => expect(screen.getAllByRole('dialog').length).toBeGreaterThan(0));
  });

  it('HIVE-262: an unknown attachment ref shows a fallback instead of raw text', async () => {
    const b = makeBoard();
    const d = detail(b);
    d.comments[0]!.body = 'Fertig attachment:CBS-1/99999999-9999-9999-9999-999999999999';
    mockApi({ 'GET /projects/CBS/board': () => b, 'GET /tickets/:key': () => d });
    renderAt(<BoardPage />, '/p/CBS/t/CBS-1', '/p/:projectKey/t/:ticketKey');
    expect(await screen.findByText('Anhang nicht verfügbar')).toBeTruthy();
    expect(screen.queryByText(/attachment:/)).toBeNull();
  });

  it('shows the ticket panel with markdown, edits and comments', async () => {
    const b = makeBoard();
    const calls = mockApi({
      'GET /projects/CBS/board': () => b,
      'GET /tickets/:key': () => detail(b),
      'PATCH /tickets/:key': (body) => ({ ...detail(b).ticket, ...(body as object) }),
      'POST /tickets/:key/comments': (body) => ({
        id: 'c2',
        ticketId: '1',
        authorRole: 'human',
        authorName: 'sven',
        body: (body as { body: string }).body,
        createdAt: '2026-12-10T11:00:00Z',
      }),
    });
    renderAt(<BoardPage />, '/p/CBS/t/CBS-1', '/p/:projectKey/t/:ticketKey');
    expect(await screen.findByRole('heading', { name: 'Ziel' })).toBeTruthy();
    expect(screen.getByText('fast')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Storypoints'), { target: { value: '5' } });
    fireEvent.change(screen.getByLabelText('Priorität'), { target: { value: '1' } });
    fireEvent.change(screen.getByLabelText('Storypoints'), { target: { value: '' } });
    const title = screen.getByLabelText('Titel');
    fireEvent.change(title, { target: { value: 'Neuer Titel' } });
    fireEvent.keyDown(title, { key: 'Enter' });
    fireEvent.blur(title);

    fireEvent.click(screen.getByRole('button', { name: 'Bearbeiten' }));
    fireEvent.change(screen.getByLabelText('Beschreibung in Markdown'), { target: { value: 'Neu' } });
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(screen.queryByLabelText('Beschreibung in Markdown')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Bearbeiten' }));
    fireEvent.click(screen.getByRole('button', { name: 'Abbrechen' }));

    fireEvent.change(screen.getByLabelText('Kommentar'), { target: { value: 'Bitte auch beim Szenenwechsel' } });
    fireEvent.click(screen.getByRole('button', { name: 'Kommentieren' }));
    await waitFor(() => expect((screen.getByLabelText('Kommentar') as HTMLTextAreaElement).value).toBe(''));
    const newest = await screen.findByText('Bitte auch beim Szenenwechsel');
    // HIVE-163: newest comment on top, the input above the list
    const older = screen.getByText('fast');
    expect(newest.compareDocumentPosition(older) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(
      screen.getByLabelText('Kommentar').compareDocumentPosition(newest) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    const patches = calls.filter((c) => c.method === 'PATCH').map((c) => c.body);
    expect(patches).toEqual(
      expect.arrayContaining([
        { storyPoints: 5 },
        { priority: 1 },
        { storyPoints: null },
        { title: 'Neuer Titel' },
        { description: 'Neu' },
      ]),
    );
    // HIVE-261: Schließen-X sitzt in der Kopfzeile, nicht in einer eigenen Zeile darunter
    const closeButton = screen.getByRole('button', { name: 'Schließen' });
    expect(closeButton.closest('header')).not.toBeNull();
    expect(closeButton.closest('header')).toBe(screen.getByRole('button', { name: 'Ticket löschen' }).closest('header'));
    fireEvent.click(closeButton);
    await screen.findByTestId('elsewhere');
  });

  it('hints at a new comment instead of jumping when scrolled down', async () => {
    const b = makeBoard();
    mockApi({
      'GET /projects/CBS/board': () => b,
      'GET /tickets/:key': () => detail(b),
      'POST /tickets/:key/comments': (body) => ({
        id: 'c3',
        ticketId: '1',
        authorRole: 'human',
        authorName: 'sven',
        body: (body as { body: string }).body,
        createdAt: '2026-12-10T12:00:00Z',
      }),
    });
    const spy = vi.spyOn(HTMLElement.prototype, 'scrollTop', 'get').mockReturnValue(100);
    const scrollTo = vi.fn();
    HTMLElement.prototype.scrollTo = scrollTo as unknown as typeof HTMLElement.prototype.scrollTo;
    try {
      renderAt(<BoardPage />, '/p/CBS/t/CBS-1', '/p/:projectKey/t/:ticketKey');
      await screen.findByRole('heading', { name: 'Ziel' });
      fireEvent.change(screen.getByLabelText('Kommentar'), { target: { value: 'Noch einer' } });
      fireEvent.click(screen.getByRole('button', { name: 'Kommentieren' }));
      const hint = await screen.findByRole('button', { name: '1 neuer Kommentar oben' });
      fireEvent.click(hint);
      await waitFor(() => expect(screen.queryByRole('button', { name: '1 neuer Kommentar oben' })).toBeNull());
      expect(scrollTo).toHaveBeenCalled();
    } finally {
      delete (HTMLElement.prototype as { scrollTo?: unknown }).scrollTo;
      spy.mockRestore();
    }
  });

  it('shows errors for a missing board and a failing ticket', async () => {
    localStorage.clear();
    mockApi({ 'GET /projects/CBS/board': () => status(404, 'Projekt nicht gefunden') });
    renderAt(<BoardPage />, '/p/CBS', '/p/:projectKey');
    expect(await screen.findByText('Projekt nicht gefunden')).toBeTruthy();
  });

  it('clears a stale last board and falls back to the project list', async () => {
    localStorage.setItem('ab.lastBoard', 'CBS');
    mockApi({ 'GET /projects/CBS/board': () => status(404, 'Projekt nicht gefunden') });
    renderAt(<BoardPage />, '/p/CBS', '/p/:projectKey');
    await waitFor(() => expect(localStorage.getItem('ab.lastBoard')).toBeNull());
    expect(screen.queryByText('Projekt nicht gefunden')).toBeNull();
  });

  it('shows a ticket error and an empty board hint', async () => {
    const b = { ...makeBoard(), tickets: [] };
    mockApi({
      'GET /projects/CBS/board': () => b,
      'GET /tickets/:key': () => status(404, 'Ticket nicht gefunden'),
      'PATCH /tickets/:key': () => status(400, 'nope'),
    });
    renderAt(<BoardPage />, '/p/CBS/t/CBS-7', '/p/:projectKey/t/:ticketKey');
    expect(await screen.findByText('Noch keine Tickets')).toBeTruthy();
    expect(await screen.findByText('Ticket nicht gefunden')).toBeTruthy();
  });

  it('moves a ticket with "Weiter nach" and Alt+ArrowRight, then via the card menu', async () => {
    const b = makeBoard();
    const calls = mockApi({
      'GET /projects/CBS/board': () => b,
      'GET /tickets/:key': () => detail(b),
      'POST /tickets/:key/move': () => ({ ...b.tickets[0]!, columnId: 'b', position: 0 }),
    });
    renderAt(<BoardPage />, '/p/CBS/t/CBS-1', '/p/:projectKey/t/:ticketKey');
    await screen.findByRole('button', { name: 'Weiter nach Bereit' });
    fireEvent.keyDown(window, { key: 'ArrowRight', altKey: true });
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.path.includes('/move'))).toBe(true));
    expect(calls.find((c) => c.method === 'POST')!.body).toEqual({ columnId: 'b', position: 0 });
    // now in the last column: "Weiter" disappears
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Weiter nach/ })).toBeNull());
    // menu "Verschieben nach …" lists the other columns only
    fireEvent.click(screen.getAllByRole('button', { name: 'Verschieben nach …' })[0]!);
    expect(screen.getByRole('menuitem', { name: 'Neu' })).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: 'Bereit' })).toBeNull();
  });

  it('offers "Verschieben nach" in the panel and the card context menu', async () => {
    const b = makeBoard();
    const calls = mockApi({
      'GET /projects/CBS/board': () => b,
      'GET /tickets/:key': () => ({ ...detail(b), ticket: b.tickets[3]! }),
      'POST /tickets/:key/move': () => b.tickets[3]!,
    });
    renderAt(<BoardPage />, '/p/CBS/t/CBS-4', '/p/:projectKey/t/:ticketKey');
    await screen.findByRole('button', { name: 'Verschieben nach …' });
    // last column: no "Weiter" button
    expect(screen.queryByRole('button', { name: /^Weiter nach/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Verschieben nach …' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Neu' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'POST')).toBe(true));
    expect(calls.find((c) => c.method === 'POST')!.body).toEqual({ columnId: 'a', position: 0 });
    // context menu on a card in "Neu"
    fireEvent.contextMenu(screen.getByText('CBS-2'));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Weiter nach Bereit' }));
    await waitFor(() => expect(calls.filter((c) => c.method === 'POST').length).toBe(2));
  });

  it('rolls back and shows an error when moving fails', async () => {
    const b = makeBoard();
    mockApi({
      'GET /projects/CBS/board': () => b,
      'GET /tickets/:key': () => detail(b),
      'POST /tickets/:key/move': () => status(500, 'Server kaputt'),
    });
    render(<Toaster />);
    renderAt(<BoardPage />, '/p/CBS/t/CBS-1', '/p/:projectKey/t/:ticketKey');
    fireEvent.click(await screen.findByRole('button', { name: 'Weiter nach Bereit' }));
    expect(await screen.findByText('Verschieben fehlgeschlagen')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Weiter nach Bereit' })).toBeTruthy();
  });

  it('renders a dragging card', () => {
    renderAt(
      <TicketCard
        ticket={{ ...makeBoard().tickets[0]!, storyPoints: 3, assignedRole: 'developer', commentCount: 2 }}
        dragging
      />,
      '/',
    );
    expect(screen.getByTitle('3 Storypoints')).toBeTruthy();
    expect(screen.getByTitle('Entwickler')).toBeTruthy();
  });

  it('shows a lock with the first open predecessor and the rest in the tooltip (HIVE-31)', () => {
    const blockedBy = [
      { id: 'a', key: 'CBS-1', title: 'A', done: true },
      { id: 'b', key: 'CBS-2', title: 'B', done: false },
      { id: 'c', key: 'CBS-3', title: 'C', done: false },
    ];
    renderAt(<TicketCard ticket={{ ...makeBoard().tickets[0]!, blockedBy }} />, '/');
    expect(screen.getByText('wartet auf CBS-2')).toBeTruthy();
    expect(screen.getByTitle('Wartet außerdem auf CBS-3')).toBeTruthy();
  });

  it('names the column of an open predecessor (HIVE-181)', () => {
    const blockedBy = [{ id: 'a', key: 'CBS-1', title: 'A', done: false, column: 'In Arbeit' }];
    renderAt(<TicketCard ticket={{ ...makeBoard().tickets[0]!, blockedBy }} />, '/');
    expect(screen.getByText('wartet auf CBS-1 (In Arbeit)')).toBeTruthy();
  });

  it('highlights waiting for acceptance when the predecessor is in "Bereit zum Testen" (HIVE-181)', () => {
    const blockedBy = [{ id: 'a', key: 'CBS-1', title: 'A', done: false, column: 'Bereit zum Testen' }];
    renderAt(<TicketCard ticket={{ ...makeBoard().tickets[0]!, blockedBy }} />, '/');
    expect(screen.getByText('wartet auf Abnahme durch Sven').className).toContain('font-semibold');
  });

  it('shows how many tickets a ticket in "Bereit zum Testen" blocks (HIVE-181)', () => {
    const t = makeBoard().tickets[0]!;
    const blocks = [
      { id: 'x', key: 'CBS-7', title: 'X', done: false },
      { id: 'y', key: 'CBS-8', title: 'Y', done: false },
    ];
    const columns = [{ id: t.columnId, name: 'Bereit zum Testen' }] as never;
    renderAt(<TicketCard ticket={{ ...t, blocks }} columns={columns} />, '/');
    expect(screen.getByText('blockiert 2 Tickets')).toBeTruthy();
  });

  it('shows no lock once every predecessor is done', () => {
    const blockedBy = [{ id: 'a', key: 'CBS-1', title: 'A', done: true }];
    renderAt(<TicketCard ticket={{ ...makeBoard().tickets[0]!, blockedBy }} />, '/');
    expect(screen.queryByText(/wartet auf/)).toBeNull();
  });
});

describe('App routing and auth', () => {
  it('lands on the security page right after setup (no bounce from the cached 401)', async () => {
    let signedIn = false;
    mockApi({
      'GET /auth/me': () => (signedIn ? { username: 'sven', totpEnabled: false } : status(401)),
      'GET /auth/status': () => ({ setupRequired: !signedIn }),
      'POST /auth/setup': () => {
        signedIn = true;
        return { mfaRequired: false };
      },
      'GET /projects': () => [],
      'GET /notifications': () => [],
      'GET /health': () => ({ status: 'ok', version: '1.0.0', uptimeSeconds: 1 }),
    });
    renderAt(<App />, '/');
    fireEvent.change(await screen.findByLabelText('Benutzername'), { target: { value: 'sven' } });
    fireEvent.change(screen.getByLabelText('Passwort'), { target: { value: 'a-long-passphrase' } });
    fireEvent.change(screen.getByLabelText('Passwort wiederholen'), { target: { value: 'a-long-passphrase' } });
    fireEvent.click(screen.getByRole('button', { name: 'Konto anlegen' }));
    expect(await screen.findByRole('heading', { name: 'Sicherheit' })).toBeTruthy();
  });

  it('sends a new installation to setup', async () => {
    mockApi({ 'GET /auth/me': () => status(401), 'GET /auth/status': () => ({ setupRequired: true }) });
    renderAt(<App />, '/');
    expect(await screen.findByText('Willkommen bei Hivemind')).toBeTruthy();
  });

  it('logs in with a second factor', async () => {
    let loggedIn = false;
    mockApi({
      'GET /auth/me': () => (loggedIn ? { username: 'sven', totpEnabled: true } : status(401)),
      'GET /auth/status': () => ({ setupRequired: false }),
      'POST /auth/login': (b) =>
        (b as { password: string }).password === 'richtig'
          ? { mfaRequired: true }
          : status(401, 'Benutzername oder Passwort falsch'),
      'POST /auth/totp/verify': (b) =>
        (b as { code: string }).code === '123456' ? ((loggedIn = true), undefined) : status(401, 'Code ungültig'),
      'GET /projects': () => [],
      'GET /health': () => ({ status: 'ok', version: '1.0.0', uptimeSeconds: 1 }),
    });
    renderAt(<App />, '/');
    fireEvent.change(await screen.findByLabelText('Benutzername'), { target: { value: 'sven' } });
    fireEvent.change(screen.getByLabelText('Passwort'), { target: { value: 'falsch' } });
    fireEvent.click(screen.getByRole('button', { name: 'Anmelden' }));
    expect(await screen.findByText('Benutzername oder Passwort falsch')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Passwort'), { target: { value: 'richtig' } });
    fireEvent.click(screen.getByRole('button', { name: 'Anmelden' }));
    const code = await screen.findByLabelText('Sechsstelliger Code');
    fireEvent.change(code, { target: { value: '000 000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Bestätigen' }));
    expect(await screen.findByText('Code ungültig')).toBeTruthy();
    fireEvent.change(code, { target: { value: '123 456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Bestätigen' }));
    expect(await screen.findByText('Noch keine Projekte')).toBeTruthy();
    expect(await screen.findByText('Server verbunden · v1.0.0')).toBeTruthy();
  });

  it('logs in without a second factor and logs out', async () => {
    let loggedIn = false;
    mockApi({
      'GET /auth/me': () => (loggedIn ? { username: 'sven', totpEnabled: false } : status(401)),
      'GET /auth/status': () => ({ setupRequired: false }),
      'POST /auth/login': () => ((loggedIn = true), { mfaRequired: false }),
      'POST /auth/logout': () => ((loggedIn = false), undefined),
      'GET /projects': () => [],
      'GET /health': () => status(502),
    });
    renderAt(<App />, '/');
    fireEvent.change(await screen.findByLabelText('Benutzername'), { target: { value: 'sven' } });
    fireEvent.change(screen.getByLabelText('Passwort'), { target: { value: 'x' } });
    fireEvent.click(screen.getByRole('button', { name: 'Anmelden' }));
    expect(await screen.findByText('Server nicht erreichbar')).toBeTruthy();
    fireEvent.click(screen.getByRole('link', { name: 'Sicherheit' }));
    expect(await screen.findByText('Zwei-Faktor-Anmeldung')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Sicherheit' }).getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('link', { name: 'Projekte' }).getAttribute('aria-current')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Abmelden' }));
    expect(await screen.findByRole('button', { name: 'Anmelden' })).toBeTruthy();
  });

  describe('sidebar', () => {
    const signedIn = () =>
      mockApi({
        'GET /auth/me': () => ({ username: 'sven', totpEnabled: false }),
        'GET /projects': () => [],
        'GET /notifications': () => [],
        'GET /health': () => ({ status: 'ok', version: '1.0.0', uptimeSeconds: 1 }),
        'GET /queue': () => ({ pausedUntil: null, running: 1, queued: 2 }),
      });

    it('disables project entries without a project and enables them inside one', async () => {
      signedIn();
      renderAt(<App />, '/');
      const nav = await screen.findByRole('navigation', { name: 'Hauptnavigation' });
      expect(nav).toBeTruthy();
      expect(screen.getByRole('link', { name: 'Projekte' }).getAttribute('aria-current')).toBe('page');
      expect(screen.queryByRole('link', { name: 'Chat' })).toBeNull();
      expect(screen.queryByText('Chat')).toBeNull();
      expect(screen.getByText('Kein Projekt gewählt')).toBeTruthy();
      expect(await screen.findByText('1 laufen, 2 wartend')).toBeTruthy();
    });

    it('shows the project list at /projekte on a phone instead of redirecting to the inbox (HIVE-134)', async () => {
      vi.stubGlobal('matchMedia', (q: string) => ({
        matches: /max-width:\s*767px/.test(q),
        media: q,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      }));
      signedIn();
      renderAt(<App />, '/projekte');
      expect(await screen.findByText('Noch keine Projekte')).toBeTruthy();
      expect(screen.queryByRole('heading', { name: 'Posteingang' })).toBeNull();
    });

    it('marks the current project route and collapses with aria-expanded', async () => {
      localStorage.removeItem('hivemind.sidebarCollapsed');
      signedIn();
      mockApi({
        'GET /auth/me': () => ({ username: 'sven', totpEnabled: false }),
        'GET /projects': () => [],
        'GET /notifications': () => [],
        'GET /health': () => ({ status: 'ok', version: '1.0.0', uptimeSeconds: 1 }),
        'GET /queue': () => ({ pausedUntil: null, running: 0, queued: 0 }),
        'GET /projects/HIVE/board': () => status(404),
      });
      renderAt(<App />, '/p/HIVE/chat');
      const chat = await screen.findByRole('link', { name: 'Chat' });
      expect(chat.getAttribute('aria-current')).toBe('page');
      const nav = screen.getByRole('navigation', { name: 'Hauptnavigation' });
      expect(within(nav).getByRole('link', { name: 'Board' }).getAttribute('aria-current')).toBeNull();
      const toggle = screen.getByRole('button', { name: 'Seitenleiste einklappen' });
      expect(toggle.getAttribute('aria-expanded')).toBe('true');
      expect(toggle.getAttribute('aria-controls')).toBe('hauptnavigation');
      fireEvent.click(toggle);
      const open = screen.getByRole('button', { name: 'Seitenleiste ausklappen' });
      expect(open.getAttribute('aria-expanded')).toBe('false');
      expect(localStorage.getItem('hivemind.sidebarCollapsed')).toBe('true');
      expect(screen.getByRole('link', { name: 'Chat' }).getAttribute('title')).toBe('Chat');
      fireEvent.click(open);
      expect(localStorage.getItem('hivemind.sidebarCollapsed')).toBe('false');
    });
  });

  it('reports an unreachable server on login', async () => {
    mockApi({ 'GET /auth/me': () => status(401), 'GET /auth/status': () => ({ setupRequired: false }) });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (u: string) => (String(u).includes('login') ? Promise.reject(new Error('offline')) : status(401))),
    );
    renderAt(<App />, '/login');
    fireEvent.change(await screen.findByLabelText('Benutzername'), { target: { value: 'sven' } });
    fireEvent.click(screen.getByRole('button', { name: 'Anmelden' }));
    expect(await screen.findByText('Server nicht erreichbar')).toBeTruthy();
  });
});

describe('Toaster', () => {
  it('shows and auto-dismisses toasts', async () => {
    vi.useFakeTimers();
    render(<Toaster />);
    act(() => {
      toast.success('Gespeichert', 'Alles gut');
      toast.error('Fehler');
    });
    expect(screen.getByText('Gespeichert')).toBeTruthy();
    expect(screen.getByText('Fehler')).toBeTruthy();
    act(() => vi.advanceTimersByTime(5000));
    vi.useRealTimers();
    expect(toast.items()).toEqual([]);
  });
});
