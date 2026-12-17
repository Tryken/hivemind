import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient } from '@tanstack/react-query';
import type { AgentRun, Comment, StoredQuestion } from '@ab/shared';
import { mockApi, renderAt, status } from '../test-utils';
import { applyRunEvent, patchProjectRuns, patchTicketRuns, runKeys, runState } from '../api/runs';
import { AgentRuns } from './AgentRuns';
import { QuestionForm } from './QuestionForm';
import { toast, Toaster } from '../ui/toast';
import { BoardPage } from '../pages/BoardPage';
import { board as makeBoard } from '../board/logic.test';

afterEach(() => {
  vi.unstubAllGlobals();
  toast.clear();
});

const run = (over: Partial<AgentRun> = {}): AgentRun => ({
  id: 'r1',
  ticketId: '1',
  projectId: 'p',
  role: 'developer',
  model: 'sonnet',
  status: 'running',
  inputTokens: 1000,
  outputTokens: 200,
  cacheTokens: 50,
  turns: 0,
  error: null,
  startedAt: null,
  finishedAt: null,
  createdAt: new Date().toISOString(),
  ...over,
});

const withProgress = (progress: NonNullable<NonNullable<AgentRun['live']>['progress']>): AgentRun['live'] => ({
  inputTokens: 0,
  outputTokens: 0,
  cacheTokens: 0,
  turns: 1,
  step: null,
  at: progress.at,
  progress,
});

describe('run helpers', () => {
  it('maps status and patches lists', () => {
    expect(runState(undefined)).toBeNull();
    expect(
      ['queued', 'running', 'waiting', 'done', 'failed', 'stopped'].map((s) =>
        runState(run({ status: s as AgentRun['status'] })),
      ),
    ).toEqual(['idle', 'working', 'waiting', 'done', 'error', 'paused']);
    expect(patchProjectRuns([run()], run({ id: 'r2', status: 'done' }))).toEqual([]);
    expect(patchProjectRuns([], run())).toHaveLength(1);
    expect(patchTicketRuns([run()], run({ status: 'done' }))[0]!.status).toBe('done');
    expect(patchTicketRuns([run()], run({ id: 'r2' })).map((r) => r.id)).toEqual(['r2', 'r1']);
  });

  it('applies run and queue events to the right caches', () => {
    const qc = new QueryClient();
    qc.setQueryData(runKeys.project('p', 'CBS'), []);
    qc.setQueryData(runKeys.project('other', 'X'), []);
    qc.setQueryData(runKeys.ticket('1', 'CBS-1'), []);
    applyRunEvent(qc, { name: 'run.upserted', data: run() });
    expect(qc.getQueryData<AgentRun[]>(runKeys.project('p', 'CBS'))).toHaveLength(1);
    expect(qc.getQueryData<AgentRun[]>(runKeys.project('other', 'X'))).toHaveLength(0);
    expect(qc.getQueryData<AgentRun[]>(runKeys.ticket('1', 'CBS-1'))).toHaveLength(1);
    applyRunEvent(qc, { name: 'run.upserted', data: run({ ticketId: null, id: 'o' }) });
    applyRunEvent(qc, { name: 'queue.changed', data: { pausedUntil: null, running: 1, queued: 0 } });
    expect(qc.getQueryData(runKeys.queue)).toEqual({ pausedUntil: null, running: 1, queued: 0 });
    applyRunEvent(qc, { name: 'notifications.read', data: { ids: 'all' } });
  });
});

