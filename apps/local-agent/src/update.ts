/** F-52: the user decides when to update; running agents are never cut off. */
export interface UpdateInfo {
  version: string;
  releaseNotes?: string | { note: string | null }[] | null;
}

export type UpdateDecision = 'prompt' | 'wait-for-agents' | 'ignore';

export function decideUpdate(
  current: string,
  info: UpdateInfo,
  runningAgents: number,
  skippedVersion?: string,
): UpdateDecision {
  if (!isNewer(info.version, current) || info.version === skippedVersion) return 'ignore';
  return runningAgents > 0 ? 'wait-for-agents' : 'prompt';
}

export function isNewer(candidate: string, current: string): boolean {
  const a = parse(candidate);
  const b = parse(current);
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i]! > b[i]!;
  return false;
}

const parse = (v: string) =>
  v
    .replace(/^v/, '')
    .split(/[.-]/)
    .slice(0, 3)
    .map((n) => Number.parseInt(n, 10) || 0);

/** Text for the update dialog: version plus a short, plain changelog. */
export function updateMessage(info: UpdateInfo): { title: string; detail: string } {
  const notes =
    typeof info.releaseNotes === 'string'
      ? info.releaseNotes
      : (info.releaseNotes ?? []).map((n) => n.note ?? '').join('\n');
  const plain = notes
    .replace(/<[^>]+>/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return {
    title: `Hivemind ${info.version} ist verfügbar`,
    detail: plain ? plain.slice(0, 800) : 'Diese Version enthält Verbesserungen und Fehlerbehebungen.',
  };
}
