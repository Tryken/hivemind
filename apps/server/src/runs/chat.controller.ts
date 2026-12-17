import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { SendChatInputSchema, type ChatMessage, type ChatState } from '@ab/shared';
import { parseBody } from '../common/zod';
import { ChatService } from './chat.service';
import { QueueService } from './queue.service';

/** HIVE-210: the orchestrator chat is server-wide; `projectKey` in the body only names the context project. */
@Controller('orchestrator/chat')
export class OrchestratorChatController {
  constructor(
    private readonly chat: ChatService,
    private readonly queue: QueueService,
  ) {}

  @Get()
  state(): Promise<ChatState> {
    return this.chat.state();
  }

  @Post()
  async send(@Body() body: unknown): Promise<ChatMessage> {
    const input = parseBody(SendChatInputSchema, body);
    const msg = await this.chat.send(input.body, input.projectKey);
    await this.queue.tick();
    return msg;
  }
}

/** P-04 project page of the same chat: the project in the path is the context project. */
@Controller('projects/:key/chat')
export class ChatController {
  constructor(
    private readonly chat: ChatService,
    private readonly queue: QueueService,
  ) {}

  @Get()
  state(): Promise<ChatState> {
    return this.chat.state();
  }

  @Post()
  async send(@Param('key') key: string, @Body() body: unknown): Promise<ChatMessage> {
    const msg = await this.chat.send(parseBody(SendChatInputSchema, body).body, key);
    await this.queue.tick();
    return msg;
  }
}
