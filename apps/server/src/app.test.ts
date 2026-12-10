import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { HealthSchema } from '@ab/shared';
import { createApp } from './app';
import { HealthService } from './health/health.service';

describe('GET /api/health', () => {
  let app: NestFastifyApplication;

  beforeAll(async () => {
    app = await createApp();
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });
  afterAll(() => app.close());

  it('returns a valid health payload', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(200);
    expect(HealthSchema.parse(res.json()).status).toBe('ok');
  });

  it('is only served under the api prefix', async () => {
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(404);
  });
});

describe('HealthService', () => {
  it('reports uptime in seconds and never negative', () => {
    const svc = new HealthService();
    expect(svc.check(Date.now() + 5_000).uptimeSeconds).toBeGreaterThanOrEqual(5);
    expect(svc.check(0).uptimeSeconds).toBe(0);
  });
});
