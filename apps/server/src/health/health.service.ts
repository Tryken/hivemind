import { Injectable } from '@nestjs/common';
import { HealthSchema, type Health } from '@ab/shared';

export const APP_VERSION = process.env.APP_VERSION ?? '0.0.0';

@Injectable()
export class HealthService {
  private readonly startedAt = Date.now();

  check(now = Date.now()): Health {
    return HealthSchema.parse({
      status: 'ok',
      version: APP_VERSION,
      uptimeSeconds: Math.max(0, Math.round((now - this.startedAt) / 1000)),
    });
  }
}
