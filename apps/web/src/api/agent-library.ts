import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AgentColumnPrompt, AgentPromptVersion, AgentRunLocation, LibraryAgent, UpdateLibraryAgentInput } from '@ab/shared';
import { api } from './client';

/** HIVE-212: server-wide agent library. */
export const libraryKeys = { list: ['agent-library'] as const };

/** HIVE-213: single agent and its prompt versions. */
export const agentLibraryKeys = {
  one: (id: string) => ['agent-library', id] as const,
  versions: (id: string) => ['agent-library', id, 'versions'] as const,
};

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

export const agentLibraryApi = {
  get: (id: string) => api<LibraryAgent>(`/agents/${id}`),
  update: (id: string, input: UpdateLibraryAgentInput) => api<LibraryAgent>(`/agents/${id}`, { method: 'PATCH', body: input }),
  versions: (id: string) => api<AgentPromptVersion[]>(`/agents/${id}/versions`),
  resetPrompt: (id: string, version: number) =>
    api<LibraryAgent>(`/agents/${id}/reset-prompt`, { method: 'POST', body: { version } }),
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

export const useAgentColumnPrompts = (id: string) =>
  useQuery({ queryKey: [...agentLibraryKeys.one(id), 'column-prompts'], queryFn: () => api<AgentColumnPrompt[]>(`/agents/${id}/column-prompts`) });

export function useSaveColumnPrompt(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { columnId: string; prompt: string }) =>
      api<AgentColumnPrompt>(`/agents/${id}/column-prompts/${v.columnId}`, { method: 'PUT', body: { prompt: v.prompt } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: [...agentLibraryKeys.one(id), 'column-prompts'] }),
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
