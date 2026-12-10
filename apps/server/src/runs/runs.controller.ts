import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common';
import { z } from 'zod';
import { AnswersSchema, RunnableRoleSchema, type AgentRun, type Comment, type QueueState } from '@ab/shared';
import { parseBody } from '../common/zod';
import type { AuthedRequest } from '../auth/auth.guard';
import { BoardService } from '../board/board.service';
import { MachinesService } from '../machines/machines.service';
import { RunsService, toRun } from './runs.service';
import { QueueService } from './queue.service';
import { ServerRunnerService } from './server-runner.service';

@Controller()
export class RunsController {
  constructor(
    private readonly runs: RunsService,
    private readonly queue: QueueService,
    private readonly board: BoardService,
    private readonly machines: MachinesService,
    private readonly serverRunner: ServerRunnerService,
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
  async start(@Param('key') key: string, @Body() body: unknown): Promise<{ queued: boolean }> {
    const { role } = parseBody(z.object({ role: RunnableRoleSchema }), body);
    const { ticket } = await this.board.ticketByKey(key);
    const run = await this.runs.enqueue(ticket.id, role);
    await this.queue.tick();
    return { queued: !!run };
  }

  @Post('runs/:id/stop')
  async stop(@Param('id', ParseUUIDPipe) id: string): Promise<AgentRun> {
    const run = await this.runs.get(id);
    if (run.status === 'running' && run.machineId)
      await this.machines.hub.call(run.machineId, 'run.stop', { runId: id }, 5_000).catch(() => undefined);
    else if (run.status === 'running') this.serverRunner.stop(id); // F-16: server run
    if (run.status === 'queued' || run.status === 'running' || run.status === 'waiting')
      return toRun(await this.runs.setStatus(id, 'stopped'));
    return toRun(run);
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
