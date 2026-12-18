import { useQuery } from '@tanstack/react-query';
import type { TicketCode } from '@ab/shared';
import { api } from './client';

/** HIVE-195: branch, GitHub links and changed files of a ticket (server caches shortly). */
export const codeKeys = { ticket: (ticketKey: string) => ['code', 'ticket', ticketKey] as const };

export const useTicketCode = (ticketKey: string) =>
  useQuery({
    queryKey: codeKeys.ticket(ticketKey),
    queryFn: () => api<TicketCode>(`/tickets/${ticketKey}/code`),
  });
