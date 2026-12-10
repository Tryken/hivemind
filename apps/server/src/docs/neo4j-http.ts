import type { GraphPort, Row } from './doc-graph.repository';

interface TxResponse {
  results?: { columns: string[]; data: { row: unknown[] }[] }[];
  errors?: { code: string; message: string }[];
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
    const res = await this.fetchFn(`${this.baseUrl.replace(/\/$/, '')}/db/${this.database}/tx/commit`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
        authorization: `Basic ${Buffer.from(`${this.user}:${this.password}`).toString('base64')}`,
      },
      body: JSON.stringify({ statements: [{ statement, parameters }] }),
    });
    if (!res.ok) throw new Error(`Neo4j antwortet mit ${res.status}`);
    const body = (await res.json()) as TxResponse;
    if (body.errors?.length) throw new Error(`Neo4j: ${body.errors[0]!.message}`);
    const r = body.results?.[0];
    if (!r) return [];
    return r.data.map((d) => Object.fromEntries(r.columns.map((c, i) => [c, d.row[i]])));
  }
}
