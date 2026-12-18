import { readFileSync, writeFileSync } from 'node:fs';

/** HIVE-232: restart watchdog. A scheduled task starts the app with --watchdog every 5 minutes. */
export const WATCHDOG_TASK = 'Hivemind-Waechter';
export const WATCHDOG_INTERVAL_MIN = 5;
export const MAX_RESTARTS = 3;
export const RESTART_WINDOW_MS = 10 * 60_000;

export interface WatchdogState {
  /** timestamps (ms) of watchdog restarts */
  restarts: number[];
  /** loop protection fired: no more restarts until the user starts the app by hand */
  halted: boolean;
}

export type WatchdogAction = 'none' | 'restart' | 'stop';

export const emptyState = (): WatchdogState => ({ restarts: [], halted: false });

/**
 * crashed = the "running" flag of the last run is still there (a clean exit removes it).
 * Max MAX_RESTARTS restarts in RESTART_WINDOW_MS; the next one stops the watchdog.
 */
export function decideWatchdog(
  crashed: boolean,
  state: WatchdogState,
  now = Date.now(),
): { action: WatchdogAction; state: WatchdogState } {
  const recent = state.restarts.filter((t) => now - t >= 0 && now - t < RESTART_WINDOW_MS);
  if (!crashed || state.halted) return { action: 'none', state: { ...state, restarts: recent } };
  if (recent.length >= MAX_RESTARTS) return { action: 'stop', state: { restarts: recent, halted: true } };
  return { action: 'restart', state: { restarts: [...recent, now], halted: false } };
}

export function loadWatchdogState(path: string): WatchdogState {
  try {
    const v = JSON.parse(readFileSync(path, 'utf8')) as Partial<WatchdogState>;
    return {
      restarts: Array.isArray(v.restarts) ? v.restarts.filter((n): n is number => typeof n === 'number') : [],
      halted: v.halted === true,
    };
  } catch {
    return emptyState();
  }
}

export function saveWatchdogState(path: string, state: WatchdogState): void {
  try {
    writeFileSync(path, JSON.stringify(state));
  } catch {
    /* best effort */
  }
}

/** schtasks arguments: create (every 5 min, current user, no admin) or delete the task */
export function taskArgs(enabled: boolean, exePath: string): string[] {
  if (!enabled) return ['/Delete', '/TN', WATCHDOG_TASK, '/F'];
  return [
    '/Create',
    '/TN',
    WATCHDOG_TASK,
    '/SC',
    'MINUTE',
    '/MO',
    String(WATCHDOG_INTERVAL_MIN),
    '/TR',
    `"${exePath}" --watchdog --hidden`,
    '/F',
  ];
}
