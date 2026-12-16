import { useRef } from 'react';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type {
  ActiveRun,
  AgentRun,
  AgentState,
  Answers,
  BoardEvent,
  Comment,
  DailyBudgetAction,
  QueueState,
  RunActivity,
  RunnableRole,
} from '@ab/shared';
import { api } from './client';
import { keys } from './board';
import { toast } from '../ui/toast';

/** Keys carry the ids live events use, so a run event finds its lists without a lookup. */
export const runKeys = {
  project: (projectId: string, projectKey: string) => ['runs', 'project', projectId, projectKey] as const,
  ticket: (ticketId: string, ticketKey: string) => ['runs', 'ticket', ticketId, ticketKey] as const,
  queue: ['queue'] as const,
  /** HIVE-24 */
  active: ['runs', 'active'] as const,
  activity: (runId: string) => ['run-activity', runId] as const,
};

export const runsApi = {
  forProject: (projectKey: string) => api<AgentRun[]>(`/projects/${projectKey}/runs`),
  forTicket: (ticketKey: string) => api<AgentRun[]>(`/tickets/${ticketKey}/runs`),
  start: (ticketKey: string, role: RunnableRole, force?: boolean) =>
    api<{ queued: boolean; message?: string }>(`/tickets/${ticketKey}/runs`, {
      method: 'POST',
      body: force ? { role, force: true } : { role },
    }),
  stop: (runId: string) => api<AgentRun>(`/runs/${runId}/stop`, { method: 'POST' }),
  pauseAll: (projectKey: string) => api<{ paused: true; stopped: number }>(`/projects/${projectKey}/pause-all`, { method: 'POST' }),
  resumeAll: (projectKey: string) => api<{ paused: false; resumed: number }>(`/projects/${projectKey}/resume-all`, { method: 'POST' }),
  queue: () => api<QueueState>('/queue'),
  /** HIVE-65: `null` switches the weekly budget for agents off */
  setWeeklyBudget: (percent: number | null) =>
    api<QueueState>('/queue/weekly-budget', { method: 'PUT', body: { percent } }),
  /** HIVE-65: override the daily budget (today only, or switch the feature off/on) */
  dailyBudget: (body: DailyBudgetAction) => api<QueueState>('/queue/daily-budget', { method: 'PUT', body }),
  active: () => api<ActiveRun[]>('/runs/active'),
  activity: (runId: string, q: { after?: number; before?: number; limit?: number } = {}) => {
    const qs = Object.entries(q)
      .filter(([, v]) => v !== undefined)
      .map(([k, v]) => `${k}=${v}`)
      .join('&');
    return api<RunActivity[]>(`/runs/${runId}/activity${qs ? `?${qs}` : ''}`);
  },
  answer: (ticketKey: string, commentId: string, answers: Answers) =>
    api<Comment>(`/tickets/${ticketKey}/comments/${commentId}/answers`, { method: 'POST', body: { answers } }),
};

export const useProjectRuns = (projectId: string, projectKey: string) =>
  useQuery({
    queryKey: runKeys.project(projectId, projectKey),
    queryFn: () => runsApi.forProject(projectKey),
    enabled: !!projectId,
  });
export const useTicketRuns = (ticketId: string, ticketKey: string) =>
  useQuery({ queryKey: runKeys.ticket(ticketId, ticketKey), queryFn: () => runsApi.forTicket(ticketKey) });
export const useQueue = () => useQuery({ queryKey: runKeys.queue, queryFn: runsApi.queue });
export const useActiveRuns = () => useQuery({ queryKey: runKeys.active, queryFn: runsApi.active });
/** HIVE-52: at most this many lines of one run live in the browser; older/newer ones are fetched on scroll. */
export const ACTIVITY_MAX = 500;
const ACTIVITY_PAGE = 100;

/** `atStart`: the oldest line is loaded. `detached`: newest lines were dropped, so live lines must not be appended. */
export interface ActivityWindow {
  atStart: boolean;
  detached: boolean;
}
const EMPTY_WINDOW: ActivityWindow = { atStart: false, detached: false };
const windowKey = (runId: string) => ['run-activity-window', runId] as const;

export const useRunActivity = (runId: string | undefined) => {
  const qc = useQueryClient();
  return useQuery({
    queryKey: runKeys.activity(runId ?? ''),
    queryFn: async () => {
      const list = await runsApi.activity(runId!, { before: 0, limit: ACTIVITY_MAX });
      qc.setQueryData<ActivityWindow>(windowKey(runId!), { atStart: list.length < ACTIVITY_MAX, detached: false });
      return list;
    },
    enabled: !!runId,
  });
};

