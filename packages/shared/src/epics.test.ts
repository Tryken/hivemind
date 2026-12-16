import { describe, expect, it } from 'vitest';
import {
  AssignTicketEpicInputSchema,
  CreateEpicInputSchema,
  EPIC_OPS,
  EpicWithProgressSchema,
  RenameEpicInputSchema,
  epicProgress,
} from './epics';
import { TicketSchema } from './board';

describe('epics', () => {
  it('validates and trims names', () => {
    expect(CreateEpicInputSchema.parse({ name: '  Login ' }).name).toBe('Login');
    expect(CreateEpicInputSchema.safeParse({ name: ' ' }).success).toBe(false);
    expect(RenameEpicInputSchema.safeParse({ epic: 'e1', name: 'x'.repeat(81) }).success).toBe(false);
    expect(AssignTicketEpicInputSchema.safeParse({ ticket: 'A-1', epic: 'e1' }).success).toBe(true);
    expect(Object.keys(EPIC_OPS)).toContain('list_epics');
  });

  it('computes progress', () => {
    const p = epicProgress([
      { storyPoints: 3, done: true },
      { storyPoints: 5, done: false },
      { storyPoints: null, done: true },
    ]);
    expect(p).toEqual({ doneTickets: 2, totalTickets: 3, donePoints: 3, totalPoints: 8 });
    expect(EpicWithProgressSchema.safeParse({ id: 'e', projectId: 'p', name: 'E', createdAt: 'x', progress: p }).success).toBe(true);
  });

  it('keeps tickets without epicId loadable', () => {
    const base = {
      id: 't', projectId: 'p', key: 'A-1', number: 1, columnId: 'c', position: 0, title: 't', description: '',
      priority: 2, storyPoints: null, assignedRole: null, commentCount: 0, createdAt: 'x', updatedAt: 'x',
    };
    expect(TicketSchema.safeParse(base).success).toBe(true);
    expect(TicketSchema.safeParse({ ...base, epicId: 'e1' }).success).toBe(true);
    expect(TicketSchema.safeParse({ ...base, epicId: null }).success).toBe(true);
  });
});
