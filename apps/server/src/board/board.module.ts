import { Module } from '@nestjs/common';
import { BoardController } from './board.controller';
import { BoardService } from './board.service';
import { AttachmentsController } from './attachments.controller';
import { AttachmentsService } from './attachments.service';
import { ArchiveService } from './archive.service';
import { EpicsController } from './epics.controller';
import { EpicsService } from './epics.service';

@Module({
  controllers: [BoardController, AttachmentsController, EpicsController],
  providers: [BoardService, AttachmentsService, ArchiveService, EpicsService],
  exports: [BoardService, AttachmentsService, ArchiveService, EpicsService],
})
export class BoardModule {}
