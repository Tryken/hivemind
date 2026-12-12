import { z } from 'zod';

/** HIVE-16: why a version check failed. Never carries URLs or response bodies. */
export const UpdateCheckErrorSchema = z.enum(['network', 'rate_limit', 'no_release', 'invalid_response']);
export type UpdateCheckError = z.infer<typeof UpdateCheckErrorSchema>;

/** Webhook as the API shows it: configured yes/no and a masked value (host + …), never the URL. */
export const UpdateSettingsSchema = z.object({
  webhookConfigured: z.boolean(),
  webhookMasked: z.string().nullable(),
});
export type UpdateSettings = z.infer<typeof UpdateSettingsSchema>;

export const UpdateStatusSchema = UpdateSettingsSchema.extend({
  current: z.string(),
  latest: z.string().nullable(),
  updateAvailable: z.boolean(),
  checkedAt: z.string().nullable(),
  error: UpdateCheckErrorSchema.nullable(),
  /** for the confirm dialog: runs that would be affected right now */
  running: z.number().int().nonnegative(),
  queued: z.number().int().nonnegative(),
  /** HIVE-49: install new releases automatically once no agent runs */
  autoUpdate: z.boolean(),
});
export type UpdateStatus = z.infer<typeof UpdateStatusSchema>;

/** `url: null` removes the webhook. */
export const SetUpdateWebhookInputSchema = z.object({
  url: z.string().trim().max(2000, 'Adresse ist zu lang').nullable(),
});
export type SetUpdateWebhookInput = z.infer<typeof SetUpdateWebhookInputSchema>;

export const SetAutoUpdateInputSchema = z.object({ enabled: z.boolean() });
export type SetAutoUpdateInput = z.infer<typeof SetAutoUpdateInputSchema>;

/** HIVE-49: what one auto-update pass did */
export type AutoUpdateOutcome = 'off' | 'current' | 'waiting' | 'triggered' | 'failed';

/** Result of the trigger call: ok, an HTTP error (status only) or a timeout. */
export const UpdateTriggerResultSchema = z.discriminatedUnion('result', [
  z.object({ result: z.literal('ok') }),
  z.object({ result: z.literal('error'), httpStatus: z.number().int().nullable() }),
  z.object({ result: z.literal('timeout') }),
]);
export type UpdateTriggerResult = z.infer<typeof UpdateTriggerResultSchema>;

export const UPDATE_REQUIRES_IDLE = 'Es laufen noch Agenten. Update erst im Leerlauf auslösen';
