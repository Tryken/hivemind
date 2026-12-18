import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, Req } from '@nestjs/common';
import { z } from 'zod';
import {
  ArchiveTicketInputSchema,
  RestoreTicketInputSchema,
  CreateColumnInputSchema,
  CreateCommentInputSchema,
  CreateProjectInputSchema,
  CreateTicketInputSchema,
  AgentOverrideInputSchema,
  ModelSettingsSchema,
  UpdateAgentSettingsSchema,
  MoveTicketInputSchema,
  SetDependencyInputSchema,
  SetAcceptanceInputSchema,
  ReportBugInputSchema,
  UpdateColumnInputSchema,
  UpdateGlobalSettingsInputSchema,
  UpdateProjectInputSchema,
  UpdateTicketInputSchema,
} from '@ab/shared';
import { parseBody } from '../common/zod';

/** `?tag=a&tag=b` (repeated), at most 10 values. */
const queryTags = (tag?: string | string[]): string[] => (tag === undefined ? [] : [tag].flat()).slice(0, 10);
import type { AuthedRequest } from '../auth/auth.guard';
import { BoardService } from './board.service';
import { AttachmentsService } from './attachments.service';
import { ArchiveService } from './archive.service';

@Controller()
export class BoardController {
  constructor(
    private readonly board: BoardService,
    private readonly attachments: AttachmentsService,
    private readonly archive: ArchiveService,
  ) {}

  @Get('settings')
  settings() {
    return this.archive.globalSettings();
  }

  @Patch('settings')
  updateSettings(@Body() body: unknown) {
    return this.archive.updateGlobalSettings(parseBody(UpdateGlobalSettingsInputSchema, body));
  }

  /** HIVE-3: `scope` = archived (archive view), active, or all (search incl. archived). */
  @Get('projects/:key/tickets/search')
  searchTickets(@Param('key') key: string, @Query('q') q?: string, @Query('scope') scope?: string) {
    const s = z.enum(['all', 'active', 'archived']).catch('active').parse(scope);
    return this.archive.search(key, (q ?? '').slice(0, 200), s);
  }

  @Post('tickets/:key/restore')
  @HttpCode(200)
  restoreTicket(@Param('key') key: string, @Body() body: unknown) {
    return this.archive.restore(key, parseBody(RestoreTicketInputSchema, body ?? {}).position);
  }

  /** HIVE-152: manual archive; `stopRuns` confirms stopping a running agent. */
  @Post('tickets/:key/archive')
  @HttpCode(200)
  archiveTicket(@Param('key') key: string, @Body() body: unknown) {
    return this.archive.archive(key, parseBody(ArchiveTicketInputSchema, body ?? {}).stopRuns);
  }

  /** HIVE-116: open questions, permissions and review tickets of all projects */
  @Get('inbox')
  inbox() {
    return this.board.inbox();
  }

  @Get('projects')
  listProjects() {
    return this.board.listProjects();
  }

  @Post('projects')
  createProject(@Body() body: unknown) {
    return this.board.createProject(parseBody(CreateProjectInputSchema, body));
  }

  @Get('projects/:key/settings')
  projectSettings(@Param('key') key: string) {
    return this.board.projectSettings(key);
  }

  @Get('projects/:key/model-settings')
  modelSettings(@Param('key') key: string) {
    return this.board.modelSettings(key);
  }

  @Patch('projects/:key/model-settings')
  updateModelSettings(@Param('key') key: string, @Body() body: unknown) {
    return this.board.updateModelSettings(key, parseBody(ModelSettingsSchema, body));
  }

  @Get('projects/:key/agent-settings')
  agentSettings(@Param('key') key: string) {
    return this.board.agentSettings(key);
  }

  @Patch('projects/:key/agent-settings')
  updateAgentSettings(@Param('key') key: string, @Body() body: unknown) {
    return this.board.updateAgentSettings(key, parseBody(UpdateAgentSettingsSchema, body));
  }

  @Patch('projects/:key')
  updateProject(@Param('key') key: string, @Body() body: unknown) {
    return this.board.updateProject(key, parseBody(UpdateProjectInputSchema, body));
  }

  /** HIVE-77: override of the current agent count (today), `{ count: null }` lifts it */
  @Put('projects/:key/agent-override')
  agentOverride(@Param('key') key: string, @Body() body: unknown) {
    return this.board.setAgentOverride(key, parseBody(AgentOverrideInputSchema, body).count);
  }

  @Get('projects/:key/board')
  getBoard(@Param('key') key: string, @Query('tag') tag?: string | string[]) {
    return this.board.board(key, queryTags(tag));
  }

  /** HIVE-22: custom tags in use in the project (suggestions) */
  @Get('projects/:key/tags')
  projectTags(@Param('key') key: string) {
    return this.board.projectTags(key);
  }

