import type { GraphPort, Row } from './doc-graph.repository';

interface N {
  kind: string;
  projectId: string;
  uid: string;
  props: Row;
}
interface E {
  type: string;
  projectId: string;
  from: string;
  to: string;
}

/** In-memory stand-in for Neo4j that understands exactly the statements of DocGraphRepository. */
export class FakeGraph implements GraphPort {
  nodes: N[] = [];
  edges: E[] = [];
  statements: string[] = [];

  async run(statement: string, p: Row): Promise<Row[]> {
    this.statements.push(statement);
    const pid = p.projectId as string;
    const mine = this.nodes.filter((n) => n.projectId === pid);
    if (statement.startsWith('CREATE')) return [];
    if (statement.startsWith('MERGE (n:')) {
      const kind = /MERGE \(n:(\w+)/.exec(statement)![1]!;
      const ex = this.nodes.find((n) => n.uid === p.uid && n.projectId === pid);
      if (ex) Object.assign(ex.props, p.props);
      else this.nodes.push({ kind, projectId: pid, uid: p.uid as string, props: { ...(p.props as Row) } });
      return [];
    }
    if (statement.startsWith('MATCH (a')) {
      const type = /\[r:(\w+)/.exec(statement)![1]!;
      const ok = mine.some((n) => n.uid === p.from) && mine.some((n) => n.uid === p.to);
      if (ok && !this.edges.some((e) => e.type === type && e.from === p.from && e.to === p.to && e.projectId === pid))
        this.edges.push({ type, projectId: pid, from: p.from as string, to: p.to as string });
      return [];
    }
    if (statement.includes('DETACH DELETE')) {
      const gone = mine.filter((n) => n.kind === 'DocSection' && n.props.path === p.path).map((n) => n.uid);
      this.nodes = this.nodes.filter((n) => !(n.projectId === pid && gone.includes(n.uid)));
      this.edges = this.edges.filter((e) => !gone.includes(e.from) && !gone.includes(e.to));
      return [];
    }
    const row = (n: N): Row => ({ ...n.props, kind: n.kind });
    if (statement.includes('p.id AS parent')) {
      const out: Row[] = [];
      for (const e of this.edges.filter((x) => x.type === 'PART_OF' && x.projectId === pid)) {
        const c = mine.find((x) => x.uid === e.from);
        const par = mine.find((x) => x.uid === e.to);
        if (c && par) out.push({ ...row(c), parent: par.props.id });
      }
      return out.sort((a, b) => String(a.id).localeCompare(String(b.id)));
    }
    if (statement.includes('startNode')) {
      const out: Row[] = [];
      for (const e of this.edges.filter((x) => x.projectId === pid)) {
        const other = e.from === p.uid ? e.to : e.to === p.uid ? e.from : null;
        const n = other && mine.find((x) => x.uid === other);
        if (n) out.push({ ...row(n), relation: e.type, out: e.from === p.uid });
      }
      return out.slice(0, p.limit as number);
    }
    if (statement.includes("t.text <> ''")) return mine.filter((n) => n.kind === 'Ticket' && n.props.text).map(row);
    if (statement.includes('embedding IS NOT NULL')) return mine.filter((n) => n.props.embedding).map(row);
    return mine.filter((n) => n.uid === p.uid).map(row);
  }
}
