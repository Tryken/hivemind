import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, UseGuards } from '@nestjs/common';
import { GithubAccountInputSchema, GithubProjectLinkSchema, GithubRepoQuerySchema, TicketCiRunInputSchema } from '@ab/shared';
import { AdminGuard } from '../auth/admin.guard';
import { parseBody } from '../common/zod';
import { GithubService } from './github.service';
import { TicketCiService } from './ticket-ci.service';
import { TicketCodeService } from './ticket-code.service';

/** HIVE-136: server-wide GitHub accounts; settings rights (admin) required. Responses never contain the token. */
@Controller('github/accounts')
@UseGuards(AdminGuard)
export class GithubController {
  constructor(private readonly github: GithubService) {}

  @Get()
  list() {
    return this.github.list();
  }

  @Post()
  create(@Body() body: unknown) {
    return this.github.create(parseBody(GithubAccountInputSchema, body));
  }

  /** HIVE-137: searchable, paged repositories of the account */
  @Get(':id/repos')
  repos(@Param('id', ParseUUIDPipe) id: string, @Query() query: unknown) {
    const parsed = GithubRepoQuerySchema.safeParse(query);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues.map((i) => i.message));
    return this.github.repos(id, parsed.data);
  }

  @Post(':id/check')
  @HttpCode(200)
  check(@Param('id', ParseUUIDPipe) id: string) {
    return this.github.check(id);
  }

  @Delete(':id')
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.github.remove(id);
  }
}

/** HIVE-132: CI of ticket branches for the board (read: every user; cached on the server). */
@Controller()
export class TicketCiController {
  constructor(
    private readonly ci: TicketCiService,
    private readonly code: TicketCodeService,
  ) {}

  /** HIVE-195: block "Code" of the ticket detail */
  @Get('tickets/:key/code')
  codeOf(@Param('key') key: string) {
    return this.code.forTicket(key);
  }

  @Get('projects/:key/ci')
  project(@Param('key') key: string) {
    return this.ci.forProject(key);
  }

  @Get('tickets/:key/ci')
  ticket(@Param('key') key: string) {
    return this.ci.forTicket(key);
  }

  @Post('tickets/:key/ci/run')
  @HttpCode(200)
  run(@Param('key') key: string, @Body() body: unknown) {
    return this.ci.start(key, parseBody(TicketCiRunInputSchema, body));
  }
}

/** HIVE-137: assigns account, repository and base branch to a project (admin only). */
@Controller('projects/:key/github')
@UseGuards(AdminGuard)
export class GithubProjectController {
  constructor(private readonly github: GithubService) {}

  @Get('suggestion')
  suggestion(@Param('key') key: string) {
    return this.github.suggestion(key);
  }

  @Put()
  set(@Param('key') key: string, @Body() body: unknown) {
    return this.github.setProjectLink(key, parseBody(GithubProjectLinkSchema, body));
  }
}
