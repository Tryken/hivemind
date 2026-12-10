import { Module } from '@nestjs/common';
import { BoardModule } from '../board/board.module';
import { MachinesModule } from '../machines/machines.module';
import { RunsController } from './runs.controller';
import { RunsService } from './runs.service';
import { QUEUE_CLOCK, QueueService } from './queue.service';
import { AgentToolsService } from './tools.service';

@Module({
  imports: [BoardModule, MachinesModule],
  controllers: [RunsController],
  providers: [RunsService, QueueService, AgentToolsService, { provide: QUEUE_CLOCK, useValue: () => Date.now() }],
  exports: [RunsService, QueueService],
})
export class RunsModule {}
