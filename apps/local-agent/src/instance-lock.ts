import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';

/** how long a fresh update marker lets the new app wait for the old one to exit */
export const UPDATE_WAIT_MS = 2 * 60_000;
const RETRY_MS = 1_000;

/** Written right before the silent install; the app the installer starts afterwards finds it. */
export function writeUpdateMarker(path: string, now = Date.now()): void {
  try {
    writeFileSync(path, String(now));
  } catch {
    /* best effort */
  }
}

/** true while an update started less than UPDATE_WAIT_MS ago */
export function updateInProgress(path: string, now = Date.now()): boolean {
  try {
    if (!existsSync(path)) return false;
    const at = Number(readFileSync(path, 'utf8'));
    return Number.isFinite(at) && now - at >= 0 && now - at < UPDATE_WAIT_MS;
  } catch {
    return false;
  }
}

export function clearUpdateMarker(path: string): void {
  try {
    unlinkSync(path);
  } catch {
    /* already gone */
  }
}

export interface LockDeps {
  /** Electron's requestSingleInstanceLock; the data tells the old instance this is a retry, not a user start */
  request: (data: { retry: number }) => boolean;
  marker: string;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

/**
 * Single instance lock. After an update the installer starts the new app while the old one may still be
 * shutting down (it stops its agents first); without waiting, the new app would quit at once and nothing runs.
 * So with a fresh update marker it retries until the old app is gone (at most UPDATE_WAIT_MS).
 */
export async function acquireInstanceLock(d: LockDeps): Promise<boolean> {
  const now = d.now ?? Date.now;
  const sleep = d.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const started = now();
  for (let retry = 0; ; retry++) {
    if (d.request({ retry })) {
      clearUpdateMarker(d.marker);
      return true;
    }
    if (!updateInProgress(d.marker, now()) || now() - started >= UPDATE_WAIT_MS) return false;
    await sleep(RETRY_MS);
  }
}
