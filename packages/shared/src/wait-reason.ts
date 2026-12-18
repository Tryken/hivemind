import { z } from 'zod';

/** HIVE-124: a ticket without a running agent that sits idle for this long counts as "hängt". */
export const STUCK_AFTER_MINUTES = 15;

export const WAIT_REASON_TYPES = [
  'dependency',
  'file_overlap',
  'machine_offline',
  'limit_5h',
  'budget_daily',
  'queued',
  'no_agent',
  'handoff_pending',
  'stuck',
] as const;
export const WaitReasonTypeSchema = z.enum(WAIT_REASON_TYPES);
export type WaitReasonType = z.infer<typeof WaitReasonTypeSchema>;

/** Why a ticket waits: one sentence, one type, optionally a time or a linked ticket. */
export const WaitReasonSchema = z.object({
  type: WaitReasonTypeSchema,
  /** The sentence shown on card and detail, e.g. "wartet auf HIVE-12". */
  text: z.string().min(1),
  /** Longer explanation for the detail view. */
  detail: z.string().nullable().optional(),
  /** Moment the wait ends (limit, budget), ISO. */
  until: z.string().datetime({ offset: true }).nullable().optional(),
  /** Linked ticket (dependency). */
  ticketKey: z.string().nullable().optional(),
  /** Queue position, 1-based. */
  rank: z.number().int().positive().nullable().optional(),
  /** `stuck`: since when there was no run, ISO. */
  since: z.string().datetime({ offset: true }).nullable().optional(),
});
export type WaitReason = z.infer<typeof WaitReasonSchema>;

/** Wait reasons of a project's tickets, by ticket key; tickets without a reason are missing. */
export const WaitReasonsSchema = z.record(z.string(), WaitReasonSchema);
export type WaitReasons = z.infer<typeof WaitReasonsSchema>;

/** Inbox entry for a stuck ticket. */
export const StuckItemSchema = z.object({
  ticketKey: z.string().min(1),
  projectKey: z.string().min(1),
  title: z.string().min(1),
  reason: WaitReasonSchema,
});
export type StuckItem = z.infer<typeof StuckItemSchema>;
