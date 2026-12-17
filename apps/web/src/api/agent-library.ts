import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AgentPromptVersion, LibraryAgent, UpdateLibraryAgentInput } from '@ab/shared';
import { api } from './client';

export const agentLibraryKeys = {
  one: (id: string) => ['agent-library', id] as const,
  versions: (id: string) => ['agent-library', id, 'versions'] as const,
};

export const agentLibraryApi = {
  get: (id: string) => api<LibraryAgent>(`/agents/${id}`),
  update: (id: string, input: UpdateLibraryAgentInput) => api<LibraryAgent>(`/agents/${id}`, { method: 'PATCH', body: input }),
  versions: (id: string) => api<AgentPromptVersion[]>(`/agents/${id}/versions`),
  resetPrompt: (id: string, version: number) =>
    api<LibraryAgent>(`/agents/${id}/reset-prompt`, { method: 'POST', body: { version } }),
};

export const useLibraryAgent = (id: string) => useQuery({ queryKey: agentLibraryKeys.one(id), queryFn: () => agentLibraryApi.get(id) });
export const useAgentVersions = (id: string) =>
  useQuery({ queryKey: agentLibraryKeys.versions(id), queryFn: () => agentLibraryApi.versions(id) });

/** Saves a partial update and writes the answer into the cache; a prompt change adds a version. */
export function useUpdateLibraryAgent(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateLibraryAgentInput) => agentLibraryApi.update(id, input),
    onSuccess: (a, input) => {
      qc.setQueryData(agentLibraryKeys.one(id), a);
      if (input.basePrompt !== undefined) void qc.invalidateQueries({ queryKey: agentLibraryKeys.versions(id) });
    },
  });
}

export function useResetAgentPrompt(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (version: number) => agentLibraryApi.resetPrompt(id, version),
    onSuccess: (a) => {
      qc.setQueryData(agentLibraryKeys.one(id), a);
      void qc.invalidateQueries({ queryKey: agentLibraryKeys.versions(id) });
    },
  });
}
