import { Body, Controller, Get, HttpCode, Post, Put, UseGuards } from '@nestjs/common';
import { SetAutoUpdateInputSchema, SetUpdateWebhookInputSchema, type UpdateStatus, type UpdateTriggerResult } from '@ab/shared';
import { AdminGuard } from '../auth/admin.guard';
import { parseBody } from '../common/zod';
import { UpdateService } from './update.service';

/** HIVE-16: every route is admin-only (AdminGuard after the global AuthGuard). */
@Controller('server/update')
@UseGuards(AdminGuard)
export class UpdateController {
  constructor(private readonly update: UpdateService) {}

  @Get()
  status(): Promise<UpdateStatus> {
    return this.update.status();
  }

  @Post('check')
  @HttpCode(200)
  check(): Promise<UpdateStatus> {
    return this.update.check();
  }

  @Put('webhook')
  webhook(@Body() body: unknown): Promise<UpdateStatus> {
    return this.update.configure(parseBody(SetUpdateWebhookInputSchema, body).url);
  }

  @Put('auto')
  auto(@Body() body: unknown): Promise<UpdateStatus> {
    return this.update.setAutoUpdate(parseBody(SetAutoUpdateInputSchema, body).enabled);
  }

  @Post('run')
  @HttpCode(200)
  run(): Promise<UpdateTriggerResult> {
    return this.update.run();
  }

  /** HIVE-50: lifts the update pause after the UI gave up waiting for the restart */
  @Post('abort')
  @HttpCode(204)
  async abort(): Promise<void> {
    await this.update.abort();
  }
}
