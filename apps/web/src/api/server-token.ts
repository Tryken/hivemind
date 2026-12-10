import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { ClaudeTokenStatus } from '@ab/shared';
import { api } from './client';

export const tokenKeys = { status: ['server', 'claude-token'] as const };

/** F-16: the token itself is write-only; the API only says whether one is stored and since when. */
export const serverTokenApi = {
  status: () => api<ClaudeTokenStatus>('/server/claude-token'),
  set: (token: string) => api<ClaudeTokenStatus>('/server/claude-token', { method: 'PUT', body: { token } }),
  clear: () => api<ClaudeTokenStatus>('/server/claude-token', { method: 'DELETE' }),
};

export const useServerToken = () => useQuery({ queryKey: tokenKeys.status, queryFn: serverTokenApi.status });

export function useSetTokenStatus() {
  const qc = useQueryClient();
  return (s: ClaudeTokenStatus) => qc.setQueryData(tokenKeys.status, s);
}
