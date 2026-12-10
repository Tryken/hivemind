import { Controller, Get, NotFoundException, Param, Query } from '@nestjs/common';
import { DocSearchQuerySchema, type DocDetail } from '@ab/shared';
import { BoardService } from '../board/board.service';
import { parseBody } from '../common/zod';
import { DocsViewService } from './docs-view.service';

/** Read-only endpoints of the web docs view (F-01, F-22; search is a stub until F-21). */
@Controller('projects/:key/docs')
export class DocsController {
  constructor(
    private readonly board: BoardService,
    private readonly view: DocsViewService,
  ) {}

  @Get()
  async projectDoc(@Param('key') key: string) {
    const p = await this.board.projectSettings(key);
    return { projectDoc: p.projectDoc };
  }

  @Get('decisions')
  async decisions(@Param('key') key: string) {
    const p = await this.board.projectSettings(key);
    return this.view.decisions(p.id);
  }

  @Get('search')
  async search(@Param('key') key: string, @Query() query: unknown) {
    const p = await this.board.projectSettings(key);
    return this.view.search(p.id, parseBody(DocSearchQuerySchema, query).q);
  }

  @Get('nodes/:id')
  async detail(@Param('key') key: string, @Param('id') id: string): Promise<DocDetail> {
    const p = await this.board.projectSettings(key);
    const res = await this.view.expand(p.id, id);
    if (!res) throw new NotFoundException('Eintrag nicht gefunden');
    const { node, related } = res;
    return {
      node: { id: node.id, kind: node.kind, title: node.title, summary: node.summary, text: node.text, path: node.path },
      related: related.map((r) => ({
        id: r.id,
        kind: r.kind,
        title: r.title,
        summary: r.summary,
        relation: r.relation,
        direction: r.direction,
      })),
    };
  }
}