/** Paging of the log window: older lines on scroll up, newer ones again after scrolling back down. */
export function useActivityPaging(runId: string) {
  const qc = useQueryClient();
  const win = useQuery({ queryKey: windowKey(runId), queryFn: () => EMPTY_WINDOW, initialData: EMPTY_WINDOW, staleTime: Infinity });
  const busy = useRef(false);
  const run = async (fn: (list: RunActivity[], w: ActivityWindow) => Promise<void>) => {
    const list = qc.getQueryData<RunActivity[]>(runKeys.activity(runId));
    if (!list?.length || busy.current) return;
    busy.current = true;
    try {
      await fn(list, qc.getQueryData<ActivityWindow>(windowKey(runId)) ?? EMPTY_WINDOW);
    } catch {
      /* the next scroll tries again */
    } finally {
      busy.current = false;
    }
  };
  return {
    window: win.data,
    loadOlder: () =>
      run(async (list, w) => {
        if (w.atStart) return;
        const older = await runsApi.activity(runId, { before: list[0]!.id ?? 0, limit: ACTIVITY_PAGE });
        const next = prependActivity(list, older);
        qc.setQueryData(runKeys.activity(runId), next.list);
        qc.setQueryData<ActivityWindow>(windowKey(runId), {
          atStart: older.length < ACTIVITY_PAGE,
          detached: w.detached || next.cut,
        });
      }),
    loadNewer: () =>
      run(async (list, w) => {
        if (!w.detached) return;
        const newer = await runsApi.activity(runId, { after: list.at(-1)?.id ?? 0, limit: ACTIVITY_PAGE });
        qc.setQueryData(runKeys.activity(runId), appendActivity(list, newer));
        qc.setQueryData<ActivityWindow>(windowKey(runId), { ...w, detached: newer.length >= ACTIVITY_PAGE });
      }),
  };
}

/** Older lines in front; if that exceeds the cap, the newest ones fall off (`cut`). */
export function prependActivity(list: RunActivity[], older: RunActivity[]): { list: RunActivity[]; cut: boolean } {
  const first = list[0]?.id ?? 0;
  const merged = [...older.filter((e) => (e.id ?? 0) < first), ...list];
  return merged.length > ACTIVITY_MAX
    ? { list: merged.slice(0, ACTIVITY_MAX), cut: true }
    : { list: merged, cut: false };
}

/** Tokens of a run: final totals plus what the running attempt used so far (new vs. cache). */
export function runTokens(run: AgentRun): { fresh: number; cache: number } {
  const live = run.live;
  return {
    fresh: run.inputTokens + run.outputTokens + (live ? live.inputTokens + live.outputTokens : 0),
    cache: run.cacheTokens + (live?.cacheTokens ?? 0),
  };
}

/** Overview: replace a known run; a run that ended drops out; an unknown active one needs its ticket data. */
export function patchActiveRuns(list: ActiveRun[], run: AgentRun): { list: ActiveRun[]; unknown: boolean } {
  const active = ['queued', 'running', 'waiting'].includes(run.status);
  const known = list.some((r) => r.id === run.id);
  if (!known) return { list, unknown: active };
  return {
    list: active ? list.map((r) => (r.id === run.id ? { ...r, ...run } : r)) : list.filter((r) => r.id !== run.id),
    unknown: false,
  };
}

/** Log: append new lines once (ids are increasing); the browser keeps at most ACTIVITY_MAX (the newest). */
export function appendActivity(list: RunActivity[], entries: RunActivity[]): RunActivity[] {
  const last = list.at(-1)?.id ?? 0;
  const fresh = entries.filter((e) => (e.id ?? 0) > last);
  return fresh.length ? [...list, ...fresh].slice(-ACTIVITY_MAX) : list;
}

/** Card and panel status from the run (F-13). */
export function runState(run: AgentRun | undefined): AgentState | null {
  if (!run) return null;
  const map: Record<AgentRun['status'], AgentState> = {
    queued: 'idle',
    running: 'working',
    waiting: 'waiting',
    done: 'done',
    failed: 'error',
    stopped: 'paused',
  };
  return map[run.status];
}

/** Board: latest active run per ticket; finished runs drop out. */
export function patchProjectRuns(list: AgentRun[], run: AgentRun): AgentRun[] {
  const rest = list.filter((r) => r.ticketId !== run.ticketId);
  return ['queued', 'running', 'waiting'].includes(run.status) ? [...rest, run] : rest;
}

