import {
  createECDH,
  createCipheriv,
  createPrivateKey,
  createSign,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  type ECDH,
} from 'node:crypto';

/** Web Push without a library (HIVE-104): VAPID (RFC 8292) and message encryption (RFC 8291, aes128gcm). */

const RECORD_SIZE = 4096;
const b64 = (b: Buffer | Uint8Array) => Buffer.from(b).toString('base64url');
const hkdf = (salt: Buffer, ikm: Buffer, info: Buffer, len: number) =>
  Buffer.from(hkdfSync('sha256', ikm, salt, info, len));

export interface VapidKeys {
  /** uncompressed P-256 point, base64url (the applicationServerKey) */
  publicKey: string;
  /** PKCS#8 PEM; secret, never logged */
  privatePem: string;
}

export function generateVapidKeys(): VapidKeys {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const jwk = publicKey.export({ format: 'jwk' });
  const point = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x!, 'base64url'), Buffer.from(jwk.y!, 'base64url')]);
  return { publicKey: b64(point), privatePem: privateKey.export({ format: 'pem', type: 'pkcs8' }).toString() };
}

/** `Authorization` header value for a push service at `endpoint` (ES256 JWT, valid 12 h). */
export function vapidAuthorization(endpoint: string, keys: VapidKeys, subject: string, nowMs = Date.now()): string {
  const enc = (o: object) => b64(Buffer.from(JSON.stringify(o)));
  const input = `${enc({ typ: 'JWT', alg: 'ES256' })}.${enc({
    aud: new URL(endpoint).origin,
    exp: Math.floor(nowMs / 1000) + 12 * 3600,
    sub: subject,
  })}`;
  const sig = createSign('SHA256').update(input).sign({ key: createPrivateKey(keys.privatePem), dsaEncoding: 'ieee-p1363' });
  return `vapid t=${input}.${b64(sig)}, k=${keys.publicKey}`;
}

/** RFC 8291: encrypts `payload` for one subscription. A fresh ephemeral key and salt per message (injectable for the RFC vector). */
export function encryptPayload(
  payload: Buffer,
  p256dh: string,
  auth: string,
  fixed: { ephemeral?: ECDH; salt?: Buffer } = {},
): Buffer {
  const uaPublic = Buffer.from(p256dh, 'base64url');
  const authSecret = Buffer.from(auth, 'base64url');
  let ecdh = fixed.ephemeral;
  if (!ecdh) {
    ecdh = createECDH('prime256v1');
    ecdh.generateKeys();
  }
  const asPublic = ecdh.getPublicKey();
  const salt = fixed.salt ?? randomBytes(16);
  const secret = ecdh.computeSecret(uaPublic);
  const ikm = hkdf(authSecret, secret, Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic]), 32);
  const cek = hkdf(salt, ikm, Buffer.from('Content-Encoding: aes128gcm\0'), 16);
  const nonce = hkdf(salt, ikm, Buffer.from('Content-Encoding: nonce\0'), 12);
  const cipher = createCipheriv('aes-128-gcm', cek, nonce);
  const body = Buffer.concat([cipher.update(Buffer.concat([payload, Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const header = Buffer.alloc(21);
  salt.copy(header, 0);
  header.writeUInt32BE(RECORD_SIZE, 16);
  header.writeUInt8(asPublic.length, 20);
  return Buffer.concat([header, asPublic, body]);
}
