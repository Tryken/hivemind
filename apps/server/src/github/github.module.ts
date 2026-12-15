import { Module } from '@nestjs/common';
import { GithubClient } from './github.client';
import { GithubController, GithubProjectController } from './github.controller';
import { GithubCiService } from './github-ci.service';
import { GithubService } from './github.service';

@Module({
  controllers: [GithubController, GithubProjectController],
  providers: [GithubClient, GithubService, GithubCiService],
  exports: [GithubService, GithubClient, GithubCiService],
})
export class GithubModule {}
