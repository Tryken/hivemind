import { z } from 'zod';

/** F-45: cross-project inbox. */
export const INBOX_SECTIONS = ['questions', 'approvals', 'testing'] as const;
export const InboxSectionSchema = z.enum(INBOX_SECTIONS);
export type InboxSection = z.infer<typeof InboxSectionSchema>;

export const InboxItemSchema = z.object({
  section: InboxSectionSchema,
  ticketKey: z.string(),
  projectKey: z.string(),
  title: z.string(),
  /** Question text or approval hint; null for tickets ready to test. */
  detail: z.string().nullable(),
  /** Agent role that asked or produced the item. */
  role: z.string().nullable(),
});
export type InboxItem = z.infer<typeof InboxItemSchema>;

export const InboxResponseSchema = z.object({ items: z.array(InboxItemSchema) });
export type InboxResponse = z.infer<typeof InboxResponseSchema>;
