import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { UpdateStatus, UpdateTriggerResult } from '@ab/shared';
import { api, ApiError } from './client';
import { fetchHealth } from './health';

export const updateKeys = { status: ['server', 'update'] as const };

/** HIVE-16: admin-only endpoints. The webhook URL is write-only; the API returns configured + masked host. */
export const updateApi = {
  status: () => api<UpdateStatus>('/server/update'),
  check: () => api<UpdateStatus>('/server/update/check', { method: 'POST' }),
  setWebhook: (url: string | null) => api<UpdateStatus>('/server/update/webhook', { method: 'PUT', body: { url } }),
  abort: () => api<void>('/server/update/abort', { method: 'POST' }),
  run: () => api<UpdateTriggerResult>('/server/update/run', { method: 'POST' }),
  setAuto: (enabled: boolean) => api<UpdateStatus>('/server/update/auto', { method: 'PUT', body: { enabled } }),
};

export const useUpdateStatus = () => useQuery({ queryKey: updateKeys.status, queryFn: updateApi.status });

export function useSetUpdateStatus() {
  const qc = useQueryClient();
  return (s: UpdateStatus) => qc.setQueryData(updateKeys.status, s);
}

/** What the UI shows after the click: separate outcomes, never the URL. */
export type UpdateOutcome =
  | { kind: 'ok' }
  | { kind: 'error'; httpStatus: number | null }
  | { kind: 'restarting' }
  | { kind: 'busy'; message: string };

/** A dropped connection (not an HTTP answer) means the server is already going down: not an error. */
export async function runUpdate(): Promise<UpdateOutcome> {
  try {
    const res = await updateApi.run();
    return res.result === 'ok'
      ? { kind: 'ok' }
      : res.result === 'timeout'
        ? { kind: 'restarting' } // HIVE-50: no answer in time means the update is under way
        : { kind: 'error', httpStatus: res.httpStatus };
  } catch (err) {
    if (err instanceof ApiError) return { kind: 'busy', message: err.message };
    return { kind: 'restarting' };
  }
}

/** HIVE-50: Portainer needs a while to pull the image, stop the old and start the new container */
export const RESTART_WATCH_TIMEOUT_MS = 10 * 60 * 1000;

export interface RestartWatch {
  done: boolean;
  timedOut: boolean;
  elapsedSeconds: number;
}

/**
 * Polls /api/health while `active`. Done only once the server reports another version than before; a short
 * outage alone does not count. After `timeoutMs` it gives up (timedOut). Refreshes health + update status.
 */
export function useRestartWatch(
  active: boolean,
  versionBefore: string | undefined,
  intervalMs = 2000,
  timeoutMs = RESTART_WATCH_TIMEOUT_MS,
): RestartWatch {
  const qc = useQueryClient();
  const [state, setState] = useState<RestartWatch>({ done: false, timedOut: false, elapsedSeconds: 0 });
  useEffect(() => {
    if (!active) return;
    setState({ done: false, timedOut: false, elapsedSeconds: 0 });
    const started = Date.now();
    let stopped = false;
    const tick = async () => {
      try {
        const health = await fetchHealth();
        if (stopped) return;
        if (versionBefore !== undefined && health.version !== versionBefore) {
          setState((s) => ({ ...s, done: true }));
          await qc.invalidateQueries({ queryKey: ['health'] });
          await qc.invalidateQueries({ queryKey: updateKeys.status });
          return;
        }
      } catch {
        // the server is down while it restarts: keep waiting
      }
      if (stopped) return;
      const elapsedSeconds = Math.floor((Date.now() - started) / 1000);
      if (Date.now() - started >= timeoutMs) return setState((s) => ({ ...s, timedOut: true, elapsedSeconds }));
      setState((s) => ({ ...s, elapsedSeconds }));
      timer = setTimeout(() => void tick(), intervalMs);
    };
    let timer = setTimeout(() => void tick(), intervalMs);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [active, versionBefore, intervalMs, timeoutMs, qc]);
  return state;
}
