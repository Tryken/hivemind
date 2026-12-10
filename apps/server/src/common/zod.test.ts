import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { parseBody } from './zod';

describe('parseBody', () => {
  it('returns parsed data', () => {
    expect(parseBody(z.object({ a: z.number() }), { a: 1 })).toEqual({ a: 1 });
  });

  it('names the body when the whole payload is wrong', () => {
    try {
      parseBody(z.object({ a: z.number() }), 'nope');
      expect.unreachable();
    } catch (e) {
      expect((e as { getResponse(): { message: string[] } }).getResponse().message[0]).toMatch(/^body:/);
    }
  });
});
