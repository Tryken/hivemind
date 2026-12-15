import { Module } from '@nestjs/common';
import { BoardModule } from '../board/board.module';
import { GithubModule } from '../github/github.module';
import { MachinesModule } from '../machines/machines.module';
import { DesignController } from './design.controller';
import { DesignService } from './design.service';

@Module({
  imports: [BoardModule, MachinesModule, GithubModule],
  controllers: [DesignController],
  providers: [DesignService],
  exports: [DesignService],
})
export class DesignModule {}
