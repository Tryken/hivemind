import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AgentRunLocation, LibraryAgent } from '@ab/shared';
import { api } from './client';

/** HIVE-212: server-wide agent library. */
export const libraryKeys = { list: ['agent-library'] as const };

export interface NewLibraryAgent {
  name: string;
  basePrompt: string;
  runLocation: AgentRunLocation;
}

/** The server requires a model rule; the agent edits it later. */
export const DEFAULT_MODEL_RULE = { model: 'sonnet', modelTiers: [] };

export const libraryApi = {
  list: () => api<LibraryAgent[]>('/agents'),
  create: (input: NewLibraryAgent) =>
    api<LibraryAgent>('/agents', { method: 'POST', body: { ...input, modelRule: DEFAULT_MODEL_RULE } }),
  duplicate: (id: string) => api<LibraryAgent>(`/agents/${id}/duplicate`, { method: 'POST' }),
};

export const useLibraryAgents = () => useQuery({ queryKey: libraryKeys.list, queryFn: libraryApi.list });

export function useCreateLibraryAgent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: libraryApi.create,
    onSuccess: () => qc.invalidateQueries({ queryKey: libraryKeys.list }),
  });
}

export function useDuplicateLibraryAgent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: libraryApi.duplicate,
    onSuccess: () => qc.invalidateQueries({ queryKey: libraryKeys.list }),
  });
}
