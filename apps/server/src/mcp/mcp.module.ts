import { Module } from '@nestjs/common';
import { BoardModule } from '../board/board.module';
import { RunsModule } from '../runs/runs.module';
import { MachinesModule } from '../machines/machines.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { DocsModule } from '../docs/docs.module';
import { UpdateModule } from '../update/update.module';
import { RunnerModule } from '../runner/runner.module';
import { DesignModule } from '../design/design.module';
import { GithubModule } from '../github/github.module';
import { OAuthController } from '../oauth/oauth.controller';
import { OAUTH_CLOCK, OAuthService } from '../oauth/oauth.service';
import { McpController } from './mcp.controller';
import { McpToolsService } from './mcp-tools.service';
import { ConnectorProjectsService } from './connector-projects.service';

/** M9-A: OAuth authorization server + MCP endpoint for the Claude connector. */
@Module({
  imports: [BoardModule, RunsModule, MachinesModule, NotificationsModule, DocsModule, UpdateModule, RunnerModule, DesignModule, GithubModule],
  controllers: [OAuthController, McpController],
  providers: [OAuthService, McpToolsService, ConnectorProjectsService, { provide: OAUTH_CLOCK, useValue: () => Date.now() }],
})
export class McpModule {}
