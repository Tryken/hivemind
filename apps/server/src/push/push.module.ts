import { Global, Module } from '@nestjs/common';
import { PushController } from './push.controller';
import { PUSH_FETCH, PushService } from './push.service';

@Global()
@Module({
  controllers: [PushController],
  providers: [PushService, { provide: PUSH_FETCH, useFactory: () => globalThis.fetch.bind(globalThis) }],
  exports: [PushService],
})
export class PushModule {}
