import { useQuery } from '@tanstack/react-query';
import type { StuckItem, WaitReason, WaitReasons } from '@ab/shared';
import { api } from './client';

/** HIVE-124: "stuck" depends on the clock, so the lists are refreshed regularly besides live events. */
const REFRESH_MS = 30_000;

export const waitKeys = {
  project: (projectKey: string) => ['wait-reasons', 'project', projectKey] as const,
  ticket: (ticketKey: string) => ['wait-reasons', 'ticket', ticketKey] as const,
  stuck: ['wait-reasons', 'stuck'] as const,
};

export const waitApi = {
  forProject: (projectKey: string) => api<WaitReasons>(`/projects/${projectKey}/wait-reasons`),
  forTicket: async (ticketKey: string) =>
    (await api<{ reason: WaitReason | null }>(`/tickets/${ticketKey}/wait-reason`)).reason,
  stuck: () => api<StuckItem[]>('/inbox/stuck'),
};

export const useProjectWaitReasons = (projectKey: string) =>
  useQuery({
    queryKey: waitKeys.project(projectKey),
    queryFn: () => waitApi.forProject(projectKey),
    enabled: !!projectKey,
    refetchInterval: REFRESH_MS,
  });

export const useTicketWaitReason = (ticketKey: string) =>
  useQuery({ queryKey: waitKeys.ticket(ticketKey), queryFn: () => waitApi.forTicket(ticketKey), refetchInterval: REFRESH_MS });

export const useStuckTickets = () =>
  useQuery({ queryKey: waitKeys.stuck, queryFn: waitApi.stuck, refetchInterval: REFRESH_MS });
