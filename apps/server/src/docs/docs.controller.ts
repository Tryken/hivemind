import { Controller, Get, HttpCode, NotFoundException, Param, Post, Query } from '@nestjs/common';
import { DocsRebuildService } from './docs-rebuild.service';
import { DocSearchQuerySchema, TocQuerySchema, type DocDetail } from '@ab/shared';
import { BoardService } from '../board/board.service';
import { parseBody } from '../common/zod';
import { DocsViewService } from './docs-view.service';

/** Read-only endpoints of the web docs view (F-01, F-22; search is a stub until F-21). */
@Controller('projects/:key/docs')
export class DocsController {
  constructor(
    private readonly board: BoardService,
    private readonly view: DocsViewService,
    private readonly rebuilder: DocsRebuildService,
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

  @Get('tickets')
  async tickets(@Param('key') key: string) {
    const p = await this.board.projectSettings(key);
    return this.view.ticketDocs(p.id);
  }

  /** HIVE-58: one-off backfill of the ticket entries (all tickets in "Fertig" and the archive). */
  @Post('rebuild')
  @HttpCode(200)
  async rebuild(@Param('key') key: string) {
    const p = await this.board.projectSettings(key);
    return this.rebuilder.start(p.id);
  }

  @Get('rebuild')
  async rebuildState(@Param('key') key: string) {
    const p = await this.board.projectSettings(key);
    return this.rebuilder.state(p.id);
  }

  /** HIVE-73: table of contents (topic tree) for the docs page. */
  @Get('toc')
  async toc(@Param('key') key: string, @Query() query: unknown) {
    const p = await this.board.projectSettings(key);
    return this.view.toc(p.id, parseBody(TocQuerySchema, query).depth);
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
