import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { mockApi, renderAt, status } from '../test-utils';
import { Acceptance } from './Acceptance';

afterEach(() => vi.unstubAllGlobals());

const detail = (over: object = {}) => ({
  ticket: { key: 'HIVE-4', description: '## Akzeptanzkriterien\n- [ ] Eins\n- [ ] Zwei\n', blockedBy: [], acceptance: {}, ...over },
  comments: [],
  attachments: [],
});

describe('Acceptance', () => {
  it('shows a skeleton, then the error state', async () => {
    mockApi({ 'GET /tickets/:key': () => new Promise(() => undefined) as never });
    renderAt(<Acceptance ticketKey="HIVE-4" doneColumnId="d" />, '/');
    expect(screen.getByLabelText('Abnahme lädt')).toBeTruthy();
  });

  it('shows the error state', async () => {
    mockApi({ 'GET /tickets/:key': () => status(500, 'Kaputt') });
    renderAt(<Acceptance ticketKey="HIVE-4" doneColumnId="d" />, '/');
    expect(await screen.findByText('Abnahme konnte nicht geladen werden')).toBeTruthy();
  });

  it('shows the error state for an answer without a ticket instead of crashing', async () => {
    mockApi({ 'GET /tickets/:key': () => [] });
    renderAt(<Acceptance ticketKey="HIVE-4" doneColumnId="d" />, '/');
    expect(await screen.findByText('Abnahme konnte nicht geladen werden')).toBeTruthy();
  });

  it('shows an empty hint without criteria and allows passing', async () => {
    mockApi({ 'GET /tickets/:key': () => detail({ description: 'Text' }) });
    renderAt(<Acceptance ticketKey="HIVE-4" doneColumnId="d" />, '/');
    expect(await screen.findByText(/keine Akzeptanzkriterien/)).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Bestanden' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('locks "Bestanden" until all criteria are ticked or skipped and saves marks', async () => {
    const m = mockApi({
      'GET /tickets/:key': () => detail(),
      'PUT /tickets/:key/acceptance': () => ({ acceptance: { Eins: 'checked' } }),
    });
    renderAt(<Acceptance ticketKey="HIVE-4" doneColumnId="d" />, '/');
    const pass = (await screen.findByRole('button', { name: 'Bestanden' })) as HTMLButtonElement;
    expect(pass.disabled).toBe(true);
    fireEvent.click(screen.getByLabelText('Eins'));
    await waitFor(() =>
      expect(m.some((c) => c.method === 'PUT' && JSON.stringify(c.body) === '{"criterion":"Eins","state":"checked"}')).toBe(true),
    );
  });

  it('asks for confirmation while an open bug hangs on the ticket', async () => {
    const m = mockApi({
      'GET /tickets/:key': () =>
        detail({ description: 'x', blockedBy: [{ id: 'b', key: 'HIVE-9', title: 'Kaputt', done: false, type: 'bug' }] }),
      'POST /tickets/:key/move': () => ({}),
    });
    renderAt(<Acceptance ticketKey="HIVE-4" doneColumnId="d" />, '/');
    fireEvent.click(await screen.findByRole('button', { name: 'Bestanden' }));
    expect(m.some((c) => c.path.endsWith('/move'))).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Trotzdem bestanden' }));
    await waitFor(() =>
      expect(m.some((c) => c.path === '/tickets/HIVE-4/move' && JSON.stringify(c.body) === '{"columnId":"d","position":0,"confirmOpenBugs":true}')).toBe(true),
    );
  });

  it('reports a bug through the form', async () => {
    const m = mockApi({
      'GET /tickets/:key': () => detail({ description: 'x' }),
      'POST /tickets/:key/report-bug': () => ({ ticket: {}, bug: { key: 'HIVE-10' } }),
    });
    renderAt(<Acceptance ticketKey="HIVE-4" doneColumnId="d" />, '/');
    fireEvent.click(await screen.findByRole('button', { name: 'Fehler melden' }));
    fireEvent.change(screen.getByLabelText('Was passiert?'), { target: { value: 'kaputt' } });
    fireEvent.change(screen.getByLabelText('Was erwartest du?'), { target: { value: 'heil' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Fehler melden' }).at(-1)!);
    await waitFor(() =>
      expect(m.some((c) => c.path === '/tickets/HIVE-4/report-bug' && JSON.stringify(c.body) === '{"happened":"kaputt","expected":"heil","returnToDev":false}')).toBe(true),
    );
  });

  it('skips and restores a criterion', async () => {
    const m = mockApi({
      'GET /tickets/:key': () => detail({ acceptance: { Zwei: 'skipped' } }),
      'PUT /tickets/:key/acceptance': () => ({ acceptance: { Zwei: 'skipped' } }),
    });
    renderAt(<Acceptance ticketKey="HIVE-4" doneColumnId="d" />, '/');
    fireEvent.click((await screen.findAllByRole('button', { name: 'Überspringen' }))[0]!);
    await waitFor(() => expect(m.some((c) => c.method === 'PUT' && JSON.stringify(c.body) === '{"criterion":"Eins","state":"skipped"}')).toBe(true));
    fireEvent.click(await screen.findByRole('button', { name: 'Zurücknehmen' }));
    await waitFor(() => expect(m.some((c) => c.method === 'PUT' && JSON.stringify(c.body) === '{"criterion":"Zwei","state":null}')).toBe(true));
  });

  it('returns to development from the form, picks files and cancels', async () => {
    const m = mockApi({
      'GET /tickets/:key': () => detail({ description: 'x' }),
      'POST /tickets/:key/report-bug': () => ({ ticket: {}, bug: null }),
    });
    renderAt(<Acceptance ticketKey="HIVE-4" doneColumnId="d" />, '/');
    fireEvent.click(await screen.findByRole('button', { name: 'Fehler melden' }));
    const file = new File(['x'], 'a.png', { type: 'image/png' });
    fireEvent.change(screen.getByLabelText(/Bild wählen/), { target: { files: [file] } });
    fireEvent.click(screen.getByRole('button', { name: 'Abbrechen' }));
    expect(screen.queryByLabelText('Was passiert?')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Fehler melden' }));
    fireEvent.change(screen.getByLabelText('Was passiert?'), { target: { value: 'a' } });
    fireEvent.change(screen.getByLabelText('Was erwartest du?'), { target: { value: 'b' } });
    fireEvent.click(screen.getByLabelText(/Zurück an die Entwicklung/));
    fireEvent.submit(screen.getByRole('form', { name: 'Fehler melden' }));
    await waitFor(() => expect(m.some((c) => c.path === '/tickets/HIVE-4/report-bug')).toBe(true));
  });

  it('cancels the open-bug confirmation', async () => {
    mockApi({
      'GET /tickets/:key': () =>
        detail({ description: 'x', blockedBy: [{ id: 'b', key: 'HIVE-9', title: 'Kaputt', done: false, type: 'bug' }] }),
    });
    renderAt(<Acceptance ticketKey="HIVE-4" doneColumnId="d" />, '/');
    fireEvent.click(await screen.findByRole('button', { name: 'Bestanden' }));
    fireEvent.click(screen.getByRole('button', { name: 'Abbrechen' }));
    expect(screen.queryByRole('button', { name: 'Trotzdem bestanden' })).toBeNull();
  });

  it('compact mode shows "Prüfen" instead of "Fehler melden" while marks are missing', async () => {
    mockApi({ 'GET /tickets/:key': () => detail() });
    renderAt(<Acceptance ticketKey="HIVE-4" doneColumnId="d" href="/p/HIVE/t/HIVE-4" compact />, '/');
    expect((await screen.findByRole('link', { name: 'Prüfen' })).getAttribute('href')).toBe('/p/HIVE/t/HIVE-4');
    expect(screen.queryByRole('button', { name: 'Fehler melden' })).toBeNull();
  });
});
