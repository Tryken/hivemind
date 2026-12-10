import { Inject, Injectable } from '@nestjs/common';
import type { DecisionItem, DocSearchResult } from '@ab/shared';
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
  constructor(
    private readonly docs: DocsService,
    @Inject(DOC_SEARCH) private readonly searcher: DocSearch,
  ) {}

  search(projectId: string, query: string): Promise<DocSearchResult> {
    return this.searcher.search(projectId, query);
  }

  decisions(projectId: string): Promise<DecisionItem[]> {
    return this.docs.repo.decisions(projectId);
  }

  expand(projectId: string, id: string) {
    return this.docs.expand(projectId, id);
  }
}
