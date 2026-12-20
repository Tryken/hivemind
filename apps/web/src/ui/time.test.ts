import { describe, expect, it } from 'vitest';
import { agoLong } from './time';

describe('agoLong (HIVE-264)', () => {
  const now = Date.UTC(2026, 11, 19, 12, 0, 0);
  const before = (min: number) => new Date(now - min * 60_000).toISOString();
  it('schreibt die Einheit aus', () => {
    expect(agoLong(before(0), now)).toBe('gerade eben');
    expect(agoLong(before(1), now)).toBe('vor 1 Minute');
    expect(agoLong(before(5), now)).toBe('vor 5 Minuten');
    expect(agoLong(before(60), now)).toBe('vor 1 Stunde');
    expect(agoLong(before(180), now)).toBe('vor 3 Stunden');
    expect(agoLong(before(1440), now)).toBe('vor 1 Tag');
    expect(agoLong(before(352 * 1440), now)).toBe('vor 352 Tagen');
  });
});
