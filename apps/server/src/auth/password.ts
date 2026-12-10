import { hash, verify } from '@node-rs/argon2';

/** Argon2id with library defaults (19 MiB, t=2), the OWASP baseline. */
export const hashPassword = (password: string): Promise<string> => hash(password);

export async function verifyPassword(hashValue: string, password: string): Promise<boolean> {
  try {
    return await verify(hashValue, password);
  } catch {
    return false;
  }
}

/** Hash of a random password, so unknown usernames cost the same time as known ones. */
let dummy: Promise<string> | undefined;
export const dummyHash = (): Promise<string> => (dummy ??= hash('timing-equaliser-not-a-password'));
