import { z } from 'zod';

/** HIVE-116: one open entry of the inbox (all projects in one list). */
export const INBOX_REVIEW_COLUMN_NAME = 'Bereit zum Testen';

export const InboxItemSchema = z.object({
  /** question = Rückfrage, permission = Freigabe, review = Ticket in "Bereit zum Testen" */
  kind: z.enum(['question', 'permission', 'review']),
  projectId: z.string(),
  projectKey: z.string(),
  projectName: z.string(),
  ticketKey: z.string(),
  ticketTitle: z.string(),
  /** question/permission: the comment holding the form (answer via the existing answer endpoint) */
  commentId: z.string().nullable(),
  /** review: target column of the "Fertig" action (existing move endpoint); null if the project has no such column */
  doneColumnId: z.string().nullable(),
  createdAt: z.string(),
});
export type InboxItem = z.infer<typeof InboxItemSchema>;

export const InboxSchema = z.object({ items: z.array(InboxItemSchema) });
export type Inbox = z.infer<typeof InboxSchema>;
