import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { createApp } from './app';
import { loadConfig, type AppConfig } from './config';
import { createTestDb } from './db/test-db';

export const TEST_SECRET = 'test-secret-test-secret-test-secret-123';

export async function createTestApp(overrides: Partial<AppConfig> = {}): Promise<NestFastifyApplication> {
  const config = { ...loadConfig({ NODE_ENV: 'test', APP_SECRET: TEST_SECRET }), ...overrides };
  const app = await createApp(config, await createTestDb());
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  return app;
}

/** Extracts the session cookie from an inject() response as a request cookie map. */
export function sessionCookie(res: { cookies: { name: string; value: string }[] }): Record<string, string> {
  const c = res.cookies.find((x) => x.name === 'hm_session');
  if (!c) throw new Error('no session cookie');
  return { hm_session: c.value };
}
