import { Module } from '@nestjs/common';
import { GithubClient } from './github.client';
import { GithubController, GithubProjectController, TicketCiController } from './github.controller';
import { GithubCiService } from './github-ci.service';
import { GithubRepoReader } from './github-repo-reader';
import { GithubService } from './github.service';
import { TicketCiService } from './ticket-ci.service';

@Module({
  controllers: [GithubController, GithubProjectController, TicketCiController],
  providers: [GithubClient, GithubService, GithubCiService, TicketCiService, GithubRepoReader],
  exports: [GithubService, GithubClient, GithubCiService, TicketCiService, GithubRepoReader],
})
export class GithubModule {}
