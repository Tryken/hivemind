import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { HealthSchema } from '@ab/shared';
import { createTestApp } from '../test-utils';
import { HealthService } from './health.service';

describe('health and web delivery', () => {
  let app: NestFastifyApplication;
  const dist = mkdtempSync(join(tmpdir(), 'hm-web-'));
  writeFileSync(join(dist, 'index.html'), '<!doctype html><title>Hivemind</title>');

  beforeAll(async () => {
    app = await createTestApp({ webDist: dist, version: '1.2.3' });
  });
  afterAll(() => app.close());

  it('serves health publicly with the configured version', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(HealthSchema.parse(res.json()).version).toBe('1.2.3');
  });

  it('serves the web app and falls back to index.html for client routes', async () => {
    expect((await app.inject({ method: 'GET', url: '/' })).body).toContain('Hivemind');
    expect((await app.inject({ method: 'GET', url: '/projects/cozy' })).body).toContain('Hivemind');
  });

  it('serves the manifest with its MIME type and the service worker without long-term cache', async () => {
    writeFileSync(join(dist, 'manifest.webmanifest'), '{}');
    writeFileSync(join(dist, 'sw.js'), '// sw');
    const manifest = await app.inject({ method: 'GET', url: '/manifest.webmanifest' });
    expect(manifest.headers['content-type']).toContain('application/manifest+json');
    expect(manifest.headers['cache-control']).toBe('no-cache');
    const sw = await app.inject({ method: 'GET', url: '/sw.js' });
    expect(sw.headers['cache-control']).toBe('no-cache');
  });

  it('keeps unknown api routes as 404 json', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/nope' });
    expect(res.statusCode).toBe(404);
    expect(res.json().statusCode).toBe(404);
  });

  it('never reports negative uptime', () => {
    const svc = app.get(HealthService);
    expect(svc.check(0).uptimeSeconds).toBe(0);
  });
});