/** Ticket panel: newest first, replace by id. */
export function patchTicketRuns(list: AgentRun[], run: AgentRun): AgentRun[] {
  return list.some((r) => r.id === run.id) ? list.map((r) => (r.id === run.id ? run : r)) : [run, ...list];
}

export function applyRunEvent(qc: QueryClient, event: BoardEvent): void {
  if (event.name === 'queue.changed') {
    qc.setQueryData(runKeys.queue, event.data);
    return;
  }
  if (event.name === 'run.activity') {
    const key = runKeys.activity(event.data.runId);
    const list = qc.getQueryData<RunActivity[]>(key);
    // scrolled away from the end (newest lines dropped): appending would leave a gap, paging catches up later
    if (list && !qc.getQueryData<ActivityWindow>(windowKey(event.data.runId))?.detached)
      qc.setQueryData(key, appendActivity(list, event.data.entries));
    return;
  }
  if (event.name !== 'run.upserted') return;
  const run = event.data;
  const overview = qc.getQueryData<ActiveRun[]>(runKeys.active);
  if (overview) {
    const next = patchActiveRuns(overview, run);
    if (next.unknown) void qc.invalidateQueries({ queryKey: runKeys.active });
    else qc.setQueryData(runKeys.active, next.list);
  }
  for (const [key, list] of qc.getQueriesData<AgentRun[]>({ queryKey: ['runs', 'project', run.projectId] }))
    if (list) qc.setQueryData(key, patchProjectRuns(list, run));
  if (!run.ticketId) return;
  for (const [key, list] of qc.getQueriesData<AgentRun[]>({ queryKey: ['runs', 'ticket', run.ticketId] }))
    if (list) qc.setQueryData(key, patchTicketRuns(list, run));
}

export function useStartRun(ticketKey: string) {
  return useMutation({
    /** HIVE-31: `force` overrides the dependency lock once ("Trotzdem starten") */
    mutationFn: (v: RunnableRole | { role: RunnableRole; force: boolean }) =>
      typeof v === 'string' ? runsApi.start(ticketKey, v) : runsApi.start(ticketKey, v.role, v.force),
    onSuccess: (r) => {
      if (!r.queued) toast.error(r.message ?? 'Für dieses Ticket läuft schon ein Agent');
    },
    onError: (e) => toast.error('Agent nicht gestartet', e instanceof Error ? e.message : undefined),
  });
}

export function useStopRun() {
  return useMutation({
    mutationFn: runsApi.stop,
    onError: (e) => toast.error('Agent nicht gestoppt', e instanceof Error ? e.message : undefined),
  });
}

/** HIVE-59: "Alle anhalten" / "Fortsetzen" of one project; the project event updates the board. */
export function usePauseAll(projectKey: string) {
  const qc = useQueryClient();
  const done = () => void qc.invalidateQueries({ queryKey: ['runs'] });
  return {
    pause: useMutation({
      mutationFn: () => runsApi.pauseAll(projectKey),
      onSuccess: (r) => {
        toast.undo(
          'Agenten angehalten',
          () => void runsApi.resumeAll(projectKey).then(done, (e) => toast.error('Nicht fortgesetzt', e instanceof Error ? e.message : undefined)),
          `${r.stopped} Lauf/Läufe gestoppt, Zwischenstand gesichert.`,
        );
        done();
      },
      onError: (e) => toast.error('Agenten nicht angehalten', e instanceof Error ? e.message : undefined),
    }),
    resume: useMutation({
      mutationFn: () => runsApi.resumeAll(projectKey),
      onSuccess: (r) => {
        toast.success('Agenten setzen fort', `${r.resumed} Lauf/Läufe wieder eingereiht.`);
        done();
      },
      onError: (e) => toast.error('Nicht fortgesetzt', e instanceof Error ? e.message : undefined),
    }),
  };
}

export function useAnswer(ticketKey: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ commentId, answers }: { commentId: string; answers: Answers }) =>
      runsApi.answer(ticketKey, commentId, answers),
    onSuccess: () => {
      toast.success('Antwort gesendet', 'Das Ticket geht zurück an den Agenten.');
      void qc.invalidateQueries({ queryKey: keys.ticket(ticketKey) });
    },
    onError: (e) => toast.error('Antwort nicht gesendet', e instanceof Error ? e.message : undefined),
  });
}
