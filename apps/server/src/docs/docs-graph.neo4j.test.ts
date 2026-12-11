import { describe, expect, it } from 'vitest';
import { DocsService } from './docs.service';
import { HashEmbedder } from './embedder';
import { Neo4jHttp } from './neo4j-http';

/**
 * Runs against a real Neo4j 5 (HIVE-20). Skipped in `pnpm test`; run it with `pnpm --filter @ab/server test:neo4j`
 * (starts a throwaway container, needs Docker) or point NEO4J_TEST_URL/NEO4J_TEST_PASSWORD at a disposable instance.
 */
const url = process.env.NEO4J_TEST_URL;
const password = process.env.NEO4J_TEST_PASSWORD ?? '';

describe.skipIf(!url)('doc graph against real Neo4j 5', () => {
  const project = `hive20-${Date.now()}`;
  const graph = () => new Neo4jHttp(url!, process.env.NEO4J_TEST_USER ?? 'neo4j', password);

  it('ensureSchema is idempotent and decisions() runs, empty then filled', async () => {
    const svc = new DocsService(graph(), new HashEmbedder());
    await svc.ensureReady();
    await svc.repo.ensureSchema(); // second run: IF NOT EXISTS
    expect(await svc.repo.decisions(project)).toEqual([]);

    await svc.recordDecision(project, 'HIVE-20', {
      title: 'Graph-Fehler sichtbar machen',
      summary: 'Zustand unavailable statt Rohfehler',
      affects: ['Docs'],
      fundamental: false,
      symbols: [{ path: 'apps/server/src/docs/neo4j-http.ts', symbol: 'Neo4jHttp' }, { path: 'a.ts' }],
    });
    const items = await svc.repo.decisions(project);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ title: 'Graph-Fehler sichtbar machen', ticketKey: 'HIVE-20' });
    expect(items[0]!.symbols).toEqual(
      expect.arrayContaining([{ path: 'apps/server/src/docs/neo4j-http.ts', symbol: 'Neo4jHttp' }, { path: 'a.ts' }]),
    );
    // another project stays isolated
    expect(await svc.repo.decisions(`${project}-other`)).toEqual([]);
  });

  it('wrong credentials surface as a GraphError without the password', async () => {
    const bad = new Neo4jHttp(url!, 'neo4j', 'falsches-passwort');
    const err = (await bad.run('RETURN 1', {}).catch((e: unknown) => e)) as Error;
    expect(err.message).toMatch(/HTTP 401|Unauthorized/);
    expect(err.message).not.toContain('falsches-passwort');
  });
});