const question: StoredQuestion = {
  title: 'Wie summieren?',
  returnColumnId: 'b',
  questions: [
    {
      id: 'scope',
      type: 'single',
      label: 'Worauf?',
      recommended: 't',
      options: [
        { value: 't', label: 'Pro Ticket', description: 'Alle Läufe' },
        { value: 'r', label: 'Pro Lauf' },
      ],
    },
    {
      id: 'roles',
      type: 'multi',
      label: 'Rollen?',
      recommended: 'c',
      options: [
        { value: 'c', label: 'Consultant' },
        { value: 'd', label: 'Entwickler' },
      ],
    },
    {
      id: 'model',
      type: 'select',
      label: 'Modell?',
      recommended: 'h',
      options: [
        { value: 'h', label: 'Haiku' },
        { value: 's', label: 'Sonnet' },
      ],
    },
    { id: 'budget', type: 'text', label: 'Budget?' },
    { id: 'strict', type: 'single', label: 'Streng?', allowOther: false, options: [{ value: 'y', label: 'Ja' }] },
  ],
};
const comment = (over: Partial<Comment> = {}) =>
  ({
    id: 'c1',
    ticketId: '1',
    authorRole: 'consultant',
    authorName: 'Consultant',
    body: 'Wie summieren?',
    question,
    answers: null,
    createdAt: '',
    ...over,
  }) as Comment & { question: StoredQuestion };

