import { Module } from '@nestjs/common';
import { CONFIG, type AppConfig } from '../config';
import { RunsModule } from '../runs/runs.module';
import { GithubVersionChecker, VERSION_CHECKER } from './github-version-checker';
import { UpdateController } from './update.controller';
import { UpdateService } from './update.service';
import { UPDATE_TRIGGER } from './update-trigger';
import { WEBHOOK_FETCH, WEBHOOK_RESOLVE, WebhookUpdateTrigger, defaultResolve } from './webhook-update-trigger';

@Module({
  imports: [RunsModule],
  controllers: [UpdateController],
  providers: [
    UpdateService,
    WebhookUpdateTrigger,
    { provide: WEBHOOK_FETCH, useValue: (...a: Parameters<typeof fetch>) => fetch(...a) },
    { provide: WEBHOOK_RESOLVE, useValue: defaultResolve },
    { provide: VERSION_CHECKER, inject: [CONFIG], useFactory: (c: AppConfig) => new GithubVersionChecker(c.updateRepo) },
    // strategy selection: further triggers are added to this switch
    {
      provide: UPDATE_TRIGGER,
      inject: [CONFIG, WebhookUpdateTrigger],
      useFactory: (c: AppConfig, webhook: WebhookUpdateTrigger) => {
        switch (c.updateTrigger) {
          case 'webhook':
            return webhook;
        }
      },
    },
  ],
  exports: [UpdateService],
})
export class UpdateModule {}
