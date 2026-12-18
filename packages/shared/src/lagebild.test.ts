import { describe, expect, it } from 'vitest';
import { ColumnPageQuerySchema, LagebildSchema, TicketImageQuerySchema } from './lagebild';

describe('Lagebild-Verträge', () => {
  it('akzeptiert gültiges Lagebild', () => {
    const r = LagebildSchema.parse({
      frame: { projectId: 'p', generatedAt: 'x' },
      deviations: [{ ticketKey: 'HIVE-1', column: 'Doing', line: 'a' }],
      safetyNet: [],
      counts: { done: 3, backlog: 4 },
    });
    expect(r.frame.staleAfterHours).toBe(24);
  });
  it('lehnt zu lange Zeile und negative Zähler ab', () => {
    const base = { frame: { projectId: 'p', generatedAt: 'x' }, safetyNet: [] };
    expect(
      LagebildSchema.safeParse({
        ...base,
        deviations: [{ ticketKey: 'H', column: 'c', line: 'a'.repeat(161) }],
        counts: { done: 0, backlog: 0 },
      }).success,
    ).toBe(false);
    expect(LagebildSchema.safeParse({ ...base, deviations: [], counts: { done: -1, backlog: 0 } }).success).toBe(false);
  });
  it('Spaltenabruf: Standard 20, über 50 abgelehnt', () => {
    expect(ColumnPageQuerySchema.parse({ columnId: 'c' })).toMatchObject({ page: 1, pageSize: 20 });
    expect(ColumnPageQuerySchema.safeParse({ columnId: 'c', pageSize: 51 }).success).toBe(false);
    expect(ColumnPageQuerySchema.safeParse({ columnId: 'c', pageSize: 50 }).success).toBe(true);
    expect(ColumnPageQuerySchema.safeParse({ columnId: 'c', page: 0 }).success).toBe(false);
  });
  it('Bild-Abruf: Standardkante und Grenzen', () => {
    expect(TicketImageQuerySchema.parse({ ticketKey: 'H-1', attachmentId: 'a' }).maxEdge).toBe(1024);
    expect(TicketImageQuerySchema.safeParse({ ticketKey: 'H-1', attachmentId: 'a', maxEdge: 2000 }).success).toBe(false);
    expect(TicketImageQuerySchema.safeParse({ ticketKey: 'H-1' }).success).toBe(false);
  });
});
