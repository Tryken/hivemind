import {
  LAGEBILD_LINE_MAX,
  LAGEBILD_STALE_HOURS,
  SITUATION_MANY_RETURNS,
  SITUATION_NO_RUN_GRACE_MINUTES,
  SITUATION_STEP_INACTIVE_MINUTES,
  type SituationDeviation,
  type SituationRow,
  type SituationState,
} from '@ab/shared';

/** HIVE-236b: facts about one open ticket (not "Fertig", not "Backlog"); gathered by SituationService. */
export interface TicketFacts {
  key: string;
  title: string;
  column: string;
  /** Role the column starts, null = no agent. */
  triggerRole: string | null;
  /** Epoch ms of the last movement (edit, column move, run start/end, run step). */
  lastMovementAt: number;
  /** Epoch ms of the last column move/edit. */
  idleSince: number;
  systemTags: string[];
  openQuestion: boolean;
  /** Keys of open predecessors (dependencies, sibling sub-tickets). */
  blockers: string[];
  projectPaused: boolean;
  activeRun: {
    role: string;
    status: 'queued' | 'running' | 'waiting';
    rank: number | null;
    /** Epoch ms of the newest step; null = no step yet. */
    lastStepAt: number | null;
    lastStep: string | null;
    startedAt: number | null;
  } | null;
  lastRun: { status: string } | null;
  /** How often the ticket came back from review to the developer. */
  returns: number;
}

const SHORT_TITLE = 50;

const cut = (s: string, max: number): string => (s.length <= max ? s : `${s.slice(0, Math.max(0, max - 1))}…`);
const hours = (ms: number): number => Math.max(1, Math.floor(ms / 3_600_000));
const has = (tags: string[], tag: string): boolean => tags.some((t) => t.toLowerCase() === tag.toLowerCase());

/** The deviation rules; every rule is independent so one ticket may show several. */
export function deviationsOf(f: TicketFacts, now: number): SituationDeviation[] {
  const out: SituationDeviation[] = [];
  const run = f.activeRun;
  const parked = f.projectPaused || f.systemTags.length > 0 || f.openQuestion;
  if (
    f.triggerRole &&
    !run &&
    !parked &&
    !f.blockers.length &&
    now - f.idleSince >= SITUATION_NO_RUN_GRACE_MINUTES * 60_000
  )
    out.push('agent_column_without_run');
  if (f.openQuestion || has(f.systemTags, 'Rückfrage')) out.push('open_question');
  if (has(f.systemTags, 'Freigabe')) out.push('open_approval');
  if (!run && f.lastRun?.status === 'failed') out.push('failed_run');
  if (run?.status === 'running') {
    const since = run.lastStepAt ?? run.startedAt;
    if (since !== null && now - since >= SITUATION_STEP_INACTIVE_MINUTES * 60_000) out.push('step_stalled');
  }
  if (f.returns >= SITUATION_MANY_RETURNS) out.push('many_returns');
  if (now - f.lastMovementAt >= LAGEBILD_STALE_HOURS * 3_600_000) out.push('no_movement');
  return out;
}

function stateOf(f: TicketFacts, now: number): { state: SituationState; text: string } {
  const run = f.activeRun;
  if (run?.status === 'running')
    return { state: 'running', text: `läuft: ${run.role}${run.lastStep ? `, ${cut(run.lastStep, 40)}` : ''}` };
  if (f.blockers.length) return { state: 'blocked', text: `wartet auf ${f.blockers.join(', ')}` };
  if (run?.status === 'queued') return { state: 'queued', text: `Warteschlange, Rang ${run.rank ?? '?'}` };
  const park = ['Wartet auf CI', 'Rückfrage', 'Freigabe'].find((t) => has(f.systemTags, t));
  if (park) return { state: 'parked', text: `geparkt: ${park}` };
  if (f.openQuestion) return { state: 'parked', text: 'geparkt: Rückfrage' };
  if (run) return { state: 'parked', text: `geparkt: ${run.role} wartet` };
  return { state: 'idle', text: `liegt seit ${hours(now - f.lastMovementAt)} h ohne Lauf` };
}

const LABEL: Record<SituationDeviation, string> = {
  agent_column_without_run: 'Spalte ohne Lauf',
  open_question: 'Rückfrage offen',
  open_approval: 'Freigabe offen',
  failed_run: 'Lauf fehlgeschlagen',
  step_stalled: 'Lauf ohne Schritt',
  many_returns: 'viele Rückgaben',
  no_movement: 'seit 24 h ohne Bewegung',
};

/** One row, one line of at most LAGEBILD_LINE_MAX characters. */
export function situationRow(f: TicketFacts, now: number): SituationRow {
  const { state, text } = stateOf(f, now);
  const deviations = deviationsOf(f, now);
  const flags = deviations.length ? ` ⚠ ${deviations.map((d) => LABEL[d]).join(', ')}` : '';
  const head = `${f.key} ${cut(f.title, SHORT_TITLE)} · ${f.column} · ${text}`;
  // the deviation flags matter most: shorten the head first, never the flags
  const room = LAGEBILD_LINE_MAX - flags.length;
  const line = room >= 20 ? `${cut(head, room)}${flags}` : cut(`${head}${flags}`, LAGEBILD_LINE_MAX);
  return { key: f.key, column: f.column, state, deviations, line };
}
