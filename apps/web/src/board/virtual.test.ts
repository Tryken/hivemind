import { describe, expect, it } from 'vitest';
import { shouldVirtualize, VIRTUALIZE_THRESHOLD } from './virtual';

describe('shouldVirtualize', () => {
  it('switches on above the threshold only', () => {
    expect(VIRTUALIZE_THRESHOLD).toBe(50);
    expect(shouldVirtualize(50)).toBe(false);
    expect(shouldVirtualize(51)).toBe(true);
  });
});
