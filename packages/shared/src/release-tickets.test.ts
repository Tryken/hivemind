import { describe, expect, it } from 'vitest';
import { groupReleaseTickets, ticketKeysIn } from './releases';

const row = (key: string, type: 'story' | 'bug', incomplete = false) => ({ key, title: key, storyPoints: 1, type, incomplete });

describe('groupReleaseTickets', () => {
  it('groups by type, sorts by number and drops duplicates', () => {
    const g = groupReleaseTickets([row('HIVE-10', 'story'), row('HIVE-2', 'bug'), row('HIVE-3', 'story'), row('HIVE-3', 'story')]);
    expect(g.features.map((e) => e.key)).toEqual(['HIVE-3', 'HIVE-10']);
    expect(g.fixes.map((e) => e.key)).toEqual(['HIVE-2']);
    expect(g.count).toBe(3);
    expect(g.incomplete).toBe(false);
  });

  it('flags incomplete and handles empty input', () => {
    expect(groupReleaseTickets([row('HIVE-1', 'story', true)]).incomplete).toBe(true);
    expect(groupReleaseTickets([])).toEqual({ features: [], fixes: [], count: 0, incomplete: false });
  });
});

describe('ticketKeysIn', () => {
  it('finds unique keys of the project in order', () => {
    expect(ticketKeysIn('HIVE-12: x\nMerge HIVE-3-foo, HIVE-12 OTHER-5 HIVE-007', 'HIVE')).toEqual(['HIVE-12', 'HIVE-3', 'HIVE-7']);
    expect(ticketKeysIn('nothing', 'HIVE')).toEqual([]);
  });
});
