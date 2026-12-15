import { Module } from '@nestjs/common';
import { GithubClient } from './github.client';
import { GithubController, GithubProjectController } from './github.controller';
import { GithubService } from './github.service';

@Module({
  controllers: [GithubController, GithubProjectController],
  providers: [GithubClient, GithubService],
  exports: [GithubService, GithubClient],
})
export class GithubModule {}
