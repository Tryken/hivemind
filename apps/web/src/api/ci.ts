import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ProjectCi, TicketCi, TicketCiRunInput } from '@ab/shared';
import { api } from './client';

/** HIVE-132: poll only while a run is active (the server caches; this spares the GitHub rate limit). */
export const CI_POLL_MS = 30_000;

export const ciKeys = {
  project: (projectKey: string) => ['ci', 'project', projectKey] as const,
  ticket: (ticketKey: string) => ['ci', 'ticket', ticketKey] as const,
};

export const ciApi = {
  forProject: (projectKey: string) => api<ProjectCi>(`/projects/${projectKey}/ci`),
  forTicket: (ticketKey: string) => api<TicketCi>(`/tickets/${ticketKey}/ci`),
  run: (ticketKey: string, input: TicketCiRunInput) =>
    api<{ started: string }>(`/tickets/${ticketKey}/ci/run`, { method: 'POST', body: input }),
};

export const useProjectCi = (projectKey: string) =>
  useQuery({
    queryKey: ciKeys.project(projectKey),
    queryFn: () => ciApi.forProject(projectKey),
    enabled: !!projectKey,
    refetchInterval: (q) => (Object.values(q.state.data?.tickets ?? {}).some((t) => t.state === 'running') ? CI_POLL_MS : false),
  });

export const useTicketCi = (ticketKey: string, enabled = true) =>
  useQuery({
    enabled,
    queryKey: ciKeys.ticket(ticketKey),
    queryFn: () => ciApi.forTicket(ticketKey),
    refetchInterval: (q) => (q.state.data?.state === 'running' ? CI_POLL_MS : false),
  });

export const useRunCi = (ticketKey: string, projectKey: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: TicketCiRunInput) => ciApi.run(ticketKey, input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ciKeys.ticket(ticketKey) });
      void qc.invalidateQueries({ queryKey: ciKeys.project(projectKey) });
    },
  });
};
