import { BadRequestException, Controller, Get, Param, ParseUUIDPipe, Post, Req, Res } from '@nestjs/common';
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
