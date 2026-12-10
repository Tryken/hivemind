import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { createApp } from './app';
import { loadConfig, type AppConfig } from './config';
import { createTestDb } from './db/test-db';

export const TEST_SECRET = 'test-secret-test-secret-test-secret-123';

export async function createTestApp(overrides: Partial<AppConfig> = {}): Promise<NestFastifyApplication> {
  const config = {
    ...loadConfig({ NODE_ENV: 'test', APP_SECRET: TEST_SECRET, DATA_DIR: mkdtempSync(join(tmpdir(), 'hm-data-')) }),
    ...overrides,
  };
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

/** Minimal multipart/form-data body with one file field. */
export function multipart(fileName: string, mimeType: string, data: Buffer) {
  const boundary = '----hm' + Math.random().toString(16).slice(2);
  const head = `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${fileName}"\r\nContent-Type: ${mimeType}\r\n\r\n`;
  return {
    payload: Buffer.concat([Buffer.from(head), data, Buffer.from(`\r\n--${boundary}--\r\n`)]),
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
  };
}

/** Creates the owner account and returns its session cookie. */
export async function signIn(app: NestFastifyApplication): Promise<Record<string, string>> {
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/setup',
    payload: { username: 'sven', password: 'a-long-test-passphrase' },
  });
  return sessionCookie(res);
}
