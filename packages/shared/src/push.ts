import { z } from 'zod';

/** HIVE-104: the five kinds of push message; each can be switched off on its own (default: all on). */
export const PUSH_TYPES = ['question', 'approval', 'ready', 'failed', 'limit'] as const;
export const PushTypeSchema = z.enum(PUSH_TYPES);
export type PushType = z.infer<typeof PushTypeSchema>;

export const PushPrefsSchema = z.object({
  question: z.boolean().default(true),
  approval: z.boolean().default(true),
  ready: z.boolean().default(true),
  failed: z.boolean().default(true),
  limit: z.boolean().default(true),
});
export type PushPrefs = z.infer<typeof PushPrefsSchema>;

export const DEFAULT_PUSH_PREFS: PushPrefs = { question: true, approval: true, ready: true, failed: true, limit: true };

/** Only https endpoints are accepted (the push service of the browser vendor). */
export const PushEndpointSchema = z
  .string()
  .max(2048)
  .url()
  .refine((u) => u.startsWith('https://'), 'Nur https-Adressen');

export const PushSubscribeInputSchema = z.object({
  endpoint: PushEndpointSchema,
  keys: z.object({ p256dh: z.string().min(1).max(256), auth: z.string().min(1).max(64) }),
});
export type PushSubscribeInput = z.infer<typeof PushSubscribeInputSchema>;

export const PushUnsubscribeInputSchema = z.object({ endpoint: PushEndpointSchema });
export const PushPrefsInputSchema = z.object({ endpoint: PushEndpointSchema, prefs: PushPrefsSchema });

/** State of this device: `prefs` is null while it has no subscription. */
export const PushStateSchema = z.object({ subscribed: z.boolean(), prefs: PushPrefsSchema });
export type PushState = z.infer<typeof PushStateSchema>;

/** Payload of a push message (what the service worker shows). */
export interface PushPayload {
  title: string;
  body: string;
  /** relative URL opened on tap, e.g. /t/HIVE-1 */
  url: string;
  tag: string;
}