  @Post('projects/:key/columns')
  createColumn(@Param('key') key: string, @Body() body: unknown) {
    return this.board.createColumn(key, parseBody(CreateColumnInputSchema, body));
  }

  @Get('columns/:id/tickets')
  columnTickets(
    @Param('id', ParseUUIDPipe) id: string,
    @Query('offset') offset?: string,
    @Query('tag') tag?: string | string[],
  ) {
    const n = z.coerce.number().int().min(0).max(1_000_000).catch(0).parse(offset);
    return this.board.columnTickets(id, n, undefined, queryTags(tag));
  }

  @Patch('columns/:id')
  updateColumn(@Param('id') id: string, @Body() body: unknown) {
    return this.board.updateColumn(id, parseBody(UpdateColumnInputSchema, body));
  }

  @Delete('columns/:id')
  @HttpCode(204)
  deleteColumn(@Param('id') id: string) {
    return this.board.deleteColumn(id);
  }

  @Post('projects/:key/tickets')
  createTicket(@Param('key') key: string, @Body() body: unknown) {
    return this.board.createTicket(key, parseBody(CreateTicketInputSchema, body));
  }

  @Get('tickets/:key')
  ticket(@Param('key') key: string) {
    return this.board.ticketDetail(key);
  }

  @Patch('tickets/:key')
  updateTicket(@Param('key') key: string, @Body() body: unknown) {
    return this.board.updateTicket(key, parseBody(UpdateTicketInputSchema, body));
  }

  @Post('tickets/:key/move')
  @HttpCode(200)
  moveTicket(@Param('key') key: string, @Body() body: unknown) {
    return this.board.moveTicket(key, parseBody(MoveTicketInputSchema, body));
  }

  /** HIVE-159: lifts the loop brake ("Fortsetzen") */
  @Post('tickets/:key/resume')
  @HttpCode(200)
  resumeTicket(@Param('key') key: string) {
    return this.board.resumeLoop(key);
  }

  /** HIVE-125: tick or skip one acceptance criterion */
  @Put('tickets/:key/acceptance')
  setAcceptance(@Param('key') key: string, @Body() body: unknown) {
    return this.board.setAcceptance(key, parseBody(SetAcceptanceInputSchema, body));
  }

  /** HIVE-125: "Fehler melden" during acceptance */
  @Post('tickets/:key/report-bug')
  @HttpCode(200)
  reportBug(@Param('key') key: string, @Req() req: AuthedRequest, @Body() body: unknown) {
    return this.board.reportBug(key, req.session!.userId, parseBody(ReportBugInputSchema, body));
  }

  /** HIVE-39: dissolves a split; sub-tickets stay and lose their link. */
  @Post('tickets/:key/unsplit')
  @HttpCode(200)
  unsplitTicket(@Param('key') key: string) {
    return this.board.unsplitTicket(key);
  }

  @Delete('tickets/:key')
  @HttpCode(204)
  async deleteTicket(@Param('key') key: string) {
    const { ticket } = await this.board.ticketByKey(key);
    await this.board.deleteTicket(key);
    await this.attachments.removeTicketFiles(ticket.id);
  }

  /** HIVE-31: predecessors ("blockiert durch") */
  @Get('tickets/:key/dependencies')
  dependencies(@Param('key') key: string) {
    return this.board.blockers(key);
  }

  @Post('tickets/:key/dependencies')
  addDependency(@Param('key') key: string, @Body() body: unknown) {
    return this.board.addDependency(key, parseBody(SetDependencyInputSchema, body).blockedBy);
  }

  @Delete('tickets/:key/dependencies/:blocker')
  removeDependency(@Param('key') key: string, @Param('blocker') blocker: string) {
    return this.board.removeDependency(key, blocker);
  }

  @Get('tickets/:key/comments')
  comments(@Param('key') key: string, @Query('before') before?: string) {
    return this.board.commentsBefore(key, parseBody(z.string().uuid(), before));
  }

  /** HIVE-153: soft delete, undo within COMMENT_UNDO_MS */
  @Delete('tickets/:key/comments/:id')
  deleteComment(@Param('key') key: string, @Param('id') id: string, @Req() req: AuthedRequest) {
    return this.board.deleteComment(key, parseBody(z.string().uuid(), id), req.session!);
  }

  @Post('tickets/:key/comments/:id/restore')
  @HttpCode(200)
  restoreComment(@Param('key') key: string, @Param('id') id: string, @Req() req: AuthedRequest) {
    return this.board.restoreComment(key, parseBody(z.string().uuid(), id), req.session!);
  }

  @Post('tickets/:key/comments')
  addComment(@Param('key') key: string, @Req() req: AuthedRequest, @Body() body: unknown) {
    return this.board.addHumanComment(key, req.session!.userId, parseBody(CreateCommentInputSchema, body));
  }
}
