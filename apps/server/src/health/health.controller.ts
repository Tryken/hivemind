import { Controller, Get } from '@nestjs/common';
import type { Health } from '@ab/shared';
import { HealthService } from './health.service';

@Controller('health')
export class HealthController {
  constructor(private readonly health: HealthService) {}

  @Get()
  get(): Health {
    return this.health.check();
  }
}
