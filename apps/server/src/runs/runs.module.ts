import { Module } from '@nestjs/common';
import { BoardModule } from '../board/board.module';
import { MachinesModule } from '../machines/machines.module';
import { DocsModule } from '../docs/docs.module';
import { GithubModule } from '../github/github.module';
import { RunsController } from './runs.controller';
import { ChatController, OrchestratorChatController } from './chat.controller';
import { ChatService } from './chat.service';
import { RunsService } from './runs.service';
import { QUEUE_CLOCK, QueueService } from './queue.service';
import { AgentToolsService } from './tools.service';
import { SERVER_SDK, ServerRunnerService, type SdkLoader } from './server-runner.service';
import { RunnerModule } from '../runner/runner.module';
import { RunControlService } from './run-control.service';
import { UsageService } from './usage.service';
import { CiWaitService } from './ci-wait.service';
import { StallAlarmService } from './stall-alarm.service';
import { RunRetryService } from './run-retry.service';
import { CiWebhookController } from './ci-webhook.controller';
import { ScreenshotAttachService } from './screenshot-attach.service';
import { ReferenceScreenshotsService } from './reference-screenshots.service';

const loadAgentSdk: SdkLoader = async () =>
  (await import('@anthropic-ai/claude-agent-sdk')) as unknown as Awaited<ReturnType<SdkLoader>>;

@Module({
  imports: [BoardModule, MachinesModule, DocsModule, RunnerModule, GithubModule],
  controllers: [RunsController, ChatController, OrchestratorChatController,CiWebhookController],
  providers: [
    CiWaitService,
    ScreenshotAttachService,
    ReferenceScreenshotsService,
    StallAlarmService,
    RunRetryService,
    RunsService,
    ChatService,
    QueueService,
    AgentToolsService,
    RunControlService,
    UsageService,
    ServerRunnerService,
    { provide: SERVER_SDK, useValue: loadAgentSdk },
    { provide: QUEUE_CLOCK, useValue: () => Date.now() },
  ],
  exports: [RunsService, QueueService, RunControlService, ChatService, AgentToolsService],
})
export class RunsModule {}
