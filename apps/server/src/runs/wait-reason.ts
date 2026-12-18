import { INBOX_REVIEW_COLUMN_NAME, STUCK_AFTER_MINUTES, type WaitReason } from '@ab/shared';

export interface WaitReasonInput {
  now: number;
  columnName: string;
  /** Role the column starts, null = no agent. */
  triggerRole: string | null;
  isDoneColumn: boolean;
  openBlockers: string[];
  /** HIVE-226: tickets in work/review touching the same files. */
  fileLocks?: string[];
  forced: boolean;
  /** The ticket's queued, running or waiting run (if any). */
  activeRun: {
    status: 'queued' | 'running' | 'waiting';
    state: { type: 'limit_5h' | 'budget_daily' | 'machine_offline' | 'queued'; text: string; until: string | null } | null;
    rank: number | null;
  } | null;
  /** Latest finished run of the ticket. */
  lastRun: { role: string; status: string; at: number } | null;
  /** When the ticket last changed (column move, edit). */
  idleSince: number;
  /** HIVE-180: parked on purpose (project paused, open question/approval, "Wartet auf CI"): never "stuck". */
  parked?: boolean;
}

const WORK_COLUMN = 'in arbeit';

/** HIVE-124: why a ticket waits, from data the server already has. null = nothing to say. */
export function computeWaitReason(i: WaitReasonInput): WaitReason | null {
  if (i.isDoneColumn) return null;
  const run = i.activeRun;
  if (run && run.status !== 'queued') return null;
  const open = i.forced ? [] : i.openBlockers;
  if (open.length)
    return {
      type: 'dependency',
      text: `wartet auf ${open.join(', ')}`,
      detail: 'Der Vorgänger ist noch nicht in „Fertig“.',
      ticketKey: open[0],
    };
  const files = i.forced ? [] : (i.fileLocks ?? []);
  if (files.length)
    return {
      type: 'file_overlap',
      text: `wartet auf ${files.join(', ')} (gleiche Dateien)`,
      detail: 'Das Ticket fasst dieselben Dateien an wie ein Ticket in „In Arbeit“ oder „Review“.',
      ticketKey: files[0],
    };
  if (run) {
    const s = run.state;
    if (!s || (s.type === 'queued' && s.text === 'startet gleich'))
      return { type: 'queued', text: run.rank ? `Warteschlange, Platz ${run.rank}` : 'Warteschlange', rank: run.rank };
    return { type: s.type, text: s.text, until: s.until, rank: run.rank };
  }
  if (i.parked) return null;
  const col = i.columnName.toLowerCase();
  const inWork = col === WORK_COLUMN;
  const since = Math.max(i.idleSince, i.lastRun?.at ?? 0);
  const minutes = Math.floor((i.now - since) / 60_000);
  if (i.triggerRole || inWork) {
    if (minutes >= STUCK_AFTER_MINUTES)
      return {
        type: 'stuck',
        text: `hängt seit ${minutes} Min, kein Lauf`,
        detail: `Kein Lauf, obwohl das Ticket in „${i.columnName}“ liegt.`,
        since: new Date(since).toISOString(),
      };
    if (inWork && !i.triggerRole)
      return { type: 'no_agent', text: 'Spalte hat keinen Agenten', detail: 'Starte einen Agenten von Hand oder verschiebe das Ticket.' };
    return null;
  }
  if (col === INBOX_REVIEW_COLUMN_NAME.toLowerCase() && i.lastRun?.role === 'developer' && i.lastRun.status === 'done')
    return { type: 'handoff_pending', text: 'Entwickler hat abgegeben, Rückgabe nach Review offen' };
  return null;
}
