import { Module } from '@nestjs/common';
import { MachinesController } from './machines.controller';
import { MachinesGateway } from './machines.gateway';
import { MachinesService } from './machines.service';

@Module({
  controllers: [MachinesController],
  providers: [MachinesService, MachinesGateway],
  exports: [MachinesService],
})
export class MachinesModule {}
