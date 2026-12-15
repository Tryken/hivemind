import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Inbox, InboxItem } from '@ab/shared';
import { api } from './client';
import { boardApi } from './board';
import { toast } from '../ui/toast';

export const inboxKey = ['inbox'] as const;

export const inboxApi = {
  /** `GET /inbox` answers `{ items }` (HIVE-116). */
  list: async (): Promise<InboxItem[]> => (await api<Inbox>('/inbox')).items,
};

/** Cross-project inbox (F-45). */
export const useInbox = () => useQuery({ queryKey: inboxKey, queryFn: inboxApi.list });

/** Number shown next to the nav entry. */
export const useInboxCount = (): number | undefined => useInbox().data?.length;

/** Inline "Fertig": moves a testing ticket into the done column of its project. */
export function useFinishTesting() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ ticketKey, doneColumnId }: { ticketKey: string; doneColumnId: string }) =>
      boardApi.moveTicket(ticketKey, doneColumnId, 0),
    onSuccess: () => qc.invalidateQueries({ queryKey: inboxKey }),
    onError: () => toast.error('Ticket konnte nicht verschoben werden'),
  });
}
