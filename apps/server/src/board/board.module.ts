import { Module } from '@nestjs/common';
import { BoardController } from './board.controller';
import { BoardService } from './board.service';
import { AttachmentsController } from './attachments.controller';
import { AttachmentsService } from './attachments.service';

@Module({
  controllers: [BoardController, AttachmentsController],
  providers: [BoardService, AttachmentsService],
  exports: [BoardService, AttachmentsService],
})
export class BoardModule {}
