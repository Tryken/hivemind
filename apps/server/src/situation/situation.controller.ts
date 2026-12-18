import { Controller, Get } from '@nestjs/common';
import type { Situation } from '@ab/shared';
import { SituationService } from './situation.service';

/** HIVE-236b: the situation picture in one call. */
@Controller()
export class SituationController {
  constructor(private readonly situation: SituationService) {}

  @Get('situation')
  get(): Promise<Situation> {
    return this.situation.situation();
  }
}
