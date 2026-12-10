import { Module } from '@nestjs/common';
import { BoardModule } from '../board/board.module';
import { CONFIG, type AppConfig } from '../config';
import { GRAPH, type GraphPort } from './doc-graph.repository';
import { DocsController } from './docs.controller';
import { DocsService } from './docs.service';
import { DOC_SEARCH, DocsViewService, StubDocSearch } from './docs-view.service';
import { EMBEDDER, HashEmbedder } from './embedder';
import { Neo4jHttp } from './neo4j-http';

const unavailable: GraphPort = {
  run: () => Promise.reject(new Error('Doc-Graph ist nicht konfiguriert (NEO4J_PASSWORD fehlt)')),
};

@Module({
  imports: [BoardModule],
  controllers: [DocsController],
  providers: [
    DocsService,
    DocsViewService,
    // TODO(F-21): swap the stub for the real graph search.
    { provide: DOC_SEARCH, useClass: StubDocSearch },
    { provide: EMBEDDER, useFactory: () => new HashEmbedder() },
    {
      provide: GRAPH,
      inject: [CONFIG],
      useFactory: (c: AppConfig): GraphPort =>
        c.neo4j ? new Neo4jHttp(c.neo4j.url, c.neo4j.user, c.neo4j.password) : unavailable,
    },
  ],
  exports: [DocsService],
})
export class DocsModule {}
