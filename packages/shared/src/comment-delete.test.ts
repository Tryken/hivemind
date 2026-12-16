import { describe, expect, it } from 'vitest';
import { commentDeleteDenial, type Comment } from './board';

const base = { authorRole: 'human', authorName: 'sven', question: null, answers: null, deletedAt: null } as Pick<
  Comment,
  'authorRole' | 'authorName' | 'question' | 'answers' | 'deletedAt'
>;

describe('commentDeleteDenial (HIVE-153)', () => {
  const me = { username: 'sven', role: 'member' };
  it('allows author, admin and connector comments', () => {
    expect(commentDeleteDenial(base, me)).toBeNull();
    expect(commentDeleteDenial({ ...base, authorName: 'anna' }, { ...me, role: 'admin' })).toBeNull();
    expect(commentDeleteDenial({ ...base, authorName: 'Claude (Connector)' }, me)).toBeNull();
  });
  it('refuses foreign, agent, open question and already removed', () => {
    expect(commentDeleteDenial({ ...base, authorName: 'anna' }, me)).toBe('foreign');
    expect(commentDeleteDenial({ ...base, authorRole: 'developer' }, { ...me, role: 'admin' })).toBe('agent');
    expect(commentDeleteDenial({ ...base, question: {} as never }, me)).toBe('open-question');
    expect(commentDeleteDenial({ ...base, question: {} as never, answers: {} }, me)).toBeNull();
    expect(commentDeleteDenial({ ...base, deletedAt: 'x' }, me)).toBe('deleted');
  });
});
