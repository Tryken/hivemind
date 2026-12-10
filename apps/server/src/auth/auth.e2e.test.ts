import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { createTestApp, sessionCookie } from '../test-utils';
import { currentTotp } from './totp';
import { SessionsService } from './sessions.service';
import { AuthService } from './auth.service';
import { MAX_ATTEMPTS } from './throttle';

const owner = { username: 'sven', password: 'a-long-test-passphrase' };

describe('auth flow', () => {
  let app: NestFastifyApplication;
  const req = (method: 'GET' | 'POST', url: string, opts: { body?: unknown; cookies?: Record<string, string> } = {}) =>
    app.inject({ method, url: `/api${url}`, payload: opts.body as object, cookies: opts.cookies });

  beforeEach(async () => {
    app = await createTestApp();
  });
  afterEach(() => app.close());

  async function setupOwner() {
    const res = await req('POST', '/auth/setup', { body: owner });
    expect(res.statusCode).toBe(201);
    return sessionCookie(res);
  }

  async function enable2fa(cookies: Record<string, string>) {
    const setup = await req('POST', '/auth/totp/setup', { cookies });
    expect(setup.statusCode).toBe(200);
    const { otpauthUri, qrDataUrl } = setup.json();
    expect(qrDataUrl).toMatch(/^data:image\/png/);
    const secret = new URL(otpauthUri).searchParams.get('secret')!;
    const enable = await req('POST', '/auth/totp/enable', { cookies, body: { code: currentTotp(secret) } });
    expect(enable.statusCode).toBe(204);
    return { secret, cookies: sessionCookie(enable) };
  }

  it('creates the owner once, then refuses another setup', async () => {
    expect((await req('GET', '/auth/status')).json()).toEqual({ setupRequired: true });
    const cookies = await setupOwner();
    expect((await req('GET', '/auth/me', { cookies })).json()).toEqual({
      username: 'sven',
      totpEnabled: false,
      role: 'admin',
    });
    expect((await req('GET', '/auth/status')).json()).toEqual({ setupRequired: false });
    expect((await req('POST', '/auth/setup', { body: { ...owner, username: 'other' } })).statusCode).toBe(409);
  });

  it('sets a hardened session cookie', async () => {
    const res = await req('POST', '/auth/setup', { body: owner });
    const c = res.cookies.find((x) => x.name === 'hm_session')!;
    expect(c).toMatchObject({ httpOnly: true, sameSite: 'Strict', path: '/' });
  });

  it('rejects requests without a valid session', async () => {
    expect((await req('GET', '/auth/me')).statusCode).toBe(401);
    expect((await req('GET', '/auth/me', { cookies: { hm_session: 'forged' } })).statusCode).toBe(401);
  });

  it('validates input with the shared schemas', async () => {
    const res = await req('POST', '/auth/setup', { body: { username: 'x', password: 'short' } });
    expect(res.statusCode).toBe(400);
    expect(res.json().message.join(' ')).toContain('username');
  });

  it('logs in without 2FA and logs out', async () => {
    await setupOwner();
    expect((await req('POST', '/auth/login', { body: { ...owner, password: 'wrong-password' } })).statusCode).toBe(401);
    expect((await req('POST', '/auth/login', { body: { username: 'ghost', password: 'whatever' } })).statusCode).toBe(
      401,
    );
    const login = await req('POST', '/auth/login', { body: owner });
    expect(login.json()).toEqual({ mfaRequired: false });
    const cookies = sessionCookie(login);
    expect((await req('GET', '/auth/me', { cookies })).statusCode).toBe(200);
    expect((await req('POST', '/auth/logout', { cookies })).statusCode).toBe(204);
    expect((await req('GET', '/auth/me', { cookies })).statusCode).toBe(401);
  });

  it(`locks the account after ${MAX_ATTEMPTS} wrong passwords`, async () => {
    await setupOwner();
    for (let i = 0; i < MAX_ATTEMPTS; i++) await req('POST', '/auth/login', { body: { ...owner, password: 'nope' } });
    const res = await req('POST', '/auth/login', { body: owner });
    expect(res.statusCode).toBe(429);
  });

  it('requires the second factor once enabled', async () => {
    const first = await setupOwner();
    const { secret, cookies: fresh } = await enable2fa(first);
    expect((await req('GET', '/auth/me', { cookies: first })).statusCode).toBe(401); // old sessions revoked
    expect((await req('GET', '/auth/me', { cookies: fresh })).json()).toEqual({ username: 'sven', totpEnabled: true, role: 'admin' });

    const login = await req('POST', '/auth/login', { body: owner });
    expect(login.json()).toEqual({ mfaRequired: true });
    const pending = sessionCookie(login);
    const blocked = await req('GET', '/auth/me', { cookies: pending });
    expect(blocked.statusCode).toBe(401);
    expect(blocked.json().message).toBe('Zwei-Faktor-Code erforderlich');
    expect((await req('POST', '/auth/totp/verify', { cookies: pending, body: { code: '000000' } })).statusCode).toBe(
      401,
    );
    expect(
      (await req('POST', '/auth/totp/verify', { cookies: pending, body: { code: currentTotp(secret) } })).statusCode,
    ).toBe(204);
    expect((await req('GET', '/auth/me', { cookies: pending })).statusCode).toBe(200);
  });

  it(`locks the code check after ${MAX_ATTEMPTS} wrong codes`, async () => {
    const { secret } = await enable2fa(await setupOwner());
    const pending = sessionCookie(await req('POST', '/auth/login', { body: owner }));
    for (let i = 0; i < MAX_ATTEMPTS; i++)
      await req('POST', '/auth/totp/verify', { cookies: pending, body: { code: '000000' } });
    const res = await req('POST', '/auth/totp/verify', { cookies: pending, body: { code: currentTotp(secret) } });
    expect(res.statusCode).toBe(429);
  });

  it('refuses to enable 2FA without a started setup or with a wrong code', async () => {
    const cookies = await setupOwner();
    expect((await req('POST', '/auth/totp/enable', { cookies, body: { code: '123456' } })).statusCode).toBe(409);
    await req('POST', '/auth/totp/setup', { cookies });
    expect((await req('POST', '/auth/totp/enable', { cookies, body: { code: '000000' } })).statusCode).toBe(401);
  });

  it('a code check needs a configured secret', async () => {
    const cookies = await setupOwner();
    expect((await req('POST', '/auth/totp/verify', { cookies, body: { code: '123456' } })).statusCode).toBe(401);
  });

  it('expires sessions and handles deleted users', async () => {
    const cookies = await setupOwner();
    const sessions = app.get(SessionsService);
    const future = Date.now() + 31 * 24 * 60 * 60 * 1000;
    expect(await sessions.find(cookies.hm_session, future)).toBeNull();
    expect(await sessions.find(undefined)).toBeNull();
    const s = await sessions.find(cookies.hm_session);
    await sessions.revokeAllForUser(s!.userId);
    expect((await req('GET', '/auth/me', { cookies })).statusCode).toBe(401);
  });

  it('treats an unknown user id as unauthorised', async () => {
    await expect(app.get(AuthService).me('00000000-0000-0000-0000-000000000000')).rejects.toMatchObject({
      status: 401,
    });
  });
});

describe('session cookie Secure flag', () => {
  const setup = async (overrides: Parameters<typeof createTestApp>[0], headers: Record<string, string> = {}) => {
    const app = await createTestApp(overrides);
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      headers,
      payload: { username: 'sven', password: 'a-long-test-passphrase' },
    });
    await app.close();
    return res.cookies.find((c) => c.name === 'hm_session')!.secure ?? false;
  };

  it('auto: Secure only when the request came in over https (proxy header)', async () => {
    expect(await setup({ cookieSecure: 'auto' })).toBe(false);
    expect(await setup({ cookieSecure: 'auto' }, { 'x-forwarded-proto': 'https' })).toBe(true);
  });

  it('true/false force the flag', async () => {
    expect(await setup({ cookieSecure: true })).toBe(true);
    expect(await setup({ cookieSecure: false }, { 'x-forwarded-proto': 'https' })).toBe(false);
  });
});
