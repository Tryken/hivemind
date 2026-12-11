import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type {
  ActiveRun,
  AgentRun,
  AgentState,
  Answers,
  BoardEvent,
  Comment,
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
  start: (ticketKey: string, role: RunnableRole) =>
    api<{ queued: boolean }>(`/tickets/${ticketKey}/runs`, { method: 'POST', body: { role } }),
  stop: (runId: string) => api<AgentRun>(`/runs/${runId}/stop`, { method: 'POST' }),
  queue: () => api<QueueState>('/queue'),
  active: () => api<ActiveRun[]>('/runs/active'),
  activity: (runId: string, after = 0) => api<RunActivity[]>(`/runs/${runId}/activity${after ? `?after=${after}` : ''}`),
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
export const useRunActivity = (runId: string | undefined) =>
  useQuery({ queryKey: runKeys.activity(runId ?? ''), queryFn: () => runsApi.activity(runId!), enabled: !!runId });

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

/** Log: append new lines once (ids are increasing); the server keeps at most 2000. */
export function appendActivity(list: RunActivity[], entries: RunActivity[]): RunActivity[] {
  const last = list.at(-1)?.id ?? 0;
  const fresh = entries.filter((e) => (e.id ?? 0) > last);
  return fresh.length ? [...list, ...fresh].slice(-2000) : list;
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
    if (list) qc.setQueryData(key, appendActivity(list, event.data.entries));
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
    mutationFn: (role: RunnableRole) => runsApi.start(ticketKey, role),
    onSuccess: (r) => {
      if (!r.queued) toast.error('Für dieses Ticket läuft schon ein Agent');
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
