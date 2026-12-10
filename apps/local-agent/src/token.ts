import { randomBytes } from 'node:crypto';
import { isMachineToken, MACHINE_TOKEN_PREFIX } from '@ab/shared';

/** F-31: 32 random bytes, base64url, with a prefix so the server UI can recognise a pasted token. */
export function generateMachineToken(bytes: (n: number) => Buffer = randomBytes): string {
  return MACHINE_TOKEN_PREFIX + bytes(32).toString('base64url');
}

/** Stored token if it still has the current format, otherwise a fresh one. */
export function ensureToken(stored: string | null, generate: () => string = generateMachineToken): string {
  return stored && isMachineToken(stored) ? stored : generate();
}

/** For the settings window: enough to recognise it, never the whole secret. */
export function maskToken(token: string): string {
  return token.slice(0, MACHINE_TOKEN_PREFIX.length + 4) + '…' + token.slice(-4);
}
