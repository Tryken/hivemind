import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put } from '@nestjs/common';
import { z } from 'zod';
import { CreateEpicInputSchema } from '@ab/shared';
import { parseBody } from '../common/zod';
import { EpicsService } from './epics.service';

const RenameBodySchema = CreateEpicInputSchema;
const AssignBodySchema = z.object({ epicId: z.string().uuid('Ungültige Epic-ID') });

/** HIVE-185 */
@Controller()
export class EpicsController {
  constructor(private readonly epics: EpicsService) {}

  @Get('projects/:key/epics')
  list(@Param('key') key: string) {
    return this.epics.list(key);
  }

  @Post('projects/:key/epics')
  create(@Param('key') key: string, @Body() body: unknown) {
    return this.epics.create(key, parseBody(CreateEpicInputSchema, body).name);
  }

  @Patch('epics/:id')
  rename(@Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.epics.rename(id, parseBody(RenameBodySchema, body).name);
  }

  @Delete('epics/:id')
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.epics.remove(id);
  }

  @Put('tickets/:key/epic')
  assign(@Param('key') key: string, @Body() body: unknown) {
    return this.epics.assign(key, parseBody(AssignBodySchema, body).epicId);
  }

  @Delete('tickets/:key/epic')
  @HttpCode(200)
  unassign(@Param('key') key: string) {
    return this.epics.assign(key, null);
  }
}
