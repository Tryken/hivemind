import { useQuery } from '@tanstack/react-query';
import type { UsagePreview, UsageReport } from '@ab/shared';
import { api } from './client';

/** HIVE-127 */
export const usageKeys = {
  report: (project: string | undefined, days: number) => ['usage', project ?? 'all', days] as const,
  preview: (ticketKey: string) => ['usage-preview', ticketKey] as const,
};

export const useUsage = (project: string | undefined, days: number) =>
  useQuery({
    queryKey: usageKeys.report(project, days),
    queryFn: () => api<UsageReport>(`/usage?days=${days}${project ? `&project=${encodeURIComponent(project)}` : ''}`),
  });

export const useUsagePreview = (ticketKey: string, enabled = true) =>
  useQuery({
    queryKey: usageKeys.preview(ticketKey),
    queryFn: () => api<UsagePreview>(`/tickets/${ticketKey}/usage-preview`),
    enabled,
  });
