import { Module } from '@nestjs/common';
import { AgentSetupService } from './agent-setup.service';
import { AgentsController } from './agents.controller';
import { AgentsService } from './agents.service';

@Module({
  controllers: [AgentsController],
  providers: [AgentsService, AgentSetupService],
  exports: [AgentsService, AgentSetupService],
})
export class AgentsModule {}
