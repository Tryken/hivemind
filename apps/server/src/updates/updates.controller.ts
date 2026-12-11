import { Controller, Get, HttpCode, Post, UseGuards } from '@nestjs/common';
import type { ServerUpdateAccepted, ServerUpdateInfo } from '@ab/shared';
import { AdminGuard } from '../auth/admin.guard';
import { PortainerWebhookService } from './portainer-webhook.service';

/** Admin only. The webhook is called here, never from the browser. */
@Controller('server/update')
@UseGuards(AdminGuard)
export class UpdatesController {
  constructor(private readonly webhook: PortainerWebhookService) {}

  @Get()
  info(): ServerUpdateInfo {
    return this.webhook.info();
  }

  @Post()
  @HttpCode(202)
  trigger(): Promise<ServerUpdateAccepted> {
    return this.webhook.trigger();
  }
}
