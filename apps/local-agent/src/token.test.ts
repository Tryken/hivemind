import { describe, expect, it } from 'vitest';
import { isMachineToken } from '@ab/shared';
import { ensureToken, generateMachineToken, maskToken } from './token';

describe('machine token', () => {
  it('generates the format the server accepts', () => {
    const t = generateMachineToken();
    expect(isMachineToken(t)).toBe(true);
    expect(generateMachineToken()).not.toBe(t);
    expect(generateMachineToken(() => Buffer.alloc(32, 0))).toBe('hm_mt_' + 'A'.repeat(43));
  });

  it('keeps a valid stored token, replaces anything else', () => {
    const t = generateMachineToken();
    expect(ensureToken(t)).toBe(t);
    expect(ensureToken(null, () => 'new')).toBe('new');
    expect(ensureToken('old-format', () => 'new')).toBe('new');
  });

  it('masks for display', () => {
    expect(maskToken('hm_mt_abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG')).toBe('hm_mt_abcd…DEFG');
  });
});
