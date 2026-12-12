import type { TocResult, TopicEntryKind, TopicNode } from '@ab/shared';

/** HIVE-71: mechanical topic assignment (no agent). First matching prefix wins. */
const RULES: [prefix: string, topic: string][] = [
  ['apps/server/', 'Server'],
  ['apps/web/', 'Web'],
  ['apps/local-agent/', 'Lokale App'],
  ['packages/shared/', 'Shared'],
  ['packages/ui/', 'Design'],
  ['design/', 'Design'],
  ['documentation/', 'Dokumentation'],
  ['docs/', 'Projektdoku'],
];
export const GENERAL_TOPIC = 'Allgemein';
export const PROJECT_NODE_ID = 'project:root';

export const slugOf = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}/.]+/gu, '-')
    .replace(/^-|-$/g, '') || 'x';

const norm = (p: string) => p.replace(/\\/g, '/').replace(/^\.?\//, '');

export function topicOfPath(path: string): string | null {
  const p = norm(path);
  return RULES.find(([prefix]) => p.startsWith(prefix))?.[1] ?? null;
}

/** Topic with most matching paths (ties: the one seen first); nothing matches → „Allgemein“. */
export function topicOfPaths(paths: string[]): string {
  const counts = new Map<string, number>();
  for (const p of paths) {
    const t = topicOfPath(p);
    if (t) counts.set(t, (counts.get(t) ?? 0) + 1);
  }
  let best = GENERAL_TOPIC;
  let max = 0;
  for (const [t, n] of counts)
    if (n > max) {
      best = t;
      max = n;
    }
  return best;
}

export const topicId = (topic: string) => `topic:${slugOf(topic)}`;
export const subtopicId = (topic: string, name: string) => `sub:${slugOf(topic)}/${slugOf(name)}`;

export interface PartOfRow {
  id: string;
  kind: string;
  title: string;
  parent: string;
}

/** Walks PART_OF upwards: titles from the topic down to the parent of `id` (project root excluded). */
export function topicPathOf(rows: PartOfRow[], id: string): string[] {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const out: string[] = [];
  const seen = new Set<string>();
  let cur = byId.get(id)?.parent;
  while (cur && cur !== PROJECT_NODE_ID && !seen.has(cur)) {
    seen.add(cur);
    const r = byId.get(cur);
    if (!r) break;
    out.unshift(r.title);
    cur = r.parent;
  }
  return out;
}

/** Builds the tree cut at `depth` (1 = topics only, 2 = + subtopics, 3 = + entries, 4 = nested entries). */
export function buildToc(rows: PartOfRow[], depth: number): TocResult {
  const kids = new Map<string, PartOfRow[]>();
  for (const r of rows) kids.set(r.parent, [...(kids.get(r.parent) ?? []), r]);
  const build = (r: PartOfRow, level: number): TopicNode => {
    const sub = kids.get(r.id) ?? [];
    const isTopic = r.id.startsWith('topic:');
    const isSub = r.id.startsWith('sub:');
    const children = sub.map((c) => build(c, level + 1));
    const count = children.reduce((n, c) => n + c.count, isTopic || isSub ? 0 : 1);
    const node: TopicNode = {
      id: r.id,
      type: isTopic ? 'topic' : isSub ? 'subtopic' : 'entry',
      title: r.title,
      count,
      children: level < depth ? children.filter((c) => c.count > 0) : [],
    };
    if (!isTopic && !isSub) node.entryKind = r.kind as TopicEntryKind;
    return node;
  };
  const byTitle = (a: TopicNode, b: TopicNode) => a.title.localeCompare(b.title, 'de');
  const topics = (kids.get(PROJECT_NODE_ID) ?? [])
    .map((r) => build(r, 1))
    .filter((t) => t.count > 0)
    .sort(byTitle);
  const sortSubs = (n: TopicNode) => {
    if (n.type === 'topic') n.children.sort(byTitle);
  };
  topics.forEach(sortSubs);
  return { depth, total: topics.reduce((n, t) => n + t.count, 0), topics };
}
