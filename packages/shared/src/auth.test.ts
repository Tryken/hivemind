import { describe, expect, it } from 'vitest';
import { LoginInputSchema, SetupInputSchema, TotpInputSchema } from './auth';

describe('auth schemas', () => {
  it('requires a safe username and a long password on setup', () => {
    expect(SetupInputSchema.safeParse({ username: 'sven', password: 'a-long-passphrase' }).success).toBe(true);
    expect(SetupInputSchema.safeParse({ username: 'sv', password: 'a-long-passphrase' }).success).toBe(false);
    expect(SetupInputSchema.safeParse({ username: 'sven ciesla', password: 'a-long-passphrase' }).success).toBe(false);
    expect(SetupInputSchema.safeParse({ username: 'sven', password: 'short' }).success).toBe(false);
  });

  it('accepts any non-empty login input', () => {
    expect(LoginInputSchema.safeParse({ username: 'x', password: 'y' }).success).toBe(true);
    expect(LoginInputSchema.safeParse({ username: '', password: 'y' }).success).toBe(false);
  });

  it('accepts six-digit codes only', () => {
    expect(TotpInputSchema.safeParse({ code: '123456' }).success).toBe(true);
    expect(TotpInputSchema.safeParse({ code: '12345a' }).success).toBe(false);
  });
});
