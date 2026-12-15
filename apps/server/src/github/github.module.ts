import { Module } from '@nestjs/common';
import { GithubClient } from './github.client';
import { GithubController, GithubProjectController } from './github.controller';
import { GithubCiService } from './github-ci.service';
import { GithubService } from './github.service';
import { ReleasesController } from './releases.controller';
import { ReleasesService } from './releases.service';

@Module({
  controllers: [GithubController, GithubProjectController, ReleasesController],
  providers: [GithubClient, GithubService, GithubCiService, ReleasesService],
  exports: [GithubService, GithubClient, GithubCiService],
})
export class GithubModule {}
