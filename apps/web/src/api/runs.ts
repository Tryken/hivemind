import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type { AgentRun, AgentState, Answers, BoardEvent, Comment, QueueState, RunnableRole } from '@ab/shared';
import { api } from './client';
import { keys } from './board';
import { toast } from '../ui/toast';

/** Keys carry the ids live events use, so a run event finds its lists without a lookup. */
export const runKeys = {
  project: (projectId: string, projectKey: string) => ['runs', 'project', projectId, projectKey] as const,
  ticket: (ticketId: string, ticketKey: string) => ['runs', 'ticket', ticketId, ticketKey] as const,
  queue: ['queue'] as const,
};

export const runsApi = {
  forProject: (projectKey: string) => api<AgentRun[]>(`/projects/${projectKey}/runs`),
  forTicket: (ticketKey: string) => api<AgentRun[]>(`/tickets/${ticketKey}/runs`),
  start: (ticketKey: string, role: RunnableRole) =>
    api<{ queued: boolean }>(`/tickets/${ticketKey}/runs`, { method: 'POST', body: { role } }),
  stop: (runId: string) => api<AgentRun>(`/runs/${runId}/stop`, { method: 'POST' }),
  queue: () => api<QueueState>('/queue'),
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
  if (event.name !== 'run.upserted') return;
  const run = event.data;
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
