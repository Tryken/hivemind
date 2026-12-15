import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ReleasesOverview } from '@ab/shared';
import { api } from './client';

export const releaseKeys = { overview: ['releases'] as const };

export const releasesApi = {
  overview: () => api<ReleasesOverview>('/releases'),
  createDev: () => api<{ started: true }>('/releases/dev', { method: 'POST', body: { confirm: true } }),
};

/** HIVE-128: polls every 15 s while a release is running. */
export const useReleases = () =>
  useQuery({
    queryKey: releaseKeys.overview,
    queryFn: releasesApi.overview,
    refetchInterval: (q) => (q.state.data?.running && !q.state.data.running.failed ? 15_000 : false),
  });

export const useCreateDevRelease = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: releasesApi.createDev,
    onSuccess: () => qc.invalidateQueries({ queryKey: releaseKeys.overview }),
  });
};
