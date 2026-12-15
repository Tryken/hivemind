import { Module } from '@nestjs/common';
import { GithubClient } from './github.client';
import { GithubController, GithubProjectController, TicketCiController } from './github.controller';
import { GithubCiService } from './github-ci.service';
import { GithubService } from './github.service';
import { TicketCiService } from './ticket-ci.service';

@Module({
  controllers: [GithubController, GithubProjectController, TicketCiController],
  providers: [GithubClient, GithubService, GithubCiService, TicketCiService],
  exports: [GithubService, GithubClient, GithubCiService, TicketCiService],
})
export class GithubModule {}
