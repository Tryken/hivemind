import { Module } from '@nestjs/common';
import { FETCH, PortainerWebhookService } from './portainer-webhook.service';
import { UpdatesController } from './updates.controller';

@Module({
  controllers: [UpdatesController],
  providers: [{ provide: FETCH, useFactory: () => fetch }, PortainerWebhookService],
})
export class UpdatesModule {}
