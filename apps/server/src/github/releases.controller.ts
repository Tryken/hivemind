import { BadRequestException, Body, Controller, NotFoundException, Get, HttpCode, Post, Query, UseGuards } from '@nestjs/common';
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

  /** HIVE-231: tickets of one version, grouped in Neu / Fehlerbehebungen. */
  @Get('tickets')
  async tickets(@Query('tag') tag?: string, @Query('project') project?: string) {
    if (!tag) throw new BadRequestException('Parameter tag fehlt');
    const r = await this.releases.ticketsOf(project || 'HIVE', tag);
    if (!r) throw new NotFoundException(`Version ${tag} gibt es nicht`);
    return r;
  }

  @Post('dev')
  @HttpCode(202)
  create(@Body() body: unknown) {
    const input = parseBody(CreateSchema, body);
    return this.releases.createDev(input.project as string, input.confirm);
  }
}
