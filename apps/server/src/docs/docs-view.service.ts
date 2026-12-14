import { Inject, Injectable, Logger } from '@nestjs/common';
import type { DecisionsResult, DocSearchResult, TicketDocsResult } from '@ab/shared';
import { DocsService } from './docs.service';

/** Search port of the docs view. The controller only knows this interface. */
export interface DocSearch {
  search(projectId: string, query: string): Promise<DocSearchResult>;
}
export const DOC_SEARCH = Symbol('DOC_SEARCH');

/** Placeholder search (tests and setups without a graph): empty hits flagged `stub: true`, never fake hits. */
@Injectable()
export class StubDocSearch implements DocSearch {
  search(): Promise<DocSearchResult> {
    return Promise.resolve({ hits: [], stub: true });
  }
}

/** F-21: the real search for the web docs page, the same vector search the connector's search_docs uses. */
@Injectable()
export class GraphDocSearch implements DocSearch {
  constructor(private readonly docs: DocsService) {}

  async search(projectId: string, query: string): Promise<DocSearchResult> {
    await this.docs.ensureReady();
    return { hits: await this.docs.search(projectId, query), stub: false };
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

  /** `full`: the web page reads the whole section, not the capped agent excerpt. */
  expand(projectId: string, id: string, opts?: { full?: boolean }) {
    return this.docs.expand(projectId, id, opts);
  }
}
