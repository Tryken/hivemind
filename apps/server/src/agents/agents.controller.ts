import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put } from '@nestjs/common';
import {
  CreateLibraryAgentInputSchema,
  LinkProjectAgentInputSchema,
  ResetAgentPromptInputSchema,
  UpdateAgentColumnPromptInputSchema,
  SendSetupMessageInputSchema,
  SetAgentColumnsInputSchema,
  UpdateLibraryAgentInputSchema,
} from '@ab/shared';
import { parseBody } from '../common/zod';
import { AgentSetupService } from './agent-setup.service';
import { AgentsService } from './agents.service';

@Controller()
export class AgentsController {
  constructor(
    private readonly agents: AgentsService,
    private readonly setup: AgentSetupService,
  ) {}

  @Get('agents')
  list() {
    return this.agents.list();
  }

  @Post('agents')
  create(@Body() body: unknown) {
    return this.agents.create(parseBody(CreateLibraryAgentInputSchema, body));
  }

  @Get('agents/:id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.agents.get(id);
  }

  @Patch('agents/:id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.agents.update(id, parseBody(UpdateLibraryAgentInputSchema, body));
  }

  @Post('agents/:id/duplicate')
  duplicate(@Param('id', ParseUUIDPipe) id: string) {
    return this.agents.duplicate(id);
  }

  @Delete('agents/:id')
  @HttpCode(204)
  async remove(@Param('id', ParseUUIDPipe) id: string) {
    await this.agents.remove(id);
  }

  @Get('agents/:id/versions')
  versions(@Param('id', ParseUUIDPipe) id: string) {
    return this.agents.versions(id);
  }

  @Post('agents/:id/reset-prompt')
  @HttpCode(200)
  resetPrompt(@Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.agents.resetPrompt(id, parseBody(ResetAgentPromptInputSchema, body).version);
  }

  @Get('agents/:id/column-prompts')
  columnPrompts(@Param('id', ParseUUIDPipe) id: string) {
    return this.agents.columnPrompts(id);
  }

  @Put('agents/:id/column-prompts/:columnId')
  setColumnPrompt(@Param('id', ParseUUIDPipe) id: string, @Param('columnId', ParseUUIDPipe) columnId: string, @Body() body: unknown) {
    return this.agents.setColumnPrompt(id, columnId, parseBody(UpdateAgentColumnPromptInputSchema, body).prompt);
  }

  @Get('agents/:id/setup-chat')
  setupChat(@Param('id', ParseUUIDPipe) id: string) {
    return this.setup.state(id);
  }

  @Post('agents/:id/setup-chat')
  @HttpCode(200)
  setupSend(@Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.setup.send(id, parseBody(SendSetupMessageInputSchema, body).body);
  }

  @Post('agents/:id/setup-chat/proposals/:pid/apply')
  @HttpCode(200)
  setupApply(@Param('id', ParseUUIDPipe) id: string, @Param('pid', ParseUUIDPipe) pid: string) {
    return this.setup.apply(id, pid);
  }

  @Post('agents/:id/setup-chat/proposals/:pid/discard')
  @HttpCode(200)
  setupDiscard(@Param('id', ParseUUIDPipe) id: string, @Param('pid', ParseUUIDPipe) pid: string) {
    return this.setup.discard(id, pid);
  }

  @Get('projects/:key/agents')
  projectAgents(@Param('key') key: string) {
    return this.agents.projectAgents(key);
  }

  @Put('projects/:key/agents/:agentId')
  link(@Param('key') key: string, @Param('agentId', ParseUUIDPipe) agentId: string, @Body() body: unknown) {
    return this.agents.link(key, agentId, parseBody(LinkProjectAgentInputSchema, body ?? {}).enabled);
  }

  @Put('projects/:key/agents/:agentId/columns')
  setColumns(@Param('key') key: string, @Param('agentId', ParseUUIDPipe) agentId: string, @Body() body: unknown) {
    return this.agents.setColumns(key, agentId, parseBody(SetAgentColumnsInputSchema, body).columns);
  }

  @Delete('projects/:key/agents/:agentId')
  @HttpCode(204)
  async unlink(@Param('key') key: string, @Param('agentId', ParseUUIDPipe) agentId: string) {
    await this.agents.unlink(key, agentId);
  }
}
