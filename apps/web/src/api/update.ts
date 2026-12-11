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
  | { kind: 'timeout' }
  | { kind: 'restarting' }
  | { kind: 'busy'; message: string };

/** A dropped connection (not an HTTP answer) means the server is already going down: not an error. */
export async function runUpdate(): Promise<UpdateOutcome> {
  try {
    const res = await updateApi.run();
    return res.result === 'ok'
      ? { kind: 'ok' }
      : res.result === 'timeout'
        ? { kind: 'timeout' }
        : { kind: 'error', httpStatus: res.httpStatus };
  } catch (err) {
    if (err instanceof ApiError) return { kind: 'busy', message: err.message };
    return { kind: 'restarting' };
  }
}

/**
 * Polls /api/health while `active`. Done once the server answered again after it was unreachable
 * (or, when it never dropped, after it reports another version than before). Refreshes health + update status.
 */
export function useRestartWatch(active: boolean, versionBefore: string | undefined, intervalMs = 2000) {
  const qc = useQueryClient();
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!active) return;
    setDone(false);
    let wentDown = false;
    let stopped = false;
    const tick = async () => {
      try {
        const health = await fetchHealth();
        if (stopped) return;
        if (wentDown || (versionBefore !== undefined && health.version !== versionBefore)) {
          setDone(true);
          await qc.invalidateQueries({ queryKey: ['health'] });
          await qc.invalidateQueries({ queryKey: updateKeys.status });
          return;
        }
      } catch {
        wentDown = true;
      }
      if (!stopped) timer = setTimeout(() => void tick(), intervalMs);
    };
    let timer = setTimeout(() => void tick(), intervalMs);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [active, versionBefore, intervalMs, qc]);
  return done;
}
