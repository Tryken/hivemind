import { BadRequestException, Controller, Get, Param, Post, Query, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { DesignService } from './design.service';

const SAFE_HEADERS = { 'x-content-type-options': 'nosniff', 'cache-control': 'private, max-age=60' };

@Controller('projects/:key/design')
export class DesignController {
  constructor(private readonly design: DesignService) {}

  @Get()
  list(@Param('key') key: string, @Query('ref') ref?: string) {
    return this.design.list(key, ref);
  }

  @Post('sync')
  syncNow(@Param('key') key: string) {
    return this.design.syncNow(key);
  }

  @Get('tokens')
  tokens(@Param('key') key: string) {
    return this.design.tokens(key);
  }

  @Get('draft')
  draft(@Param('key') key: string, @Query('path') path = '', @Query('ref') ref?: string) {
    return this.design.draftHtml(key, path, ref);
  }

  @Get('file')
  async file(@Param('key') key: string, @Query('path') path = '', @Query('ref') ref: string | undefined, @Res() res: FastifyReply) {
    const { stream, mime } = await this.design.image(key, path, ref);
    return res.header('content-type', mime).headers(SAFE_HEADERS).send(stream);
  }

  @Post(':draft/screenshots')
  async upload(@Param('key') key: string, @Param('draft') draft: string, @Req() req: FastifyRequest) {
    const file = await req.file();
    if (!file) throw new BadRequestException('Keine Datei');
    const data = await file.toBuffer();
    return this.design.addScreenshot(key, draft, { fileName: file.filename, mimeType: file.mimetype, data });
  }

  @Get(':draft/screenshots/:name')
  async screenshot(
    @Param('key') key: string,
    @Param('draft') draft: string,
    @Param('name') name: string,
    @Res() res: FastifyReply,
  ) {
    const { stream, mime } = await this.design.openScreenshot(key, draft, name);
    return res.header('content-type', mime).headers(SAFE_HEADERS).send(stream);
  }
}
