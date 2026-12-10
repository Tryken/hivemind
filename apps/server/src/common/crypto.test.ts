import { describe, expect, it } from 'vitest';
import { decrypt, encrypt, randomToken, safeEqual, sha256 } from './crypto';

const S = 'a-very-long-application-secret-value';

describe('crypto', () => {
  it('round-trips with a fresh iv every time', () => {
    const a = encrypt('JBSWY3DPEHPK3PXP', S);
    expect(a).not.toBe(encrypt('JBSWY3DPEHPK3PXP', S));
    expect(decrypt(a, S)).toBe('JBSWY3DPEHPK3PXP');
  });

  it('rejects tampered data and wrong keys', () => {
    const [iv, tag, data] = encrypt('secret', S).split('.');
    const flipped = Buffer.from(data!, 'base64url');
    flipped[0] = flipped[0]! ^ 1;
    expect(() => decrypt([iv, tag, flipped.toString('base64url')].join('.'), S)).toThrow();
    expect(() => decrypt(encrypt('secret', S), 'another-secret-value-entirely-x')).toThrow();
    expect(() => decrypt('garbage', S)).toThrow('invalid ciphertext');
  });

  it('makes random tokens, hashes and compares in constant time', () => {
    expect(randomToken()).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(randomToken()).not.toBe(randomToken());
    expect(sha256('a')).toHaveLength(64);
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
    expect(safeEqual('abc', 'abcd')).toBe(false);
  });
});
