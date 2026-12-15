import { describe, expect, it } from 'vitest';
import { InboxItemSchema } from './inbox';

const base = { ticketKey: 'HIVE-1', projectKey: 'HIVE', title: 'T', createdAt: '2026-01-01T10:00:00.000Z' };

describe('InboxItemSchema', () => {
  it('accepts question, approval and testing', () => {
    expect(InboxItemSchema.safeParse({ ...base, kind: 'question', commentId: 'c1' }).success).toBe(true);
    expect(InboxItemSchema.safeParse({ ...base, kind: 'approval', columnId: 'x', columnName: 'Review' }).success).toBe(true);
    expect(InboxItemSchema.safeParse({ ...base, kind: 'testing', columnId: 'x', columnName: 'Testen' }).success).toBe(true);
  });

  it('rejects unknown kind, missing reference and bad date', () => {
    expect(InboxItemSchema.safeParse({ ...base, kind: 'other' }).success).toBe(false);
    expect(InboxItemSchema.safeParse({ ...base, kind: 'question' }).success).toBe(false);
    expect(InboxItemSchema.safeParse({ ...base, kind: 'approval', columnId: 'x' }).success).toBe(false);
    expect(InboxItemSchema.safeParse({ ...base, kind: 'question', commentId: 'c', createdAt: 'gestern' }).success).toBe(false);
  });
});
