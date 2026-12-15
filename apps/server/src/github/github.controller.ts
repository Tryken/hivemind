import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { GithubAccountInputSchema } from '@ab/shared';
import { AdminGuard } from '../auth/admin.guard';
import { parseBody } from '../common/zod';
import { GithubService } from './github.service';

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
