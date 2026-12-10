import { describe, expect, it } from 'vitest';
import { parseWsMessage, serializeWsMessage } from './ws';

describe('ws protocol', () => {
  it('round-trips a valid message', () => {
    const raw = serializeWsMessage({ id: '1', type: 'ping', payload: { sentAt: 42 } });
    expect(parseWsMessage(raw)).toEqual({ ok: true, message: { id: '1', type: 'ping', payload: { sentAt: 42 } } });
  });

  it('rejects invalid json without throwing', () => {
    expect(parseWsMessage('{nope')).toEqual({ ok: false, error: 'invalid_json' });
  });

  it('rejects unknown message types', () => {
    expect(parseWsMessage(JSON.stringify({ id: '1', type: 'hack', payload: {} }))).toEqual({
      ok: false,
      error: 'invalid_message',
    });
  });

  it('refuses to serialize an invalid message', () => {
    // @ts-expect-error deliberately wrong payload
    expect(() => serializeWsMessage({ id: '', type: 'ping', payload: {} })).toThrow();
  });
});
