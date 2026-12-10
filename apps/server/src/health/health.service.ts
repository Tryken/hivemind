import { Inject, Injectable } from '@nestjs/common';
import { HealthSchema, type Health } from '@ab/shared';
import { CONFIG, type AppConfig } from '../config';

@Injectable()
export class HealthService {
  private readonly startedAt = Date.now();

  constructor(@Inject(CONFIG) private readonly config: AppConfig) {}

  check(now = Date.now()): Health {
    return HealthSchema.parse({
      status: 'ok',
      version: this.config.version,
      uptimeSeconds: Math.max(0, Math.round((now - this.startedAt) / 1000)),
    });
  }
}
