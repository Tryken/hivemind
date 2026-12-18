import { BadRequestException, Controller, Get, Param, ParseUUIDPipe, Post, Query, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { AttachmentsService } from './attachments.service';

@Controller()
export class AttachmentsController {
  constructor(private readonly attachments: AttachmentsService) {}

  @Post('tickets/:key/attachments')
  async upload(@Param('key') key: string, @Req() req: FastifyRequest) {
    const file = await req.file();
    if (!file) throw new BadRequestException('Keine Datei');
    const data = await file.toBuffer();
    return this.attachments.add(key, { fileName: file.filename, mimeType: file.mimetype, data });
  }

  /** HIVE-241: image attachment of a ticket, scaled to `maxEdge` (default 1024 px), at most 1 MB. Users only (session). */
  @Get('tickets/:key/attachments/:id/image')
  async image(
    @Param('key') key: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('maxEdge') maxEdge: string | undefined,
    @Res() res: FastifyReply,
  ) {
    let edge: number | undefined;
    if (maxEdge !== undefined) {
      edge = Number(maxEdge);
      if (!Number.isInteger(edge) || edge < 16 || edge > 8192) throw new BadRequestException('maxEdge muss zwischen 16 und 8192 liegen');
    }
    const { data, mimeType } = await this.attachments.image(key, id, edge);
    return res
      .header('content-type', mimeType)
      .header('x-content-type-options', 'nosniff')
      .header('cache-control', 'private, max-age=86400')
      .send(data);
  }

  @Get('attachments/:id/thumbnail')
  async thumbnail(@Param('id', ParseUUIDPipe) id: string, @Res() res: FastifyReply) {
    const { stream } = await this.attachments.openThumbnail(id);
    return res
      .header('content-type', 'image/png')
      .header('x-content-type-options', 'nosniff')
      .header('cache-control', 'private, max-age=86400')
      .send(stream);
  }

  @Get('attachments/:id')
  async download(@Param('id', ParseUUIDPipe) id: string, @Res() res: FastifyReply) {
    const { meta, stream, inline } = await this.attachments.open(id);
    const disposition = `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(meta.fileName)}`;
    return res
      .header('content-type', inline ? meta.mimeType : 'application/octet-stream')
      .header('content-disposition', disposition)
      .header('x-content-type-options', 'nosniff')
      .header('cache-control', 'private, max-age=86400')
      .send(stream);
  }
}
