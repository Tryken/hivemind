import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AgentPromptVersion, LibraryAgent, SetupChatState } from '@ab/shared';
import { api } from './client';
import { toast } from '../ui/toast';

const msg = (e: unknown) => (e instanceof Error ? e.message : undefined);

export const setupKey = (agentId: string) => ['agent-setup', agentId] as const;

export const agentSetupApi = {
  agent: (id: string) => api<LibraryAgent>(`/agents/${id}`),
  chat: (id: string) => api<SetupChatState>(`/agents/${id}/setup-chat`),
  send: (id: string, body: string) => api<SetupChatState>(`/agents/${id}/setup-chat`, { method: 'POST', body: { body } }),
  apply: (id: string, proposalId: string) =>
    api<LibraryAgent>(`/agents/${id}/setup-chat/proposals/${proposalId}/apply`, { method: 'POST' }),
  discard: (id: string, proposalId: string) =>
    api<unknown>(`/agents/${id}/setup-chat/proposals/${proposalId}/discard`, { method: 'POST' }),
  versions: (id: string) => api<AgentPromptVersion[]>(`/agents/${id}/versions`),
  restore: (id: string, version: number) =>
    api<LibraryAgent>(`/agents/${id}/reset-prompt`, { method: 'POST', body: { version } }),
};

export const useSetupAgent = (id: string) => useQuery({ queryKey: ['agent', id], queryFn: () => agentSetupApi.agent(id) });
export const useSetupChat = (id: string) => useQuery({ queryKey: setupKey(id), queryFn: () => agentSetupApi.chat(id) });
export const useAgentVersions = (id: string) =>
  useQuery({ queryKey: ['agent-versions', id], queryFn: () => agentSetupApi.versions(id) });

function useRefresh(id: string) {
  const qc = useQueryClient();
  return () =>
    Promise.all(
      [setupKey(id), ['agent', id], ['agent-versions', id]].map((queryKey) => qc.invalidateQueries({ queryKey })),
    );
}

export function useSendSetup(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: string) => agentSetupApi.send(id, body),
    onSuccess: (s) => qc.setQueryData(setupKey(id), s),
  });
}

/** Only this call changes the agent; a proposal on its own never does. */
export function useApplyProposal(id: string) {
  const refresh = useRefresh(id);
  return useMutation({ mutationFn: (pid: string) => agentSetupApi.apply(id, pid), onSuccess: () => void refresh() });
}

export function useDiscardProposal(id: string) {
  const refresh = useRefresh(id);
  return useMutation({
    mutationFn: (pid: string) => agentSetupApi.discard(id, pid),
    onSuccess: () => void refresh(),
    onError: (e) => toast.error('Vorschlag nicht verworfen', msg(e)),
  });
}

export function useRestoreVersion(id: string) {
  const refresh = useRefresh(id);
  return useMutation({
    mutationFn: (version: number) => agentSetupApi.restore(id, version),
    onSuccess: () => void refresh(),
    onError: (e) => toast.error('Fassung nicht wiederhergestellt', msg(e)),
  });
}
