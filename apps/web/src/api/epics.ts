import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { EpicNameSchema, type Board, type EpicWithProgress, type TicketDetail } from '@ab/shared';
import { api } from './client';
import { keys } from './board';
import { toast } from '../ui/toast';

export const epicKeys = { list: (projectKey: string) => ['epics', projectKey] as const };

/** HIVE-187: form check for the epic name. `selfId` is the epic being renamed (its own name is no duplicate). */
export function epicNameError(name: string, epics: { id: string; name: string }[], selfId?: string): string | null {
  const parsed = EpicNameSchema.safeParse(name);
  if (!parsed.success) return parsed.error.issues[0]?.message ?? 'Ungültiger Name';
  const wanted = parsed.data.toLocaleLowerCase('de');
  return epics.some((e) => e.id !== selfId && e.name.trim().toLocaleLowerCase('de') === wanted)
    ? 'Ein Epic mit diesem Namen gibt es schon'
    : null;
}

export const useEpics = (projectKey: string) =>
  useQuery({ queryKey: epicKeys.list(projectKey), queryFn: () => api<EpicWithProgress[]>(`/projects/${projectKey}/epics`) });

export function useEpicActions(projectKey: string) {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: epicKeys.list(projectKey) });
  const fail = (title: string) => (err: unknown) => toast.error(title, err instanceof Error ? err.message : undefined);
  const create = useMutation({
    mutationFn: (name: string) => api<EpicWithProgress>(`/projects/${projectKey}/epics`, { method: 'POST', body: { name } }),
    onSuccess: () => void refresh(),
    onError: fail('Epic nicht angelegt'),
  });
  const rename = useMutation({
    mutationFn: (v: { id: string; name: string }) =>
      api<EpicWithProgress>(`/epics/${v.id}`, { method: 'PATCH', body: { name: v.name } }),
    onSuccess: () => void refresh(),
    onError: fail('Epic nicht umbenannt'),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api<{ ok: true }>(`/epics/${id}`, { method: 'DELETE' }),
    onSuccess: (_r, id) => {
      qc.setQueryData<Board>(keys.board(projectKey), (b) =>
        b ? { ...b, tickets: b.tickets.map((t) => (t.epicId === id ? { ...t, epicId: null } : t)) } : b,
      );
      void refresh();
    },
    onError: fail('Epic nicht gelöscht'),
  });
  /** `epicId` null removes the assignment. */
  const assign = useMutation({
    mutationFn: (v: { ticketKey: string; epicId: string | null }) =>
      v.epicId
        ? api<{ ok: true }>(`/tickets/${v.ticketKey}/epic`, { method: 'PUT', body: { epicId: v.epicId } })
        : api<{ ok: true }>(`/tickets/${v.ticketKey}/epic`, { method: 'DELETE' }),
    onSuccess: (_r, v) => {
      qc.setQueryData<TicketDetail>(keys.ticket(v.ticketKey), (d) =>
        d ? { ...d, ticket: { ...d.ticket, epicId: v.epicId } } : d,
      );
      qc.setQueryData<Board>(keys.board(projectKey), (b) =>
        b ? { ...b, tickets: b.tickets.map((t) => (t.key === v.ticketKey ? { ...t, epicId: v.epicId } : t)) } : b,
      );
      void refresh();
    },
    onError: fail('Zuordnung nicht gespeichert'),
  });
  return { create, rename, remove, assign };
}
