import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { z } from 'zod';
import { parseBody } from '../common/zod';
import { NotificationsService } from './notifications.service';

const ReadInput = z.object({ ids: z.union([z.array(z.string().uuid()).max(500), z.literal('all')]) });

@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  list() {
    return this.notifications.list();
  }

  @Post('read')
  @HttpCode(204)
  read(@Body() body: unknown) {
    return this.notifications.markRead(parseBody(ReadInput, body).ids);
  }
}
