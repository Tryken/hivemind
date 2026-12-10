import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { SendChatInputSchema, type ChatMessage, type ChatState } from '@ab/shared';
import { parseBody } from '../common/zod';
import { ChatService } from './chat.service';
import { QueueService } from './queue.service';

/** P-04 orchestrator chat */
@Controller('projects/:key/chat')
export class ChatController {
  constructor(
    private readonly chat: ChatService,
    private readonly queue: QueueService,
  ) {}

  @Get()
  state(@Param('key') key: string): Promise<ChatState> {
    return this.chat.state(key);
  }

  @Post()
  async send(@Param('key') key: string, @Body() body: unknown): Promise<ChatMessage> {
    const msg = await this.chat.send(key, parseBody(SendChatInputSchema, body).body);
    await this.queue.tick();
    return msg;
  }
}