describe('QuestionForm', () => {
  it('collects answers of every question type', () => {
    const onSubmit = vi.fn();
    render(<QuestionForm comment={comment()} onSubmit={onSubmit} />);
    expect(screen.getAllByText('Empfohlen')).toHaveLength(2);
    fireEvent.click(screen.getByLabelText(/Pro Lauf/));
    fireEvent.click(screen.getByLabelText(/Pro Ticket/));
    fireEvent.click(screen.getByLabelText(/^Consultant/));
    fireEvent.click(screen.getByLabelText('Entwickler'));
    fireEvent.click(screen.getByLabelText(/^Consultant/));
    fireEvent.change(screen.getByLabelText('Modell?'), { target: { value: 's' } });
    fireEvent.change(screen.getByLabelText('Budget?'), { target: { value: '80k' } });
    fireEvent.change(screen.getByLabelText('Worauf?: eigene Antwort'), { target: { value: 'nur Entwickler' } });
    expect(screen.queryByLabelText('Streng?: eigene Antwort')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Antworten' }));
    expect(onSubmit).toHaveBeenCalledWith({
      scope: 't',
      roles: ['d'],
      model: 's',
      budget: '80k',
      scope_other: 'nur Entwickler',
    });
  });

  it('macht Antwortoptionen und Antworten-Knopf am Handy mindestens 44px hoch', () => {
    render(<QuestionForm comment={comment()} onSubmit={vi.fn()} />);
    const option = screen.getByLabelText(/Pro Ticket/).closest('label')!;
    expect(option.className).toContain('max-md:min-h-11 ');
    expect(option.className).not.toContain('min-h-11border');
    fireEvent.click(option.querySelector('input')!);
    expect(option.className).toContain('border-accent');
    expect(screen.getByRole('button', { name: 'Antworten' }).className).toContain('max-md:!h-11');
  });

  it('shows an answered question read-only', () => {
    render(<QuestionForm comment={comment({ answers: { scope: 't' } })} onSubmit={vi.fn()} />);
    expect(screen.getByText(/Beantwortet/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Antworten' })).toBeNull();
    expect((screen.getByLabelText(/Pro Ticket/) as HTMLInputElement).checked).toBe(true);
  });
});

describe('AgentRuns', () => {
  it('lists runs with tokens, starts and stops', async () => {
    let list = [
      run({ status: 'done', error: 'Tests rot' }),
      run({ id: 'r0', role: 'consultant', model: 'haiku', status: 'done' }),
    ];
    const calls = mockApi({
      'GET /tickets/:key/runs': () => list,
      'POST /tickets/:key/runs': (b) => {
        list = [run({ id: 'r9', status: 'queued', role: (b as { role: 'developer' }).role }), ...list];
        return { queued: list.length < 4 };
      },
      'POST /runs/:id/stop': () => status(500, 'kaputt'),
    });
    render(<Toaster />);
    const { client } = renderAt(<AgentRuns ticketId="1" ticketKey="CBS-1" />, '/');
    expect(await screen.findByText('Tests rot')).toBeTruthy();
    expect(screen.getByText('2.500')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Entwickler starten' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'POST')).toBe(true));
    await client.invalidateQueries();
    fireEvent.click(await screen.findByRole('button', { name: 'Agent stoppen' }));
    expect(await screen.findByText('Agent nicht gestoppt')).toBeTruthy();
  });

  it('explains the empty state and reports duplicate or failed starts', async () => {
    let fail = false;
    mockApi({
      'GET /tickets/:key/runs': () => [],
      'POST /tickets/:key/runs': () => (fail ? status(400, 'nein') : { queued: false }),
    });
    render(<Toaster />);
    renderAt(<AgentRuns ticketId="1" ticketKey="CBS-1" />, '/');
    expect(await screen.findByText(/Noch kein Lauf/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Consultant starten' }));
    expect(await screen.findByText('Für dieses Ticket läuft schon ein Agent')).toBeTruthy();
    fail = true;
    fireEvent.click(screen.getByRole('button', { name: 'Consultant starten' }));
    expect(await screen.findByText('Agent nicht gestartet')).toBeTruthy();
  });
});

describe('BoardPage with agents', () => {
  it('shows run status on cards and the limit pause', async () => {
    const b = makeBoard();
    mockApi({
      'GET /projects/CBS/board': () => b,
      'GET /projects/CBS/runs': () => [
        run({ ticketId: '1', status: 'waiting', role: 'consultant' }),
        run({ id: 'r2', ticketId: '2' }),
      ],
      'GET /queue': () => ({ pausedUntil: '2026-12-10T19:40:00Z', running: 0, queued: 2 }),
    });
    renderAt(<BoardPage />, '/p/CBS', '/p/:projectKey');
    expect(await screen.findByText('Wartet auf Entscheidung')).toBeTruthy();
    expect(screen.getByText('Arbeitet')).toBeTruthy();
    expect(screen.getByText(/5h-Limit erreicht · Agenten warten bis/)).toBeTruthy();
  });

  it('shows reported progress on the card, nothing without a report (HIVE-51)', async () => {
    const live = withProgress({ percent: 60, doing: 'Tests laufen', next: 'Doku', at: new Date().toISOString() });
    mockApi({
      'GET /projects/CBS/board': () => makeBoard(),
      'GET /projects/CBS/runs': () => [run({ ticketId: '1', live }), run({ id: 'r2', ticketId: '2' })],
      'GET /queue': () => ({ pausedUntil: null, running: 2, queued: 0 }),
    });
    renderAt(<BoardPage />, '/p/CBS', '/p/:projectKey');
    expect(await screen.findByText('ca. 60 %')).toBeTruthy();
    expect(screen.getByText('Tests laufen')).toBeTruthy();
    expect(screen.getAllByTestId('run-progress')).toHaveLength(1);
  });
});

describe('AgentRuns progress (HIVE-51)', () => {
  it('shows percent, sentence and what is left for a running run', async () => {
    const live = withProgress({
      percent: 25,
      doing: 'Schema bauen',
      next: 'Tests schreiben',
      at: new Date().toISOString(),
    });
    mockApi({ 'GET /tickets/:key/runs': () => [run({ live }), run({ id: 'r3', status: 'done', live })] });
    renderAt(<AgentRuns ticketId="1" ticketKey="CBS-1" />, '/');
    expect(await screen.findByText('ca. 25 %')).toBeTruthy();
    expect(screen.getByText('Schema bauen')).toBeTruthy();
    expect(screen.getByText('Noch offen: Tests schreiben')).toBeTruthy();
    expect(screen.getAllByTestId('run-progress')).toHaveLength(1);
  });

  it('shows no progress block without a report and an error state on failure', async () => {
    mockApi({ 'GET /tickets/:key/runs': () => [run()] });
    const { unmount } = renderAt(<AgentRuns ticketId="1" ticketKey="CBS-1" />, '/');
    await screen.findByText('sonnet');
    expect(screen.queryByTestId('run-progress')).toBeNull();
    unmount();
    mockApi({ 'GET /tickets/:key/runs': () => status(500, 'kaputt') });
    renderAt(<AgentRuns ticketId="1" ticketKey="CBS-1" />, '/');
    expect(await screen.findByRole('alert')).toBeTruthy();
  });
});

describe('TicketPanel with a question', () => {
  it('pins the open question on top and sends the answer', async () => {
    const b = makeBoard();
    let answered = false;
    const calls = mockApi({
      'GET /projects/CBS/board': () => b,
      'GET /projects/CBS/runs': () => [],
      'GET /queue': () => ({ pausedUntil: null, running: 0, queued: 0 }),
      'GET /tickets/:key/runs': () => [],
      'GET /tickets/:key': () => ({
        ticket: b.tickets[0]!,
        comments: [comment(answered ? { answers: { scope: 't' } } : {})],
        attachments: [],
      }),
      'POST /tickets/:key/comments/:id/answers': () => {
        answered = true;
        return comment({ answers: { scope: 't' } });
      },
    });
    render(<Toaster />);
    renderAt(<BoardPage />, '/p/CBS/t/CBS-1', '/p/:projectKey/t/:ticketKey');
    const form = await screen.findByRole('form', { name: 'Rückfrage: Wie summieren?' });
    expect(screen.getByText(/Rückfrage oben im Ticket/)).toBeTruthy();
    fireEvent.click(screen.getByLabelText(/Pro Ticket/));
    fireEvent.submit(form);
    expect(await screen.findByText('Antwort gesendet')).toBeTruthy();
    expect(calls.find((c) => c.path.endsWith('/answers'))!.body).toEqual({ answers: { scope: 't' } });
    expect(await screen.findByText(/Beantwortet/)).toBeTruthy();
  });

  it('reports a failed answer', async () => {
    const b = makeBoard();
    mockApi({
      'GET /projects/CBS/board': () => b,
      'GET /projects/CBS/runs': () => [],
      'GET /queue': () => ({ pausedUntil: null, running: 0, queued: 0 }),
      'GET /tickets/:key/runs': () => [],
      'GET /tickets/:key': () => ({ ticket: b.tickets[0]!, comments: [comment()], attachments: [] }),
      'POST /tickets/:key/comments/:id/answers': () => status(409, 'Schon beantwortet'),
    });
    render(<Toaster />);
    renderAt(<BoardPage />, '/p/CBS/t/CBS-1', '/p/:projectKey/t/:ticketKey');
    fireEvent.submit(await screen.findByRole('form', { name: 'Rückfrage: Wie summieren?' }));
    expect(await screen.findByText('Antwort nicht gesendet')).toBeTruthy();
  });
});

describe('deleting a ticket', () => {
  it('asks first, deletes, closes the panel and reports errors', async () => {
    const b = makeBoard();
    let fail = true;
    const calls = mockApi({
      'GET /projects/CBS/board': () => b,
      'GET /projects/CBS/runs': () => [],
      'GET /queue': () => ({ pausedUntil: null, running: 0, queued: 0 }),
      'GET /tickets/:key/runs': () => [],
      'GET /tickets/:key': () => ({ ticket: b.tickets[0]!, comments: [], attachments: [] }),
      'DELETE /tickets/:key': () => (fail ? status(500, 'kaputt') : undefined),
    });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true);
    render(<Toaster />);
    renderAt(<BoardPage />, '/p/CBS/t/CBS-1', '/p/:projectKey/t/:ticketKey');
    fireEvent.click(await screen.findByRole('button', { name: 'Ticket löschen' }));
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Ticket löschen' }));
    expect(await screen.findByText('Ticket nicht gelöscht')).toBeTruthy();
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Ticket löschen' }));
    expect(await screen.findByText('CBS-1 gelöscht')).toBeTruthy();
    await waitFor(() => expect(screen.queryByText('CBS-1')).toBeNull());
    confirm.mockRestore();
  });
});
