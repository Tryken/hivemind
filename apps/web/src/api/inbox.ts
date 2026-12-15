import { useQuery } from '@tanstack/react-query';
import type { InboxItem } from '@ab/shared';
import { api } from './client';

export const inboxKey = ['inbox'] as const;

export const inboxApi = {
  list: () => api<InboxItem[]>('/inbox'),
};

/** Cross-project inbox (F-45). */
export const useInbox = () => useQuery({ queryKey: inboxKey, queryFn: inboxApi.list });

/** Number shown next to the nav entry. */
export const useInboxCount = (): number | undefined => useInbox().data?.length;
