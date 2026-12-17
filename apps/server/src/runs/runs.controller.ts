import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import {
  AnswersSchema,
  DEFAULT_USAGE_DAYS,
  DailyBudgetActionSchema,
  OrchestratorSettingsSchema,
  RunnableRoleSchema,
  type UsagePreview,
  type UsageReport,
  SetWeeklyBudgetInputSchema,
  type ActiveRun,
  type AgentRun,
  type Comment,
  type QueueState,
  type RunActivity,
} from '@ab/shared';
import { parseBody } from '../common/zod';
import { AdminGuard } from '../auth/admin.guard';
import type { AuthedRequest } from '../auth/auth.guard';
import { BoardService } from '../board/board.service';
import { RunsService } from './runs.service';
import { QueueService } from './queue.service';
import { RunControlService } from './run-control.service';
import { UsageService } from './usage.service';

@Controller()
export class RunsController {
  constructor(
    private readonly runs: RunsService,
    private readonly queue: QueueService,
    private readonly board: BoardService,
    private readonly control: RunControlService,
    private readonly usage: UsageService,
  ) {}

  @Get('orchestrator/settings')
  async orchestrator() {
    return { prompt: await this.runs.orchestratorPrompt() };
  }

  @Put('orchestrator/settings')
  @UseGuards(AdminGuard)
  setOrchestrator(@Body() body: unknown) {
    return this.runs.setOrchestratorPrompt(parseBody(OrchestratorSettingsSchema, body).prompt);
  }

  @Get('queue')
  state(): Promise<QueueState> {
    return this.queue.state();
  }

  @Put('queue/weekly-budget')
  @UseGuards(AdminGuard)
  weeklyBudget(@Body() body: unknown): Promise<QueueState> {
    return this.queue.setWeeklyBudget(parseBody(SetWeeklyBudgetInputSchema, body).percent);
  }

  @Put('queue/daily-budget')
  @UseGuards(AdminGuard)
  dailyBudget(@Body() body: unknown): Promise<QueueState> {
    return this.queue.dailyOverride(parseBody(DailyBudgetActionSchema, body));
  }

  /** HIVE-127: token usage per day/ticket/role; `project` omitted = whole workplace */
  @Get('usage')
  usageReport(@Query('project') project?: string, @Query('days') days?: string): Promise<UsageReport> {
    const n = Math.trunc(Number(days));
    return this.usage.report(n >= 1 && n <= 365 ? n : DEFAULT_USAGE_DAYS, project || undefined);
  }

  @Get('tickets/:key/usage-preview')
  usagePreview(@Param('key') key: string): Promise<UsagePreview> {
    return this.usage.preview(key);
  }

  @Get('projects/:key/runs')
  async active(@Param('key') key: string): Promise<AgentRun[]> {
    const p = await this.board.projectByKey(key);
    return this.runs.activeForProject(p.id);
  }

  /** HIVE-124: why tickets wait, per ticket key */
  @Get('projects/:key/wait-reasons')
  waitReasons(@Param('key') key: string) {
    return this.control.waitReasons(key);
  }

  @Get('tickets/:key/wait-reason')
  async waitReason(@Param('key') key: string) {
    return { reason: (await this.control.waitReasons(key.split('-')[0], key))[key.toUpperCase()] ?? null };
  }

  /** HIVE-124: stuck tickets for the inbox */
  @Get('inbox/stuck')
  stuck() {
    return this.control.stuck();
  }

  @Get('tickets/:key/runs')
  forTicket(@Param('key') key: string): Promise<AgentRun[]> {
    return this.runs.forTicket(key);
  }

  /** Manual start, e.g. "Agent starten" in the ticket panel. */
  @Post('tickets/:key/runs')
  start(@Param('key') key: string, @Req() req: AuthedRequest, @Body() body: unknown): Promise<{ queued: boolean; message?: string }> {
    const { role, force } = parseBody(z.object({ role: RunnableRoleSchema, force: z.boolean().optional() }), body);
    return this.control.start(key, role, force ? { userId: req.session!.userId } : undefined);
  }

  /** HIVE-24: Agenten overview, optionally one project */
  @Get('runs/active')
  overview(@Query('project') project?: string): Promise<ActiveRun[]> {
    return this.control.overview(project);
  }

  /**
   * HIVE-24: log of one run, oldest first; `after` = last known line id.
   * HIVE-52: `before` = the newest lines older than that id (0 = the very newest), `limit` max 500.
   */
  @Get('runs/:id/activity')
  activity(
    @Param('id', ParseUUIDPipe) id: string,
    @Query('after') after?: string,
    @Query('before') before?: string,
    @Query('limit') limit?: string,
  ): Promise<RunActivity[]> {
    const max = Math.min(Math.max(Math.trunc(Number(limit)) || 500, 1), 500);
    return this.runs.activity(id, Number(after) || 0, max, before === undefined ? undefined : Math.max(Number(before) || 0, 0));
  }

  @Post('runs/:id/stop')
  stop(@Param('id', ParseUUIDPipe) id: string): Promise<AgentRun> {
    return this.control.stop(id);
  }

  /** HIVE-59: "Alle anhalten" / "Fortsetzen" for one project */
  @Post('projects/:key/pause-all')
  pauseAll(@Param('key') key: string): Promise<{ paused: true; stopped: number }> {
    return this.control.pauseProject(key);
  }

  @Post('projects/:key/resume-all')
  resumeAll(@Param('key') key: string): Promise<{ paused: false; resumed: number }> {
    return this.control.resumeProject(key);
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
