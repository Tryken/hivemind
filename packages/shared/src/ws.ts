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
  // machine tunnel (F-31): server → machine request, machine → server response, machine → server hello
  z.object({
    ...base,
    type: z.literal('request'),
    payload: z.object({ method: z.string().min(1), params: z.unknown().optional() }),
  }),
  z.object({
    ...base,
    type: z.literal('response'),
    payload: z.union([
      z.object({ ok: z.literal(true), result: z.unknown().optional() }),
      z.object({ ok: z.literal(false), error: z.object({ code: z.string(), message: z.string() }) }),
    ]),
  }),
  z.object({
    ...base,
    type: z.literal('hello'),
    payload: z.object({ appVersion: z.string().max(40) }),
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
