import { Body, Controller, Delete, Get, Put } from '@nestjs/common';
import { SetClaudeTokenInputSchema, type ClaudeTokenStatus } from '@ab/shared';
import { parseBody } from '../common/zod';
import { TokenService } from './token.service';

/** F-16: set, replace, delete the server's Claude token. Behind the global auth guard; the value is write-only. */
@Controller('server/claude-token')
export class RunnerController {
  constructor(private readonly tokens: TokenService) {}

  @Get()
  status(): Promise<ClaudeTokenStatus> {
    return this.tokens.status();
  }

  @Put()
  set(@Body() body: unknown): Promise<ClaudeTokenStatus> {
    return this.tokens.set(parseBody(SetClaudeTokenInputSchema, body).token);
  }

  @Delete()
  clear(): Promise<ClaudeTokenStatus> {
    return this.tokens.clear();
  }
}
