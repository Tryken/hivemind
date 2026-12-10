import { describe, expect, it } from 'vitest';
import { dummyHash, hashPassword, verifyPassword } from './password';
import { currentTotp, generateTotpSecret, totpQr, totpUri, verifyTotp } from './totp';
import { LOCK_MS, LoginThrottle, MAX_ATTEMPTS } from './throttle';

describe('password', () => {
  it('hashes with argon2id and verifies', async () => {
    const h = await hashPassword('correct horse battery');
    expect(h.startsWith('$argon2id$')).toBe(true);
    expect(await verifyPassword(h, 'correct horse battery')).toBe(true);
    expect(await verifyPassword(h, 'wrong')).toBe(false);
  });

  it('treats a malformed hash as a mismatch and caches the dummy hash', async () => {
    expect(await verifyPassword('not-a-hash', 'x')).toBe(false);
    expect(await dummyHash()).toBe(await dummyHash());
  });
});

describe('totp', () => {
  const secret = generateTotpSecret();
  const t = Date.UTC(2026, 11, 10, 12, 0, 0);

  it('accepts the current code and one step of drift', () => {
    expect(verifyTotp(secret, currentTotp(secret, t), t)).toBe(true);
    expect(verifyTotp(secret, currentTotp(secret, t - 30_000), t)).toBe(true);
    expect(verifyTotp(secret, currentTotp(secret, t - 120_000), t)).toBe(false);
    expect(verifyTotp(secret, '000000', t) && currentTotp(secret, t) !== '000000').toBe(false);
  });

  it('builds an authenticator uri and qr code', async () => {
    const uri = totpUri('sven', secret);
    expect(uri).toContain('otpauth://totp/Hivemind:sven');
    expect(uri).toContain('issuer=Hivemind');
    expect(await totpQr(uri)).toMatch(/^data:image\/png;base64,/);
  });
});

describe('LoginThrottle', () => {
  it(`locks after ${MAX_ATTEMPTS} failures and unlocks after the lock time`, () => {
    const t = new LoginThrottle();
    const now = 1_000_000;
    for (let i = 0; i < MAX_ATTEMPTS - 1; i++) t.fail('k', now);
    expect(t.isLocked('k', now)).toBe(false);
    t.fail('k', now);
    expect(t.isLocked('k', now + LOCK_MS - 1)).toBe(true);
    expect(t.isLocked('k', now + LOCK_MS)).toBe(false);
    expect(t.isLocked('k', now + LOCK_MS)).toBe(false);
  });

  it('resets on success and ignores unknown keys', () => {
    const t = new LoginThrottle();
    t.fail('k');
    t.reset('k');
    expect(t.isLocked('k')).toBe(false);
    expect(t.isLocked('nobody')).toBe(false);
  });
});
