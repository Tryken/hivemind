/** HIVE-213: permission levels per area, mapped onto the tool list of the agent (permissions.tools). */
export type Level = 'off' | 'read' | 'write' | 'full';

export const LEVEL_LABEL: Record<Level, string> = { off: 'Aus', read: 'Lesen', write: 'Ändern', full: 'Voll' };

export interface Area {
  id: string;
  label: string;
  /** tools granted per level (cumulative sets, listed explicitly) */
  levels: Partial<Record<Level, string[]>>;
}

export const AREAS: Area[] = [
  {
    id: 'files',
    label: 'Dateien',
    levels: {
      off: [],
      read: ['Read', 'Glob', 'Grep'],
      write: ['Read', 'Glob', 'Grep', 'Edit', 'Write'],
      full: ['Read', 'Glob', 'Grep', 'Edit', 'Write', 'NotebookEdit'],
    },
  },
  { id: 'shell', label: 'Shell', levels: { off: [], full: ['Bash'] } },
  { id: 'web', label: 'Web', levels: { off: [], read: ['WebFetch', 'WebSearch'] } },
];

export type Levels = Record<string, Level>;

const same = (a: string[], b: string[]) => a.length === b.length && a.every((t) => b.includes(t));

/** Highest level whose tool set is fully contained in `tools` (ignores tools of other areas). */
export function levelsOf(tools: string[]): Levels {
  const out: Levels = {};
  for (const a of AREAS) {
    const own = Object.values(a.levels).flat();
    const mine = tools.filter((t) => own.includes(t));
    const hit = (Object.entries(a.levels) as [Level, string[]][]).find(([, set]) => same(set, mine));
    out[a.id] = hit ? hit[0] : 'off';
  }
  return out;
}

/** True when the tools are exactly what the levels express (no unknown tools, no odd partial sets). */
export function isExact(tools: string[]): boolean {
  return same(toolsOf(levelsOf(tools)), tools);
}

export const toolsOf = (levels: Levels): string[] =>
  AREAS.flatMap((a) => a.levels[levels[a.id] ?? 'off'] ?? []);

export const TEMPLATES: { id: string; label: string; levels: Levels }[] = [
  { id: 'readonly', label: 'Nur lesen', levels: { files: 'read', shell: 'off', web: 'read' } },
  { id: 'editor', label: 'Bearbeiter', levels: { files: 'write', shell: 'off', web: 'read' } },
  { id: 'full', label: 'Voll', levels: { files: 'full', shell: 'full', web: 'read' } },
];

/** Template id matching the tools, or 'custom'. */
export function templateOf(tools: string[]): string {
  if (!isExact(tools)) return 'custom';
  const l = levelsOf(tools);
  return TEMPLATES.find((t) => AREAS.every((a) => t.levels[a.id] === l[a.id]))?.id ?? 'custom';
}
