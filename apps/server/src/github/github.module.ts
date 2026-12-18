import { Module } from '@nestjs/common';
import { GithubClient } from './github.client';
import { GithubController, GithubProjectController, TicketCiController } from './github.controller';
import { GithubCiService } from './github-ci.service';
import { GithubRepoReader } from './github-repo-reader';
import { GithubService } from './github.service';
import { ReleasesController } from './releases.controller';
import { ReleasesService } from './releases.service';
import { TicketCiService } from './ticket-ci.service';
import { TicketCodeService } from './ticket-code.service';

@Module({
  controllers: [GithubController, GithubProjectController, TicketCiController, ReleasesController],
  providers: [GithubClient, GithubService, GithubCiService, TicketCiService, TicketCodeService, ReleasesService, GithubRepoReader],
  exports: [GithubService, GithubClient, GithubCiService, TicketCiService, TicketCodeService, GithubRepoReader],
})
export class GithubModule {}
