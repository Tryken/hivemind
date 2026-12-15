import { Module } from '@nestjs/common';
import { GithubClient } from './github.client';
import { GithubController, GithubProjectController } from './github.controller';
import { GithubCiService } from './github-ci.service';
import { GithubRepoReader } from './github-repo-reader';
import { GithubService } from './github.service';

@Module({
  controllers: [GithubController, GithubProjectController],
  providers: [GithubClient, GithubService, GithubCiService, GithubRepoReader],
  exports: [GithubService, GithubClient, GithubCiService, GithubRepoReader],
})
export class GithubModule {}
