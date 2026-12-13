import { Inject, Injectable, Logger } from '@nestjs/common';
import type { DecisionsResult, DocSearchResult, TicketDocsResult } from '@ab/shared';
import { DocsService } from './docs.service';

/** Search port of the docs view. The controller only knows this interface. */
export interface DocSearch {
  search(projectId: string, query: string): Promise<DocSearchResult>;
}
export const DOC_SEARCH = Symbol('DOC_SEARCH');

/**
 * PLACEHOLDER: no real search yet, always an empty hit list flagged `stub: true` (never fake hits).
 * TODO(F-21): replace by a DocSearch that calls DocsService.search once Neo4j + local embeddings are live.
 */
@Injectable()
export class StubDocSearch implements DocSearch {
  search(): Promise<DocSearchResult> {
    return Promise.resolve({ hits: [], stub: true });
  }
}

@Injectable()
export class DocsViewService {
  private readonly log = new Logger(DocsViewService.name);

  constructor(
    private readonly docs: DocsService,
    @Inject(DOC_SEARCH) private readonly searcher: DocSearch,
  ) {}

  search(projectId: string, query: string): Promise<DocSearchResult> {
    return this.searcher.search(projectId, query);
  }

  /** Never throws on graph problems: the cause goes to the server log, the caller gets `unavailable`. */
  async decisions(projectId: string): Promise<DecisionsResult> {
    try {
      await this.docs.ensureReady();
      const items = await this.docs.repo.decisions(projectId);
      return { state: items.length ? 'ok' : 'empty', items };
    } catch (e) {
      const detail = e instanceof Error ? e.message : String(e);
      this.log.error(`Entscheidungen nicht ladbar (Projekt ${projectId}): ${detail}`);
      return { state: 'unavailable', items: [] };
    }
  }

  /** Ticket doc entries; like `decisions` it never throws on graph problems. */
  async ticketDocs(projectId: string): Promise<TicketDocsResult> {
    try {
      await this.docs.ensureReady();
      const items = await this.docs.repo.ticketDocs(projectId);
      return { state: items.length ? 'ok' : 'empty', items };
    } catch (e) {
      this.log.error(`Ticket-Doku nicht ladbar (Projekt ${projectId}): ${e instanceof Error ? e.message : String(e)}`);
      return { state: 'unavailable', items: [] };
    }
  }

  async toc(projectId: string, depth?: number) {
    await this.docs.ensureReady();
    return this.docs.toc(projectId, depth);
  }

  expand(projectId: string, id: string) {
    return this.docs.expand(projectId, id);
  }
}
