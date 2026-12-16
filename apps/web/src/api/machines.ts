import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AppUpdateResult, BoardEvent, Machine, MachineCleanupResponse, MachineInfo, PingResult } from '@ab/shared';
import { api } from './client';

export const machineKeys = { all: ['machines'] as const };

export const machinesApi = {
  list: () => api<Machine[]>('/machines'),
  register: (name: string, token: string) => api<Machine>('/machines', { method: 'POST', body: { name, token } }),
  rename: (id: string, name: string) => api<Machine>(`/machines/${id}`, { method: 'PATCH', body: { name } }),
  setClaudeToken: (id: string, claudeTokenEnabled: boolean) =>
    api<Machine>(`/machines/${id}`, { method: 'PATCH', body: { claudeTokenEnabled } }),
  revoke: (id: string) => api<Machine>(`/machines/${id}`, { method: 'DELETE' }),
  ping: (id: string) => api<PingResult>(`/machines/${id}/ping`, { method: 'POST' }),
  info: (id: string) => api<MachineInfo>(`/machines/${id}/info`),
  cleanup: (id: string) => api<MachineCleanupResponse>(`/machines/${id}/cleanup`, { method: 'POST' }),
  updateApp: (id: string) => api<AppUpdateResult>(`/machines/${id}/update`, { method: 'POST' }),
};

export const useMachines = () => useQuery({ queryKey: machineKeys.all, queryFn: machinesApi.list });

/** Live: online status and renames arrive as events, no polling. */
export function patchMachines(list: Machine[], event: BoardEvent): Machine[] {
  if (event.name === 'machine.upserted') {
    const i = list.findIndex((m) => m.id === event.data.id);
    return i === -1 ? [...list, event.data] : list.map((m, j) => (j === i ? event.data : m));
  }
  if (event.name === 'machine.deleted') return list.filter((m) => m.id !== event.data.id);
  return list;
}

export function useMachineMutation<A extends unknown[]>(fn: (...args: A) => Promise<Machine>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (args: A) => fn(...args),
    onSuccess: (m) =>
      qc.setQueryData<Machine[]>(machineKeys.all, (list = []) =>
        patchMachines(list, { name: 'machine.upserted', data: m }),
      ),
  });
}

/** Active machines first, revoked ones last. */
export const sortMachines = (list: Machine[]): Machine[] =>
  [...list].sort((a, b) => Number(!!a.revokedAt) - Number(!!b.revokedAt) || Number(b.online) - Number(a.online));
