/** HIVE-128: Releases and the changelog built from finished tickets. */

export interface ChangelogTicket {
  key: string;
  title: string;
  type: 'story' | 'bug';
  storyPoints: number | null;
  /** true when the ticket was split into sub-tickets (the sub-tickets are listed instead) */
  umbrella?: boolean;
}

export interface ChangelogEntry {
  key: string;
  title: string;
  storyPoints: number | null;
}

export interface Changelog {
  features: ChangelogEntry[];
  fixes: ChangelogEntry[];
  count: number;
}

/** Pure: groups finished tickets into "Neu" and "Fehlerbehebungen"; umbrella tickets and duplicate keys are left out. */
export function buildChangelog(tickets: ChangelogTicket[]): Changelog {
  const seen = new Set<string>();
  const features: ChangelogEntry[] = [];
  const fixes: ChangelogEntry[] = [];
  for (const t of tickets) {
    if (t.umbrella || seen.has(t.key)) continue;
    seen.add(t.key);
    const entry = { key: t.key, title: t.title, storyPoints: t.storyPoints };
    (t.type === 'bug' ? fixes : features).push(entry);
  }
  return { features, fixes, count: features.length + fixes.length };
}

const line = (e: ChangelogEntry) => `- ${e.key}: ${e.title}${e.storyPoints == null ? '' : ` (${e.storyPoints} Punkte)`}`;

/** Pure: Markdown for the release text; shown by the app in the update window. */
export function changelogMarkdown(c: Changelog): string {
  if (c.count === 0) return 'Keine fertigen Tickets seit dem letzten Release.';
  const parts: string[] = [];
  if (c.features.length) parts.push(['## Neu', ...c.features.map(line)].join('\n'));
  if (c.fixes.length) parts.push(['## Fehlerbehebungen', ...c.fixes.map(line)].join('\n'));
  return parts.join('\n\n');
}

export type ReleaseStepState = 'done' | 'active' | 'pending' | 'failed';

export interface ReleaseStep {
  id: 'built' | 'published' | 'server' | 'app';
  label: string;
  state: ReleaseStepState;
}

export interface ReleaseVersion {
  tag: string;
  date: string | null;
  prerelease: boolean;
  notes: string;
}

export type ReleaseBlock = 'ci_red' | 'ci_running' | 'ci_unknown' | 'not_linked';

export interface ReleasesOverview {
  /** latest published tag, null without any release */
  lastTag: string | null;
  changelog: Changelog;
  markdown: string;
  versions: ReleaseVersion[];
  ci: { state: 'green' | 'red' | 'running' | 'unknown'; reason: string | null };
  /** why the button is disabled; null = may release */
  blocked: { code: ReleaseBlock; reason: string } | null;
  /** a release started from here is in progress (or just failed) */
  running: { steps: ReleaseStep[]; failed: boolean; url: string | null } | null;
}
