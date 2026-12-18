import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient } from '@tanstack/react-query';
import { parseAttachmentRef, type ChatMessage, type ChatState } from '@ab/shared';
import { mockApi, renderAt, status } from '../test-utils';
import { ChatImage, ChatPage } from './ChatPage';
import { applyChatEvent, appendMessage, chatKey, splitAttachmentRefs, splitRefs } from '../api/chat';
import { board as makeBoard } from '../board/logic.test';
import { toast, Toaster } from '../ui/toast';

afterEach(() => {
  vi.unstubAllGlobals();
  toast.clear();
});

const msg = (over: Partial<ChatMessage> = {}): ChatMessage => ({
  id: 'm1',
  projectId: 'p',
  role: 'orchestrator',
  body: 'Angelegt: CBS-5 und CBS-6, dazu CBS-5 nochmal.',
  createdAt: '',
  ...over,
});

describe('chat helpers', () => {
  it('splits ticket keys out of text', () => {
    expect(splitRefs('Siehe HM-12 und HM-3.')).toEqual(['Siehe ', { key: 'HM-12' }, ' und ', { key: 'HM-3' }, '.']);
    expect(splitRefs('HM-1')).toEqual([{ key: 'HM-1' }]);
    expect(splitRefs('nichts')).toEqual(['nichts']);
  });

  it('appends without duplicates and tracks the orchestrator run', () => {
    const s: ChatState = { messages: [msg()], busy: false };
    expect(appendMessage(s, msg())).toBe(s);
    const qc = new QueryClient();
    qc.setQueryData(chatKey('p', 'CBS'), s);
    applyChatEvent(qc, { name: 'chat.message', data: msg({ id: 'm2' }) });
    expect(qc.getQueryData<ChatState>(chatKey('p', 'CBS'))!.messages).toHaveLength(2);
    const run = {
      id: 'r',
      ticketId: null,
      projectId: 'p',
      role: 'orchestrator' as const,
      model: 'opus',
      inputTokens: 0,
      outputTokens: 0,
      cacheTokens: 0,
      turns: 0,
      error: null,
      startedAt: null,
      finishedAt: null,
      createdAt: '',
    };
    applyChatEvent(qc, { name: 'run.upserted', data: { ...run, status: 'running' } });
    expect(qc.getQueryData<ChatState>(chatKey('p', 'CBS'))!.busy).toBe(true);
    applyChatEvent(qc, { name: 'run.upserted', data: { ...run, status: 'done' } });
    expect(qc.getQueryData<ChatState>(chatKey('p', 'CBS'))!.busy).toBe(false);
    applyChatEvent(qc, { name: 'run.upserted', data: { ...run, role: 'developer', status: 'running' } });
    expect(qc.getQueryData<ChatState>(chatKey('p', 'CBS'))!.busy).toBe(false);
    applyChatEvent(new QueryClient(), { name: 'chat.message', data: msg() });
    applyChatEvent(new QueryClient(), { name: 'run.upserted', data: { ...run, status: 'queued' } });
  });
});

const ID = '123e4567-e89b-42d3-a456-426614174000';

describe('attachment refs', () => {
  it('parses valid refs and ignores invalid ones', () => {
    expect(parseAttachmentRef(`attachment:cbs-1/${ID}`)).toEqual({ ticketKey: 'CBS-1', id: ID });
    expect(parseAttachmentRef('attachment:CBS-1/nope')).toBeNull();
    expect(parseAttachmentRef('attachment:CBS/' + ID)).toBeNull();
    expect(parseAttachmentRef('foo')).toBeNull();
    expect(splitAttachmentRefs(`Sieh **da** attachment:CBS-1/${ID} ok`)).toEqual([
      'Sieh **da** ',
      { ticketKey: 'CBS-1', id: ID },
      ' ok',
    ]);
    expect(splitAttachmentRefs('attachment:CBS-1/xyz')).toEqual(['attachment:CBS-1/xyz']);
  });

  it('renders skeleton, image and error state', () => {
    render(<ChatImage r={{ ticketKey: 'CBS-1', id: ID }} />);
    expect(screen.getByLabelText('Bild lädt')).toBeTruthy();
    const img = screen.getByAltText('Bild CBS-1') as HTMLImageElement;
    expect(img.getAttribute('src')).toBe(`/api/attachments/${ID}`);
    fireEvent.load(img);
    expect(screen.queryByLabelText('Bild lädt')).toBeNull();
    fireEvent.error(img);
    expect(screen.getByText('Bild nicht gefunden')).toBeTruthy();
  });
});

describe('ChatPage', () => {
  it('shows the empty state with examples and sends with Enter', async () => {
    let state: ChatState = { messages: [], busy: false };
    const calls = mockApi({
      'GET /projects/CBS/board': () => makeBoard(),
      'GET /projects/CBS/chat': () => state,
      'POST /projects/CBS/chat': (b) => {
        const m = msg({ id: 'u1', role: 'user', body: (b as { body: string }).body });
        state = { messages: [m], busy: true };
        return m;
      },
    });
    renderAt(<ChatPage />, '/p/CBS/chat', '/p/:projectKey/chat');
    expect(await screen.findByText('Sag dem Orchestrator, was du vorhast')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Mach aus dieser Liste Tickets/ }));
    const box = screen.getByLabelText('Nachricht an den Orchestrator') as HTMLTextAreaElement;
    expect(box.value).toMatch(/Import per Markdown/);
    fireEvent.keyDown(box, { key: 'Enter', shiftKey: true });
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'POST')!.body).toEqual({ body: box.value || expect.any(String) }),
    );
    expect(await screen.findByLabelText('Orchestrator schreibt')).toBeTruthy();
    expect(box.value).toBe('');
    fireEvent.keyDown(box, { key: 'Enter' }); // empty: nothing
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1);
  });

  it('renders messages with ticket chips and reports send errors', async () => {
    mockApi({
      'GET /projects/CBS/board': () => makeBoard(),
      'GET /projects/CBS/chat': () => ({
        messages: [msg({ id: 'u', role: 'user', body: 'Mach was' }), msg()],
        busy: false,
      }),
      'POST /projects/CBS/chat': () => status(400, 'zu lang'),
    });
    render(<Toaster />);
    renderAt(<ChatPage />, '/p/CBS/chat', '/p/:projectKey/chat');
    expect(await screen.findByText('Mach was')).toBeTruthy();
    expect(screen.getAllByRole('link', { name: /CBS-5|CBS-6/ }).map((a) => a.getAttribute('href'))).toEqual([
      '/p/CBS/t/CBS-5',
      '/p/CBS/t/CBS-6',
    ]);
    fireEvent.change(screen.getByLabelText('Nachricht an den Orchestrator'), { target: { value: 'hallo' } });
    fireEvent.click(screen.getByRole('button', { name: 'Senden' }));
    expect(await screen.findByText('Nachricht nicht gesendet')).toBeTruthy();
  });

  it('shows skeleton, then errors with retry', async () => {
    mockApi({ 'GET /projects/CBS/board': () => makeBoard(), 'GET /projects/CBS/chat': () => status(500, 'kaputt') });
    renderAt(<ChatPage />, '/p/CBS/chat', '/p/:projectKey/chat');
    expect(screen.getByLabelText('Chat lädt')).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: 'Erneut versuchen' }));
    mockApi({ 'GET /projects/CBS/board': () => status(500, 'weg') });
    renderAt(<ChatPage />, '/p/CBS/chat', '/p/:projectKey/chat');
    expect((await screen.findAllByRole('alert')).length).toBeGreaterThan(0);
  });
});
