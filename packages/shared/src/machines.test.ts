import { describe, expect, it } from 'vitest';
import { isMachineToken, MACHINE_TOKEN_PREFIX, RegisterMachineInputSchema } from './machines';
import { parseWsMessage } from './ws';

const token = MACHINE_TOKEN_PREFIX + 'a'.repeat(43);

describe('machine tokens', () => {
  it('accepts the app format only', () => {
    expect(isMachineToken(token)).toBe(true);
    expect(isMachineToken(token + 'x')).toBe(false);
    expect(isMachineToken('a'.repeat(49))).toBe(false);
  });

  it('validates register input and trims', () => {
    expect(RegisterMachineInputSchema.parse({ name: ' Werkstatt ', token: ` ${token} ` })).toEqual({
      name: 'Werkstatt',
      token,
    });
    expect(RegisterMachineInputSchema.safeParse({ name: '', token }).success).toBe(false);
    expect(RegisterMachineInputSchema.safeParse({ name: 'x', token: 'nope' }).success).toBe(false);
  });
});

describe('tunnel messages', () => {
  it('parses request, both response shapes and hello', () => {
    const msgs = [
      { id: '1', type: 'request', payload: { method: 'ping' } },
      { id: '1', type: 'response', payload: { ok: true, result: { x: 1 } } },
      { id: '1', type: 'response', payload: { ok: false, error: { code: 'x', message: 'y' } } },
      { id: '1', type: 'hello', payload: { appVersion: '0.4.0' } },
    ];
    for (const m of msgs) expect(parseWsMessage(JSON.stringify(m)).ok).toBe(true);
    expect(parseWsMessage(JSON.stringify({ id: '1', type: 'response', payload: { ok: false } })).ok).toBe(false);
  });
});
