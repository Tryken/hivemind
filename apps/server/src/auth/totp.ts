import { Secret, TOTP } from 'otpauth';
import { toDataURL } from 'qrcode';

const ISSUER = 'Hivemind';
const make = (secretBase32: string, label = 'user') =>
  new TOTP({
    issuer: ISSUER,
    label,
    algorithm: 'SHA1',
    digits: 6,
    period: 30,
    secret: Secret.fromBase32(secretBase32),
  });

export const generateTotpSecret = (): string => new Secret({ size: 20 }).base32;

export const totpUri = (username: string, secret: string): string => make(secret, username).toString();

export const totpQr = (uri: string): Promise<string> => toDataURL(uri, { margin: 1, width: 240 });

/** Accepts the current code and one step either side (clock drift). */
export function verifyTotp(secret: string, code: string, timestamp = Date.now()): boolean {
  return make(secret).validate({ token: code, timestamp, window: 1 }) !== null;
}

export const currentTotp = (secret: string, timestamp = Date.now()): string => make(secret).generate({ timestamp });
