import { Injectable } from '@nestjs/common';

export const MAX_ATTEMPTS = 5;
export const LOCK_MS = 15 * 60 * 1000;

interface Entry {
  failures: number;
  lockedUntil: number;
}

/** In-memory brute-force guard per key (username or session). Single-node server, so memory is enough. */
@Injectable()
export class LoginThrottle {
  private readonly entries = new Map<string, Entry>();

  isLocked(key: string, now = Date.now()): boolean {
    const e = this.entries.get(key);
    if (!e) return false;
    if (e.lockedUntil && e.lockedUntil <= now) {
      this.entries.delete(key);
      return false;
    }
    return e.lockedUntil > now;
  }

  fail(key: string, now = Date.now()): void {
    const e = this.entries.get(key) ?? { failures: 0, lockedUntil: 0 };
    e.failures += 1;
    if (e.failures >= MAX_ATTEMPTS) e.lockedUntil = now + LOCK_MS;
    this.entries.set(key, e);
  }

  reset(key: string): void {
    this.entries.delete(key);
  }
}
