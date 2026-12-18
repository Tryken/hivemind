import type { LibraryAgent, UpdateLibraryAgentInput } from '@ab/shared';

export interface DiffLine {
  kind: 'same' | 'add' | 'del';
  text: string;
}
export interface FieldDiff {
  field: string;
  lines: DiffLine[];
}

type Cfg = Pick<LibraryAgent, 'name' | 'basePrompt' | 'modelRule' | 'permissions' | 'runLocation' | 'slotReserve' | 'slotMax'>;

const split = (s: string): string[] => (s === '' ? [] : s.split('\n'));

/** The agent configuration as labelled text lines (one entry per field). */
export function configFields(c: Cfg): Record<string, string[]> {
  return {
    Name: [c.name],
    Prompt: split(c.basePrompt),
    Modell: [c.modelRule.model],
    Werkzeuge: [...c.permissions.tools],
    Befehle: [...c.permissions.commands],
    'Maximale Schritte': [String(c.permissions.maxTurns)],
    'Läuft auf': [c.runLocation === 'server' ? 'Server' : 'Rechner'],
    'Reservierte Plätze': [String(c.slotReserve)],
    'Maximale Plätze': [c.slotMax === null ? 'unbegrenzt' : String(c.slotMax)],
  };
}

/** Applies a patch to a configuration (what the server does on confirm). */
export function applyPatch(c: Cfg, patch: UpdateLibraryAgentInput): Cfg {
  return {
    ...c,
    ...patch,
    modelRule: patch.modelRule ?? c.modelRule,
    permissions: patch.permissions ?? c.permissions,
    slotMax: patch.slotMax === undefined ? c.slotMax : patch.slotMax,
  } as Cfg;
}

/** Line diff via longest common subsequence. */
export function diffLines(before: string[], after: string[]): DiffLine[] {
  const n = before.length;
  const m = after.length;
  const t: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      t[i]![j] = before[i] === after[j] ? t[i + 1]![j + 1]! + 1 : Math.max(t[i + 1]![j]!, t[i]![j + 1]!);
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (before[i] === after[j]) {
      out.push({ kind: 'same', text: before[i]! });
      i++;
      j++;
    } else if (t[i + 1]![j]! >= t[i]![j + 1]!) out.push({ kind: 'del', text: before[i++]! });
    else out.push({ kind: 'add', text: after[j++]! });
  }
  while (i < n) out.push({ kind: 'del', text: before[i++]! });
  while (j < m) out.push({ kind: 'add', text: after[j++]! });
  return out;
}

/** Only fields that differ appear. */
export function diffConfigs(before: Cfg, after: Cfg): FieldDiff[] {
  const a = configFields(before);
  const b = configFields(after);
  return Object.keys(a).flatMap((field) => {
    const lines = diffLines(a[field]!, b[field]!);
    return lines.some((l) => l.kind !== 'same') ? [{ field, lines }] : [];
  });
}

export const diffStats = (d: FieldDiff[]): { fields: number; add: number; del: number } => ({
  fields: d.length,
  add: d.reduce((s, f) => s + f.lines.filter((l) => l.kind === 'add').length, 0),
  del: d.reduce((s, f) => s + f.lines.filter((l) => l.kind === 'del').length, 0),
});
