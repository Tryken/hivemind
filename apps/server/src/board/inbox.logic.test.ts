import { describe, expect, it } from 'vitest';
import { buildInbox, type OpenQuestionRow, type ReviewRow } from './inbox.logic';

const ref = (key: string, at: string) => ({
  projectId: key.split('-')[0]!,
  projectKey: key.split('-')[0]!,
  ticketKey: key,
  ticketTitle: 't',
  createdAt: new Date(at),
});
const rv = (key: string, at: string): ReviewRow => ({ ...ref(key, at), columnId: 'col', columnName: 'Bereit zum Testen' });
const q = (key: string, at: string, extra: Partial<OpenQuestionRow> = {}): OpenQuestionRow => ({
  ...ref(key, at),
  commentId: `c-${key}`,
  question: {},
  answers: null,
  ...extra,
});

describe('buildInbox', () => {
  it('splits questions and permissions, skips answered and plain comments', () => {
    const items = buildInbox(
      [
        q('A-1', '2026-01-01'),
        q('A-2', '2026-01-02', { question: { permission: { command: 'pnpm' } } }),
        q('A-3', '2026-01-03', { answers: { decision: 'once' } }),
        q('A-4', '2026-01-04', { question: null }),
      ],
      [],
      [],
    );
    expect(items.map((i) => [i.ticketKey, i.kind])).toEqual([
      ['A-2', 'permission'],
      ['A-1', 'question'],
    ]);
  });

  it('adds review tickets across projects with the done column of their own project', () => {
    const reviews: ReviewRow[] = [rv('A-5', '2026-02-01'), rv('B-1', '2026-03-01'), rv('C-1', '2026-01-15')];
    const items = buildInbox([q('A-1', '2026-02-15')], reviews, [
      { id: 'a-done', projectId: 'A', name: 'Fertig' },
      { id: 'b-done', projectId: 'B', name: 'fertig' },
      { id: 'b-x', projectId: 'B', name: 'Bereit' },
    ]);
    expect(items.map((i) => i.ticketKey)).toEqual(['B-1', 'A-1', 'A-5', 'C-1']);
    expect(items.filter((i) => i.kind === 'testing').map((i) => (i.kind === 'testing' ? i.doneColumnId : null))).toEqual(['b-done', 'a-done', null]);
  });
});
