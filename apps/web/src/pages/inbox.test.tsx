import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { mockApi, renderAt, status } from '../test-utils';
import { InboxPage } from './InboxPage';

const at = '2026-01-01T00:00:00.000Z';
const base = { projectKey: 'HIVE', createdAt: at };

afterEach(() => vi.unstubAllGlobals());

describe('InboxPage', () => {
  it('shows a skeleton while loading', () => {
    mockApi({ 'GET /inbox': () => new Promise(() => undefined) as never });
    renderAt(<InboxPage />, '/posteingang');
    expect(screen.getByLabelText('Posteingang lädt')).toBeTruthy();
  });

  it('shows the empty state', async () => {
    mockApi({ 'GET /inbox': () => ({ items: [] }) });
    renderAt(<InboxPage />, '/posteingang');
    expect(await screen.findByText('Nichts zu tun')).toBeTruthy();
  });

  it('shows the error state with retry', async () => {
    mockApi({ 'GET /inbox': () => status(500, 'Kaputt') });
    renderAt(<InboxPage />, '/posteingang');
    expect(await screen.findByText('Kaputt')).toBeTruthy();
  });

  it('shows exactly one error block when inbox and stuck list fail (HIVE-263)', async () => {
    mockApi({ 'GET /inbox': () => status(500, 'Kaputt'), 'GET /inbox/stuck': () => status(500, 'Kaputt') });
    renderAt(<InboxPage />, '/posteingang');
    await screen.findByText('Kaputt');
    expect(screen.getAllByRole('alert')).toHaveLength(1);
  });

  it('answers a question inline and sends the answers', async () => {
    const comment = {
      id: 'c1',
      ticketId: '1',
      authorRole: 'consultant',
      authorName: 'Consultant',
      body: 'Frage',
      question: { title: 'Welche?', returnColumnId: 'b', questions: [{ id: 'a', type: 'text', label: 'Antwort?' }] },
      answers: null,
      createdAt: at,
    };
    const m = mockApi({
      'GET /inbox': () => ({ items: [{ ...base, kind: 'question', ticketKey: 'HIVE-1', title: 'Frage', commentId: 'c1' }] }),
      'GET /tickets/:key': () => ({ ticket: { key: 'HIVE-1' }, comments: [comment], attachments: [], children: [], parentKey: null }),
      'POST /tickets/:key/comments/:id/answers': () => ({}),
    });
    renderAt(<InboxPage />, '/posteingang');
    fireEvent.click(await screen.findByRole('button', { name: 'Beantworten' }));
    fireEvent.change(await screen.findByLabelText('Antwort?'), { target: { value: 'Ja' } });
    fireEvent.click(screen.getByRole('button', { name: 'Antworten' }));
    await waitFor(() =>
      expect(m.some((c) => c.method === 'POST' && c.path === '/tickets/HIVE-1/comments/c1/answers' && JSON.stringify(c.body) === '{"answers":{"a":"Ja"}}')).toBe(true),
    );
  });

  it('groups items into sections with counters and finishes a testing ticket inline', async () => {
    const m = mockApi({
      'GET /inbox': () => ({
        items: [
          { ...base, kind: 'question', ticketKey: 'HIVE-1', title: 'Frage', commentId: 'c1' },
          { ...base, kind: 'permission', ticketKey: 'HIVE-2', title: 'Recht', commentId: 'c2' },
          { ...base, kind: 'approval', ticketKey: 'HIVE-3', title: 'Plan', columnId: 'w', columnName: 'Freigabe' },
          { ...base, kind: 'testing', ticketKey: 'HIVE-4', title: 'Test', columnId: 't', columnName: 'Bereit zum Testen', doneColumnId: 'd' },
        ],
      }),
      'GET /tickets/:key': () => ({ ticket: { key: 'HIVE-4', description: '', blockedBy: [] }, comments: [], attachments: [] }),
      'POST /tickets/:key/move': () => ({}),
    });
    renderAt(<InboxPage />, '/posteingang');
    expect(await screen.findByRole('region', { name: 'Rückfragen' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Freigaben' }).textContent).toContain('2');
    expect(screen.getAllByRole('link', { name: 'Ticket öffnen' })[0]!.getAttribute('href')).toBe('/p/HIVE/t/HIVE-1');
    fireEvent.click(screen.getByRole('button', { name: 'Beantworten' }));
    expect(await screen.findByText('Frage konnte nicht geladen werden')).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: 'Bestanden' }));
    await waitFor(() =>
      expect(m.some((c) => c.method === 'POST' && c.path === '/tickets/HIVE-4/move' && JSON.stringify(c.body) === '{"columnId":"d","position":0}')).toBe(true),
    );
  });
});
