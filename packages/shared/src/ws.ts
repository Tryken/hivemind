import { z } from 'zod';

/**
 * Envelope for every WebSocket message (browser gateway and machine tunnel, F-31).
 * `id` correlates requests and replies; events carry no reply.
 */
const base = { id: z.string().min(1) };

export const WsMessageSchema = z.discriminatedUnion('type', [
  z.object({ ...base, type: z.literal('ping'), payload: z.object({ sentAt: z.number() }) }),
  z.object({ ...base, type: z.literal('pong'), payload: z.object({ sentAt: z.number() }) }),
  z.object({
    ...base,
    type: z.literal('event'),
    payload: z.object({ name: z.string().min(1), data: z.unknown() }),
  }),
  z.object({
    ...base,
    type: z.literal('error'),
    payload: z.object({ code: z.string(), message: z.string() }),
  }),
]);
export type WsMessage = z.infer<typeof WsMessageSchema>;

export type ParseResult = { ok: true; message: WsMessage } | { ok: false; error: string };

/** Parses raw socket data; never throws, so a bad frame cannot crash a gateway. */
export function parseWsMessage(raw: string): ParseResult {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return { ok: false, error: 'invalid_json' };
  }
  const result = WsMessageSchema.safeParse(json);
  return result.success ? { ok: true, message: result.data } : { ok: false, error: 'invalid_message' };
}

export function serializeWsMessage(message: WsMessage): string {
  return JSON.stringify(WsMessageSchema.parse(message));
}
