/** HIVE-58: builds the doc entry of a finished ticket from existing texts, without an LLM. */
export interface TicketDocInput {
  key: string;
  title: string;
  description: string;
  affectedFiles: string[];
  comments: { authorRole: string; body: string }[];
}
export interface TicketDoc {
  title: string;
  summary: string;
  text: string;
  featureIds: string[];
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Text under the "## Ziel" heading, else the first paragraph. */
function goalOf(description: string): string {
  const m = /^#{1,6}\s*Ziel\s*$/im.exec(description);
  if (m) {
    const rest = description.slice(m.index + m[0].length);
    const next = /^#{1,6}\s/m.exec(rest);
    const body = (next ? rest.slice(0, next.index) : rest).trim();
    if (body) return body;
  }
  return description.split(/\n\s*\n/).find((p) => p.trim() && !p.trim().startsWith('#'))?.trim() ?? '';
}

/** Checked items `- [x] text`. */
function doneCriteria(description: string): string[] {
  return [...description.matchAll(/^\s*[-*]\s*\[[xX]\]\s*(.+)$/gm)].map((m) => m[1]!.trim());
}

const lastBy = (c: TicketDocInput['comments'], role: string) => [...c].reverse().find((x) => x.authorRole === role)?.body.trim();

export function buildTicketDoc(t: TicketDocInput): TicketDoc {
  const goal = goalOf(t.description);
  const criteria = doneCriteria(t.description);
  const dev = lastBy(t.comments, 'developer');
  const rev = lastBy(t.comments, 'reviewer');
  const featureIds = [
    ...new Set([t.description, ...t.comments.map((c) => c.body)].flatMap((s) => s.match(/\bF-\d+\b/g) ?? [])),
  ].sort();
  const parts = [`# ${t.key}: ${t.title}`];
  if (goal) parts.push(`## Ziel\n${goal}`);
  if (criteria.length) parts.push(`## Umgesetzt\n${criteria.map((c) => `- ${c}`).join('\n')}`);
  if (dev) parts.push(`## Entwickler\n${clip(dev, 1500)}`);
  if (rev) parts.push(`## Reviewer\n${clip(rev, 1500)}`);
  if (t.affectedFiles.length) parts.push(`## Betroffene Dateien\n${t.affectedFiles.map((f) => `- ${f}`).join('\n')}`);
  if (featureIds.length) parts.push(`## Features\n${featureIds.join(', ')}`);
  return {
    title: `${t.key}: ${t.title}`,
    summary: clip((goal || dev || t.title).replace(/\s+/g, ' '), 300),
    text: parts.join('\n\n'),
    featureIds,
  };
}
