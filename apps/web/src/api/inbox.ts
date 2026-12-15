import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Inbox, InboxItem, ReportBugInput, SetAcceptanceInput, TicketDetail } from '@ab/shared';
import { api } from './client';
import { boardApi, keys } from './board';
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

/** HIVE-125: "Bestanden". `confirmOpenBugs` moves on although an open bug hangs on the ticket. */
export function useFinishTesting() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      ticketKey,
      doneColumnId,
      confirmOpenBugs,
    }: {
      ticketKey: string;
      doneColumnId: string;
      confirmOpenBugs?: boolean;
    }) => boardApi.moveTicket(ticketKey, doneColumnId, 0, confirmOpenBugs),
    onSuccess: (_t, v) => {
      void qc.invalidateQueries({ queryKey: inboxKey });
      void qc.invalidateQueries({ queryKey: keys.ticket(v.ticketKey) });
      void qc.invalidateQueries({ queryKey: ['board'] });
    },
    onError: (err) => toast.error('Ticket konnte nicht verschoben werden', (err as Error).message),
  });
}

/** HIVE-125: ticks or skips one criterion; the answer replaces the ticket in the detail cache. */
export function useSetAcceptance(ticketKey: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: SetAcceptanceInput) => boardApi.setAcceptance(ticketKey, input),
    onSuccess: (t) =>
      qc.setQueryData<TicketDetail>(keys.ticket(ticketKey), (d) => (d ? { ...d, ticket: { ...d.ticket, ...t } } : d)),
    onError: (err) => toast.error('Haken nicht gespeichert', (err as Error).message),
  });
}

/** HIVE-125: "Fehler melden"; images are uploaded to the new bug ticket afterwards (as attachments, never as text). */
export function useReportBug(ticketKey: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { input: ReportBugInput; files: File[] }) => {
      const res = await boardApi.reportBug(ticketKey, v.input);
      if (res.bug) for (const f of v.files) await boardApi.upload(res.bug.key, f);
      return res;
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: inboxKey });
      void qc.invalidateQueries({ queryKey: keys.ticket(ticketKey) });
      void qc.invalidateQueries({ queryKey: ['board'] });
    },
    onError: (err) => toast.error('Fehler konnte nicht gemeldet werden', (err as Error).message),
  });
}
