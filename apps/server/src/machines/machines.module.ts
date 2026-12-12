import { Module } from '@nestjs/common';
import { RunnerModule } from '../runner/runner.module';
import { MachinesController } from './machines.controller';
import { MachinesGateway } from './machines.gateway';
import { MachinesService } from './machines.service';

@Module({
  imports: [RunnerModule],
  controllers: [MachinesController],
  providers: [MachinesService, MachinesGateway],
  exports: [MachinesService],
})
export class MachinesModule {}
