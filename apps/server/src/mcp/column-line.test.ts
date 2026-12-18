import { describe, expect, it } from 'vitest';
import { columnLine } from './mcp-tools.service';

describe('columnLine (HIVE-240)', () => {
  it('formats key, points and title', () => {
    expect(columnLine({ key: 'A-1', title: 'Hallo', storyPoints: 3 })).toBe('A-1 (3 SP): Hallo');
    expect(columnLine({ key: 'A-1', title: 'Hallo', storyPoints: null })).toBe('A-1: Hallo');
  });
  it('stays within 160 characters', () => {
    const line = columnLine({ key: 'HIVE-240', title: 'x'.repeat(500), storyPoints: 13 });
    expect(line.length).toBe(160);
    expect(line.endsWith('…')).toBe(true);
  });
});
