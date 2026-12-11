import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common';
import { z } from 'zod';
import { AnswersSchema, RunnableRoleSchema, type AgentRun, type Comment, type QueueState } from '@ab/shared';
import { parseBody } from '../common/zod';
import type { AuthedRequest } from '../auth/auth.guard';
import { BoardService } from '../board/board.service';
import { RunsService } from './runs.service';
import { QueueService } from './queue.service';
import { RunControlService } from './run-control.service';

@Controller()
export class RunsController {
  constructor(
    private readonly runs: RunsService,
    private readonly queue: QueueService,
    private readonly board: BoardService,
    private readonly control: RunControlService,
  ) {}

  @Get('queue')
  state(): Promise<QueueState> {
    return this.queue.state();
  }

  @Get('projects/:key/runs')
  async active(@Param('key') key: string): Promise<AgentRun[]> {
    const p = await this.board.projectByKey(key);
    return this.runs.activeForProject(p.id);
  }

  @Get('tickets/:key/runs')
  forTicket(@Param('key') key: string): Promise<AgentRun[]> {
    return this.runs.forTicket(key);
  }

  /** Manual start, e.g. "Agent starten" in the ticket panel. */
  @Post('tickets/:key/runs')
  start(@Param('key') key: string, @Body() body: unknown): Promise<{ queued: boolean }> {
    const { role } = parseBody(z.object({ role: RunnableRoleSchema }), body);
    return this.control.start(key, role);
  }

  @Post('runs/:id/stop')
  stop(@Param('id', ParseUUIDPipe) id: string): Promise<AgentRun> {
    return this.control.stop(id);
  }

  @Post('tickets/:key/comments/:id/answers')
  answer(
    @Param('key') key: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: AuthedRequest,
  ): Promise<Comment> {
    const { answers } = parseBody(z.object({ answers: AnswersSchema }), body);
    return this.board.answerQuestion(key, id, req.session!.userId, answers);
  }
}
