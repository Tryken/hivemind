import type { ActiveRunInfo } from '@ab/shared/runner';

/** HIVE-200: list of running agent runs in the settings window (view model and actions, no Electron here). */
export const EMPTY_TEXT = 'Keine Läufe auf diesem Rechner.';

export interface AgentRow {
  runId: string;
  ticket: string;
  role: string;
  step: string;
  duration: string;
  /** null without a ticket (e.g. orchestrator) or without a configured server */
  url: string | null;
}

const ROLE: Record<string, string> = {
  planner: 'Planer',
  developer: 'Entwickler',
  reviewer: 'Reviewer',
  designer: 'Designer',
  orchestrator: 'Orchestrator',
};

/** "42 s", "5 min 03 s", "1 h 02 min" */
export function formatDuration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ${String(s % 60).padStart(2, '0')} s`;
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`;
}

/** Browser URL of a ticket: `<server>/p/<PROJECT>/t/<PROJECT-123>`; null if it cannot be built. */
export function ticketUrl(serverUrl: string, ticketKey: string): string | null {
  const m = /^([A-Za-z0-9_]+)-\d+$/.exec(ticketKey);
  if (!m || !serverUrl) return null;
  try {
    const u = new URL(serverUrl);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return `${u.origin}/p/${m[1]}/t/${ticketKey}`;
  } catch {
    return null;
  }
}

export function agentRows(runs: ActiveRunInfo[], now: number, serverUrl: string): AgentRow[] {
  return runs.map((r) => ({
    runId: r.runId,
    ticket: r.ticketKey || '–',
    role: ROLE[r.role] ?? r.role,
    step: r.step,
    duration: formatDuration(now - r.startedAt),
    url: ticketUrl(serverUrl, r.ticketKey),
  }));
}

export interface AgentListDeps {
  runner: { list(): ActiveRunInfo[]; stop(params: unknown): { stopped: boolean } };
  serverUrl: () => string;
  openExternal: (url: string) => Promise<void>;
  now?: () => number;
}

/** Handlers behind the IPC channels; each action touches exactly the run it is given. */
export function agentActions(d: AgentListDeps) {
  return {
    list: (): AgentRow[] => agentRows(d.runner.list(), (d.now ?? Date.now)(), d.serverUrl()),
    stop: (runId: unknown): { stopped: boolean } =>
      typeof runId === 'string' && runId ? d.runner.stop({ runId }) : { stopped: false },
    openTicket: async (ticketKey: unknown): Promise<boolean> => {
      const url = typeof ticketKey === 'string' ? ticketUrl(d.serverUrl(), ticketKey) : null;
      if (!url) return false;
      await d.openExternal(url);
      return true;
    },
  };
}
