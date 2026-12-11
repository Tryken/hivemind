import { describe, expect, it } from 'vitest';
import { loadConfig } from './config';

const SECRET = 'x'.repeat(32);

describe('loadConfig', () => {
  it('reads a production config with automatic cookie security by default', () => {
    const c = loadConfig({
      NODE_ENV: 'production',
      APP_SECRET: SECRET,
      DATABASE_URL: 'postgres://a:b@db/hm',
      PORT: '8080',
    });
    expect(c).toMatchObject({ env: 'production', port: 8080, cookieSecure: 'auto', version: '0.0.0' });
    const base = { APP_SECRET: SECRET, DATABASE_URL: 'postgres://db/x' };
    expect(loadConfig({ ...base, APP_VERSION: 'v0.1.0-dev.9' }).version).toBe('0.1.0-dev.9');
    expect(loadConfig({ ...base, COOKIE_SECURE: 'true' }).cookieSecure).toBe(true);
    expect(loadConfig({ ...base, COOKIE_SECURE: '1' }).cookieSecure).toBe(true);
    expect(loadConfig({ ...base, COOKIE_SECURE: 'auto' }).cookieSecure).toBe('auto');
  });

  it('lets cookies be insecure explicitly (plain http on a LAN)', () => {
    expect(
      loadConfig({
        NODE_ENV: 'production',
        APP_SECRET: SECRET,
        DATABASE_URL: 'postgres://db/x',
        COOKIE_SECURE: 'false',
      }).cookieSecure,
    ).toBe(false);
  });

  it('rejects a short secret with a readable message', () => {
    expect(() => loadConfig({ APP_SECRET: 'short', DATABASE_URL: 'postgres://db/x' })).toThrow(/APP_SECRET/);
  });

  it('requires a database url outside tests', () => {
    expect(() => loadConfig({ APP_SECRET: SECRET })).toThrow(/DATABASE_URL/);
    expect(loadConfig({ NODE_ENV: 'test', APP_SECRET: SECRET }).databaseUrl).toBeUndefined();
  });
});
