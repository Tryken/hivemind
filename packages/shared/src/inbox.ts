import { z } from 'zod';

/** Name of the column whose tickets show up as "testing" inbox entries. */
export const INBOX_REVIEW_COLUMN_NAME = 'Bereit zum Testen';

/** Fields every inbox entry shares. */
const InboxBaseSchema = z.object({
  ticketKey: z.string().min(1),
  projectKey: z.string().min(1),
  title: z.string().min(1),
  createdAt: z.string().datetime({ offset: true }),
});

/** Agent asked a question: refers to the comment (see `Comment.id`) holding the question form. */
export const InboxQuestionItemSchema = InboxBaseSchema.extend({
  kind: z.literal('question'),
  commentId: z.string().min(1),
});

/** Agent asks for a permission (question comment with `question.permission`), answered via the answer endpoint. */
export const InboxPermissionItemSchema = InboxBaseSchema.extend({
  kind: z.literal('permission'),
  commentId: z.string().min(1),
});

/** Ticket waits for approval in a wait column. */
export const InboxApprovalItemSchema = InboxBaseSchema.extend({
  kind: z.literal('approval'),
  columnId: z.string().min(1),
  columnName: z.string().min(1),
});

/** Ticket waits for a manual test in a column. `doneColumnId`: target of the "Fertig" move, null if the project has none. */
export const InboxTestingItemSchema = InboxBaseSchema.extend({
  kind: z.literal('testing'),
  columnId: z.string().min(1),
  columnName: z.string().min(1),
  doneColumnId: z.string().min(1).nullable().optional(),
});

/** HIVE-159: the loop brake stopped the ticket; `reason` is the last reason, "Fortsetzen" lifts it. */
export const InboxLoopItemSchema = InboxBaseSchema.extend({
  kind: z.literal('loop'),
  reason: z.string().min(1),
});

export const InboxItemSchema = z.discriminatedUnion('kind', [
  InboxLoopItemSchema,
  InboxQuestionItemSchema,
  InboxPermissionItemSchema,
  InboxApprovalItemSchema,
  InboxTestingItemSchema,
]);
export type InboxItem = z.infer<typeof InboxItemSchema>;
export type InboxItemKind = InboxItem['kind'];

export const InboxSchema = z.object({ items: z.array(InboxItemSchema) });
export type Inbox = z.infer<typeof InboxSchema>;
