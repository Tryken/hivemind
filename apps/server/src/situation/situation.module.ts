import { Module } from '@nestjs/common';
import { BoardModule } from '../board/board.module';
import { GithubModule } from '../github/github.module';
import { MachinesModule } from '../machines/machines.module';
import { RunsModule } from '../runs/runs.module';
import { UpdateModule } from '../update/update.module';
import { SituationController } from './situation.controller';
import { SituationService } from './situation.service';

@Module({
  imports: [BoardModule, RunsModule, MachinesModule, UpdateModule, GithubModule],
  controllers: [SituationController],
  providers: [SituationService],
  exports: [SituationService],
})
export class SituationModule {}
