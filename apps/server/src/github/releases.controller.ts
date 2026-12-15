import { Body, Controller, Get, HttpCode, Post, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { AdminGuard } from '../auth/admin.guard';
import { parseBody } from '../common/zod';
import { ReleasesService } from './releases.service';

const CreateSchema = z.object({ project: z.string().min(1).max(20).default('HIVE'), confirm: z.boolean() });

/** HIVE-128: admin only; starting a release needs the explicit confirmation flag. */
@Controller('releases')
@UseGuards(AdminGuard)
export class ReleasesController {
  constructor(private readonly releases: ReleasesService) {}

  @Get()
  overview(@Query('project') project?: string) {
    return this.releases.overview(project || 'HIVE');
  }

  @Post('dev')
  @HttpCode(202)
  create(@Body() body: unknown) {
    const input = parseBody(CreateSchema, body);
    return this.releases.createDev(input.project as string, input.confirm);
  }
}
