import { describe, expect, it } from 'vitest';
import {
  CreateProjectInputSchema,
  CreateTicketInputSchema,
  parseTicketKey,
  ticketKey,
  UpdateColumnInputSchema,
  UpdateTicketInputSchema,
} from './board';

describe('board schemas', () => {
  it('normalises project keys', () => {
    expect(CreateProjectInputSchema.parse({ name: 'Cozy', key: ' cozy ' }).key).toBe('COZY');
    expect(CreateProjectInputSchema.safeParse({ name: 'Cozy', key: '1AB' }).success).toBe(false);
  });

  it('fills ticket defaults', () => {
    expect(CreateTicketInputSchema.parse({ title: 'Speichern' })).toEqual({
      title: 'Speichern',
      description: '',
      priority: 2,
      storyPoints: null,
    });
  });

  it('rejects empty updates', () => {
    expect(UpdateTicketInputSchema.safeParse({}).success).toBe(false);
    expect(UpdateColumnInputSchema.safeParse({}).success).toBe(false);
    expect(UpdateTicketInputSchema.safeParse({ storyPoints: 4 }).success).toBe(false);
  });

  it('formats and parses ticket keys', () => {
    expect(ticketKey('COZY', 12)).toBe('COZY-12');
    expect(parseTicketKey('COZY-12')).toEqual({ projectKey: 'COZY', number: 12 });
    expect(parseTicketKey('cozy-12')).toBeNull();
  });
});
