import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { validSignature } from './ci-webhook.controller';

const sign = (secret: string, body: string) => `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;

describe('validSignature', () => {
  it('accepts the HMAC of the raw body', () => {
    expect(validSignature('s3cret', '{"a":1}', sign('s3cret', '{"a":1}'))).toBe(true);
  });
  it('rejects a wrong secret, a changed body and a missing header', () => {
    expect(validSignature('s3cret', '{"a":1}', sign('other', '{"a":1}'))).toBe(false);
    expect(validSignature('s3cret', '{"a":2}', sign('s3cret', '{"a":1}'))).toBe(false);
    expect(validSignature('s3cret', '{"a":1}', undefined)).toBe(false);
    expect(validSignature('s3cret', '{"a":1}', 'sha256=abc')).toBe(false);
  });
});
