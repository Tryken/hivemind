import { Module } from '@nestjs/common';
import { BoardController } from './board.controller';
import { BoardService } from './board.service';
import { AttachmentsController } from './attachments.controller';
import { AttachmentsService } from './attachments.service';
import { ArchiveService } from './archive.service';

@Module({
  controllers: [BoardController, AttachmentsController],
  providers: [BoardService, AttachmentsService, ArchiveService],
  exports: [BoardService, AttachmentsService, ArchiveService],
})
export class BoardModule {}
