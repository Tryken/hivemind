import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { mockApi, renderAt, status } from '../test-utils';
import { DocsPage } from './DocsPage';

const route = '/p/:projectKey/docs';
const open = () => renderAt(<DocsPage />, '/p/CBS/docs', route);
afterEach(() => vi.unstubAllGlobals());

describe('DocsPage', () => {
  it('shows skeletons while loading, then doc and decisions', async () => {
    mockApi({
      'GET /projects/CBS/docs/toc.*': () => ({ depth: 4, total: 0, topics: [] }),
      'GET /projects/CBS/docs': () => ({ projectDoc: '# Titel\n\nText <script>alert(1)</script>' }),
      'GET /projects/CBS/docs/decisions': () => ({
        state: 'ok',
        items: [
          {
            id: 'dec:1',
            title: 'Neo4j nutzen',
            summary: 'Graph',
            ticketKey: 'CBS-9',
            symbols: [{ path: 'a.ts', symbol: 'foo' }, { path: 'b.ts' }],
          },
        ],
      }),
    });
    open();
    expect(screen.getByRole('status', { name: 'Projektdokument lädt' })).toBeTruthy();
    expect(await screen.findByRole('heading', { name: 'Titel' })).toBeTruthy();
    expect(document.querySelector('script')).toBeNull();
    expect(await screen.findByText('Neo4j nutzen')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'CBS-9' }).getAttribute('href')).toBe('/p/CBS/t/CBS-9');
    expect(screen.getByText('a.ts · foo')).toBeTruthy();
    expect(screen.getByText('b.ts')).toBeTruthy();
  });

  it('shows a German hint when the knowledge graph is unavailable, with retry', async () => {
    let down = true;
    mockApi({
      'GET /projects/CBS/docs/toc.*': () => ({ depth: 4, total: 0, topics: [] }),
      'GET /projects/CBS/docs': () => ({ projectDoc: 'x' }),
      'GET /projects/CBS/docs/decisions': () =>
        down ? { state: 'unavailable', items: [] } : { state: 'empty', items: [] },
    });
    open();
    expect(await screen.findByText(/Der Wissensgraph ist gerade nicht erreichbar/)).toBeTruthy();
    down = false;
    await userEvent.click(screen.getAllByRole('button', { name: 'Erneut versuchen' })[0]!);
    expect(await screen.findByText('Noch keine Entscheidungen')).toBeTruthy();
  });

  it('shows the table of contents with counts, expands and selects an entry; search hits show their path', async () => {
    mockApi({
      'GET /projects/CBS/docs/toc.*': () => ({
        depth: 4,
        total: 2,
        topics: [
          {
            id: 't1',
            type: 'topic',
            title: 'Architektur',
            count: 2,
            children: [{ id: 'e1', type: 'entry', entryKind: 'Decision', title: 'Neo4j nutzen', count: 1, children: [] }],
          },
        ],
      }),
      'GET /projects/CBS/docs': () => ({ projectDoc: 'x' }),
      'GET /projects/CBS/docs/tickets': () => ({ state: 'empty', items: [] }),
      'GET /projects/CBS/docs/decisions': () => ({ state: 'empty', items: [] }),
      'GET /projects/CBS/docs/search.*': () => ({
        stub: false,
        hits: [{ id: 'e1', kind: 'Decision', title: 'Treffer', summary: 'S', score: 1, path: ['Architektur', 'Graph'] }],
      }),
      'GET /projects/CBS/docs/nodes/e1': () => ({
        node: { id: 'e1', kind: 'Decision', title: 'Neo4j nutzen', summary: 's', text: 'Begründung', path: '' },
        related: [],
      }),
    });
    open();
    const topic = await screen.findByRole('button', { name: /Architektur/ });
    expect(topic.getAttribute('aria-expanded')).toBe('false');
    expect(screen.getByLabelText('2 Einträge')).toBeTruthy();
    await userEvent.click(topic);
    await userEvent.click(screen.getByRole('button', { name: 'Neo4j nutzen' }));
    expect(await screen.findByText('Begründung')).toBeTruthy();
    await userEvent.type(screen.getByLabelText('Dokumentation durchsuchen'), 'x{enter}');
    expect((await screen.findByLabelText('Themenpfad')).textContent).toBe('Architektur › Graph');
  });

  it('a section with subsections folds open and can still be read; linked entries are clickable', async () => {
    const calls = mockApi({
      'GET /projects/CBS/docs/toc.*': () => ({
        depth: 8,
        total: 2,
        topics: [
          {
            id: 't1',
            type: 'topic',
            title: 'Dokumentation',
            count: 2,
            children: [
              {
                id: 's1',
                type: 'subtopic',
                title: 'api',
                count: 2,
                children: [
                  {
                    id: 'e1',
                    type: 'entry',
                    entryKind: 'DocSection',
                    title: 'API',
                    count: 2,
                    children: [{ id: 'e2', type: 'entry', entryKind: 'DocSection', title: 'Login', count: 1, children: [] }],
                  },
                ],
              },
            ],
          },
        ],
      }),
      'GET /projects/CBS/docs': () => ({ projectDoc: 'x' }),
      'GET /projects/CBS/docs/tickets': () => ({ state: 'empty', items: [] }),
      'GET /projects/CBS/docs/decisions': () => ({ state: 'empty', items: [] }),
      'GET /projects/CBS/docs/nodes/e1': () => ({
        node: { id: 'e1', kind: 'DocSection', title: 'API', summary: 's', text: 'Einleitung zur API', path: '' },
        related: [{ id: 'e2', kind: 'DocSection', title: 'Login', summary: '', relation: 'BELONGS_TO', direction: 'in' }],
      }),
      'GET /projects/CBS/docs/nodes/e2': () => ({
        node: { id: 'e2', kind: 'DocSection', title: 'Login', summary: 's', text: 'Tabelle der Login-Endpunkte', path: '' },
        related: [],
      }),
    });
    open();
    await userEvent.click(await screen.findByRole('button', { name: /Dokumentation/ }));
    await userEvent.click(screen.getByRole('button', { name: /^api\b/ }));
    const fold = screen.getByRole('button', { name: 'API aufklappen' });
    expect(fold.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('button', { name: 'Login' })).toBeNull();
    await userEvent.click(fold);
    expect(screen.getByRole('button', { name: 'API einklappen' }).getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('button', { name: 'Login' })).toBeTruthy(); // subsection reachable in the toc

    await userEvent.click(screen.getByRole('button', { name: 'API' })); // the title opens the section's own text
    expect(await screen.findByText('Einleitung zur API')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: /BELONGS_TO · Login/ })); // linked entry opens too
    expect(await screen.findByText('Tabelle der Login-Endpunkte')).toBeTruthy();
    expect(calls.some((c) => c.path === '/projects/CBS/docs/toc?depth=8')).toBe(true);
  });

  it('shows toc empty and error states', async () => {
    mockApi({
      'GET /projects/CBS/docs/toc.*': () => status(500, 'Toc kaputt'),
      'GET /projects/CBS/docs': () => ({ projectDoc: 'x' }),
      'GET /projects/CBS/docs/tickets': () => ({ state: 'empty', items: [] }),
      'GET /projects/CBS/docs/decisions': () => ({ state: 'empty', items: [] }),
    });
    open();
    expect(await screen.findByText('Toc kaputt')).toBeTruthy();
  });

  it('shows empty states',async () => {
    mockApi({
      'GET /projects/CBS/docs/toc.*': () => ({ depth: 4, total: 0, topics: [] }),
      'GET /projects/CBS/docs': () => ({ projectDoc: '  ' }),
      'GET /projects/CBS/docs/decisions': () => ({ state: 'empty', items: [] }),
    });
    open();
    expect(await screen.findByText('Noch keine Projektdokumentation')).toBeTruthy();
    expect(await screen.findByText('Noch keine Entscheidungen')).toBeTruthy();
  });

  it('shows error states with retry', async () => {
    let fail = true;
    mockApi({
      'GET /projects/CBS/docs/toc.*': () => ({ depth: 4, total: 0, topics: [] }),
      'GET /projects/CBS/docs': () => (fail ? status(500, 'Kaputt') : { projectDoc: 'ok' }),
      'GET /projects/CBS/docs/decisions': () => status(500, 'Graph weg'),
    });
    open();
    expect(await screen.findByText('Kaputt')).toBeTruthy();
    expect(await screen.findByText('Graph weg')).toBeTruthy();
    fail = false;
    await userEvent.click(screen.getAllByRole('button', { name: 'Erneut versuchen' })[0]!);
    expect(await screen.findByText('ok')).toBeTruthy();
  });

  it('search stub: placeholder note and empty state, no fake hits', async () => {
    const calls = mockApi({
      'GET /projects/CBS/docs/toc.*': () => ({ depth: 4, total: 0, topics: [] }),
      'GET /projects/CBS/docs': () => ({ projectDoc: 'x' }),
      'GET /projects/CBS/docs/decisions': () => ({ state: 'empty', items: [] }),
      'GET /projects/CBS/docs/search.*': () => ({ hits: [], stub: true }),
    });
    open();
    expect((screen.getByRole('button', { name: 'Suchen' }) as HTMLButtonElement).disabled).toBe(true);
    await userEvent.type(screen.getByLabelText('Dokumentation durchsuchen'), 'auth & co{enter}');
    expect(await screen.findByText(/Platzhalter/)).toBeTruthy();
    expect(screen.getByText('Keine Treffer')).toBeTruthy();
    expect(calls.some((c) => c.path === '/projects/CBS/docs/search?q=auth%20%26%20co')).toBe(true);
  });

  it('search hits load details on selection; search errors can be retried', async () => {
    let failSearch = true;
    mockApi({
      'GET /projects/CBS/docs/toc.*': () => ({ depth: 4, total: 0, topics: [] }),
      'GET /projects/CBS/docs': () => ({ projectDoc: 'x' }),
      'GET /projects/CBS/docs/tickets': () => ({ state: 'empty', items: [] }),
      'GET /projects/CBS/docs/decisions': () => ({ state: 'empty', items: [] }),
      'GET /projects/CBS/docs/search.*': () =>
        failSearch
          ? status(500, 'Suche kaputt')
          : { stub: false, hits: [{ id: 'n1', kind: 'Decision', title: 'Treffer eins', summary: 'Auszug', score: 0.9 }] },
      'GET /projects/CBS/docs/nodes/n1': () => ({
        node: { id: 'n1', kind: 'Decision', title: 'Treffer eins', summary: 'Auszug', text: 'Volltext', path: '' },
        related: [{ id: 'n2', kind: 'Ticket', title: 'CBS-1', summary: '', relation: 'BELONGS_TO', direction: 'out' }],
      }),
    });
    open();
    await userEvent.type(screen.getByLabelText('Dokumentation durchsuchen'), 'x{enter}');
    expect(await screen.findByText('Suche kaputt')).toBeTruthy();
    failSearch = false;
    const retry = screen.getAllByRole('button', { name: 'Erneut versuchen' });
    await userEvent.click(retry[retry.length - 1]!);
    await userEvent.click(await screen.findByRole('button', { name: /Treffer eins/ }));
    await waitFor(() => expect(screen.getByText('Volltext')).toBeTruthy());
    expect(screen.getByText(/BELONGS_TO · CBS-1/)).toBeTruthy();
  });
});
