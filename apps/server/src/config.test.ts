import { describe, expect, it, vi } from 'vitest';
import { loadConfig } from './config';

const SECRET = 'x'.repeat(32);

describe('loadConfig neo4j', () => {
  const env = { NODE_ENV: 'test' as const, APP_SECRET: SECRET, NEO4J_PASSWORD: 'pw' };
  it('marks the graph as not ready for bolt:// and says why, but does not throw', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(loadConfig({ ...env, NEO4J_URL: 'bolt://neo4j:7687' }).neo4j).toBeUndefined();
    expect(err).toHaveBeenCalledWith(expect.stringContaining('Hivemind spricht Neo4j über HTTP an, z. B. http://neo4j:7474'));
    err.mockRestore();
  });
  it('keeps an http address', () => {
    expect(loadConfig({ ...env, NEO4J_URL: 'http://neo4j:7474' }).neo4j?.url).toBe('http://neo4j:7474');
    expect(loadConfig({ NODE_ENV: 'test', APP_SECRET: SECRET }).neo4j).toBeUndefined();
  });
});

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
