import { createDecipheriv, createECDH, createPublicKey, createVerify, hkdfSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { encryptPayload, generateVapidKeys, vapidAuthorization } from './web-push';

const UA_PRIVATE = 'q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94';
const UA_PUBLIC = 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4';
const AUTH = 'BTBZMqHH6r4Tts7J_aSIgg';

function decrypt(body: Buffer): string {
  const ua = createECDH('prime256v1');
  ua.setPrivateKey(Buffer.from(UA_PRIVATE, 'base64url'));
  const salt = body.subarray(0, 16);
  const asPublic = body.subarray(21, 86);
  const uaPub = Buffer.from(UA_PUBLIC, 'base64url');
  const ikm = Buffer.from(
    hkdfSync('sha256', ua.computeSecret(asPublic), Buffer.from(AUTH, 'base64url'), Buffer.concat([Buffer.from('WebPush: info\0'), uaPub, asPublic]), 32),
  );
  const cek = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const d = createDecipheriv('aes-128-gcm', cek, nonce);
  d.setAuthTag(body.subarray(body.length - 16));
  return Buffer.concat([d.update(body.subarray(86, body.length - 16)), d.final()]).toString();
}

describe('encryptPayload (RFC 8291 Anhang A)', () => {
  it('entschlüsselt den RFC-Beispielvektor', () => {
    const rfc =
      'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN';
    expect(decrypt(Buffer.from(rfc, 'base64url'))).toBe('When I grow up, I want to be a watermelon\u0002');
  });

  it('liefert exakt den Beispielvektor', () => {
    const ephemeral = createECDH('prime256v1');
    ephemeral.setPrivateKey(Buffer.from('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw', 'base64url'));
    const out = encryptPayload(
      Buffer.from('When I grow up, I want to be a watermelon'),
      'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
      'BTBZMqHH6r4Tts7J_aSIgg',
      { ephemeral, salt: Buffer.from('DGv6ra1nlYgDCS1FRnbzlw', 'base64url') },
    );
    expect(out.toString('base64url')).toBe(
      'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
    );
  });

  it('nimmt pro Nachricht neues Schlüsselpaar und neues Salt', () => {
    const ua = createECDH('prime256v1');
    ua.generateKeys();
    const args = [Buffer.from('x'), ua.getPublicKey().toString('base64url'), 'BTBZMqHH6r4Tts7J_aSIgg'] as const;
    const a = encryptPayload(...args);
    const b = encryptPayload(...args);
    expect(a.subarray(0, 16).equals(b.subarray(0, 16))).toBe(false);
    expect(a.subarray(21, 86).equals(b.subarray(21, 86))).toBe(false);
  });
});

describe('VAPID', () => {
  it('signiert ein gültiges ES256-JWT für den Ursprung des Endpunkts', () => {
    const keys = generateVapidKeys();
    const header = vapidAuthorization('https://push.example.com/send/abc', keys, 'mailto:a@b.de', 1_000_000);
    const m = /^vapid t=([\w-]+)\.([\w-]+)\.([\w-]+), k=([\w-]+)$/.exec(header)!;
    expect(m[4]).toBe(keys.publicKey);
    expect(JSON.parse(Buffer.from(m[2]!, 'base64url').toString())).toEqual({
      aud: 'https://push.example.com',
      exp: 1000 + 12 * 3600,
      sub: 'mailto:a@b.de',
    });
    const pub = Buffer.from(keys.publicKey, 'base64url');
    const key = createPublicKey({
      key: { kty: 'EC', crv: 'P-256', x: pub.subarray(1, 33).toString('base64url'), y: pub.subarray(33).toString('base64url') },
      format: 'jwk',
    });
    const ok = createVerify('SHA256')
      .update(`${m[1]}.${m[2]}`)
      .verify({ key, dsaEncoding: 'ieee-p1363' }, Buffer.from(m[3]!, 'base64url'));
    expect(ok).toBe(true);
  });
});
