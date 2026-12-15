import { Module } from '@nestjs/common';
import { GithubClient } from './github.client';
import { GithubController, GithubProjectController, TicketCiController } from './github.controller';
import { GithubCiService } from './github-ci.service';
import { GithubService } from './github.service';
import { ReleasesController } from './releases.controller';
import { ReleasesService } from './releases.service';
import { TicketCiService } from './ticket-ci.service';

@Module({
  controllers: [GithubController, GithubProjectController, TicketCiController, ReleasesController],
  providers: [GithubClient, GithubService, GithubCiService, TicketCiService, ReleasesService],
  exports: [GithubService, GithubClient, GithubCiService, TicketCiService],
})
export class GithubModule {}
