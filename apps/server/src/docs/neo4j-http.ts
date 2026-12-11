import type { GraphPort, Row } from './doc-graph.repository';

interface TxResponse {
  results?: { columns: string[]; data: { row: unknown[] }[] }[];
  errors?: { code: string; message: string }[];
}

/** Graph call failed. `detail` never contains the password (status / Neo4j code + message only). */
export class GraphError extends Error {
  constructor(
    readonly detail: string,
    readonly status?: number,
  ) {
    super(detail);
    this.name = 'GraphError';
  }
}

/**
 * Neo4j over its transactional HTTP endpoint (port 7474): no extra driver dependency.
 * The password only goes into the Authorization header and never into logs or error messages.
 */
export class Neo4jHttp implements GraphPort {
  constructor(
    private readonly baseUrl: string,
    private readonly user: string,
    private readonly password: string,
    private readonly fetchFn: typeof fetch = fetch,
    private readonly database = 'neo4j',
  ) {}

  async run(statement: string, parameters: Row): Promise<Row[]> {
    let res: Response;
    try {
      res = await this.fetchFn(`${this.baseUrl.replace(/\/$/, '')}/db/${this.database}/tx/commit`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json',
          authorization: `Basic ${Buffer.from(`${this.user}:${this.password}`).toString('base64')}`,
        },
        body: JSON.stringify({ statements: [{ statement, parameters }] }),
      });
    } catch (e) {
      const cause = (e as { cause?: { code?: string } }).cause?.code;
      throw new GraphError(`Neo4j nicht erreichbar${cause ? ` (${cause})` : ''}`);
    }
    if (!res.ok) throw new GraphError(`Neo4j antwortet mit HTTP ${res.status}`, res.status);
    const body = (await res.json()) as TxResponse;
    if (body.errors?.length) {
      const e = body.errors[0]!;
      throw new GraphError(`Neo4j ${e.code}: ${e.message}`, res.status);
    }
    const r = body.results?.[0];
    if (!r) return [];
    return r.data.map((d) => Object.fromEntries(r.columns.map((c, i) => [c, d.row[i]])));
  }
}
