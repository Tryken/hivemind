import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  Board,
  Column,
  Comment,
  CreateTicketInput,
  Project,
  Ticket,
  TicketDetail,
  UpdateTicketInput,
} from '@ab/shared';
import { api } from './client';
import { applyMove, upsertTicket } from '../board/logic';
import { toast } from '../ui/toast';

export const keys = {
  projects: ['projects'] as const,
  board: (projectKey: string) => ['board', projectKey] as const,
  ticket: (ticketKey: string) => ['ticket', ticketKey] as const,
};

export const boardApi = {
  projects: () => api<Project[]>('/projects'),
  createProject: (name: string, key: string) => api<Project>('/projects', { method: 'POST', body: { name, key } }),
  board: (projectKey: string) => api<Board>(`/projects/${projectKey}/board`),
  ticket: (ticketKey: string) => api<TicketDetail>(`/tickets/${ticketKey}`),
  createTicket: (projectKey: string, input: CreateTicketInput) =>
    api<Ticket>(`/projects/${projectKey}/tickets`, { method: 'POST', body: input }),
  updateTicket: (ticketKey: string, input: UpdateTicketInput) =>
    api<Ticket>(`/tickets/${ticketKey}`, { method: 'PATCH', body: input }),
  moveTicket: (ticketKey: string, columnId: string, position: number) =>
    api<Ticket>(`/tickets/${ticketKey}/move`, { method: 'POST', body: { columnId, position } }),
  addComment: (ticketKey: string, body: string) =>
    api<Comment>(`/tickets/${ticketKey}/comments`, { method: 'POST', body: { body } }),
  createColumn: (projectKey: string, name: string) =>
    api<Column>(`/projects/${projectKey}/columns`, { method: 'POST', body: { name } }),
};

export const useProjects = () => useQuery({ queryKey: keys.projects, queryFn: boardApi.projects });
export const useBoard = (projectKey: string) =>
  useQuery({ queryKey: keys.board(projectKey), queryFn: () => boardApi.board(projectKey) });
export const useTicket = (ticketKey: string | undefined) =>
  useQuery({
    queryKey: keys.ticket(ticketKey ?? ''),
    queryFn: () => boardApi.ticket(ticketKey!),
    enabled: !!ticketKey,
  });

/** F-41: the card moves immediately; on failure the board snaps back and a toast explains why. */
export function useMoveTicket(projectKey: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { ticket: Ticket; columnId: string; position: number }) =>
      boardApi.moveTicket(v.ticket.key, v.columnId, v.position),
    onMutate: async (v) => {
      await qc.cancelQueries({ queryKey: keys.board(projectKey) });
      const previous = qc.getQueryData<Board>(keys.board(projectKey));
      if (previous) qc.setQueryData(keys.board(projectKey), applyMove(previous, v.ticket.id, v.columnId, v.position));
      return { previous };
    },
    onError: (err, _v, ctx) => {
      if (ctx?.previous) qc.setQueryData(keys.board(projectKey), ctx.previous);
      toast.error('Verschieben fehlgeschlagen', (err as Error).message);
    },
  });
}

export function useCreateTicket(projectKey: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateTicketInput) => boardApi.createTicket(projectKey, input),
    onSuccess: (t) => qc.setQueryData<Board>(keys.board(projectKey), (b) => (b ? upsertTicket(b, t) : b)),
    onError: (err) => toast.error('Ticket konnte nicht angelegt werden', (err as Error).message),
  });
}

/** Field edits show at once; the server answer replaces the optimistic copy, a failure restores the old one. */
export function useUpdateTicket(ticketKey: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateTicketInput) => boardApi.updateTicket(ticketKey, input),
    onMutate: (input) => {
      const previous = qc.getQueryData<TicketDetail>(keys.ticket(ticketKey));
      if (previous)
        qc.setQueryData<TicketDetail>(keys.ticket(ticketKey), {
          ...previous,
          ticket: { ...previous.ticket, ...input },
        });
      return { previous };
    },
    onSuccess: (t) => qc.setQueryData<TicketDetail>(keys.ticket(ticketKey), (d) => (d ? { ...d, ticket: t } : d)),
    onError: (err, _input, ctx) => {
      if (ctx?.previous) qc.setQueryData(keys.ticket(ticketKey), ctx.previous);
      toast.error('Speichern fehlgeschlagen', (err as Error).message);
    },
  });
}

export function useAddComment(ticketKey: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: string) => boardApi.addComment(ticketKey, body),
    onSuccess: (c) =>
      qc.setQueryData<TicketDetail>(keys.ticket(ticketKey), (d) =>
        d && !d.comments.some((x) => x.id === c.id) ? { ...d, comments: [...d.comments, c] } : d,
      ),
    onError: (err) => toast.error('Kommentar nicht gespeichert', (err as Error).message),
  });
}
