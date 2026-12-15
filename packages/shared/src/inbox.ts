import { z } from 'zod';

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

/** Ticket waits for approval in a wait column. */
export const InboxApprovalItemSchema = InboxBaseSchema.extend({
  kind: z.literal('approval'),
  columnId: z.string().min(1),
  columnName: z.string().min(1),
});

/** Ticket waits for a manual test in a column. */
export const InboxTestingItemSchema = InboxBaseSchema.extend({
  kind: z.literal('testing'),
  columnId: z.string().min(1),
  columnName: z.string().min(1),
});

export const InboxItemSchema = z.discriminatedUnion('kind', [
  InboxQuestionItemSchema,
  InboxApprovalItemSchema,
  InboxTestingItemSchema,
]);
export type InboxItem = z.infer<typeof InboxItemSchema>;
export type InboxItemKind = InboxItem['kind'];
