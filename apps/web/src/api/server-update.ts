import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ServerUpdateAccepted, ServerUpdateInfo } from '@ab/shared';
import { api, ApiError } from './client';
import { fetchHealth } from './health';

export const POLL_INTERVAL_MS = 3_000;
export const POLL_TIMEOUT_MS = 5 * 60_000;

export const serverUpdateApi = {
  info: () => api<ServerUpdateInfo>('/server/update'),
  trigger: () => api<ServerUpdateAccepted>('/server/update', { method: 'POST' }),
};

export const useServerUpdateInfo = () =>
  useQuery({ queryKey: ['server', 'update'], queryFn: serverUpdateApi.info, retry: false });

export interface PollDeps {
  health: () => Promise<{ version: string }>;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
  intervalMs?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
}

/** Polls /api/health until another version answers. Errors (server restarting, proxy 502) just mean "not yet". */
export async function pollForNewVersion(oldVersion: string, d: PollDeps): Promise<string | null> {
  const start = d.now();
  const timeout = d.timeoutMs ?? POLL_TIMEOUT_MS;
  while (d.now() - start < timeout) {
    if (d.signal?.aborted) return null;
    await d.sleep(d.intervalMs ?? POLL_INTERVAL_MS);
    if (d.signal?.aborted) return null;
    try {
      const { version } = await d.health();
      if (version !== oldVersion) return version;
    } catch {
      // not reachable right now
    }
  }
  return null;
}

export type UpdateState =
  | { phase: 'idle' }
  | { phase: 'starting' }
  | { phase: 'restarting' }
  | { phase: 'done'; version: string }
  | { phase: 'error'; message: string };

export const TIMEOUT_MESSAGE =
  'Der Server hat nach 5 Minuten keine neue Version gemeldet. Prüfe den Stack in Portainer.';

/** Triggers the update and waits for the new version. A 4xx/5xx from the server is an error; a network break means "running". */
export function useServerUpdate(currentVersion: string | undefined) {
  const [state, setState] = useState<UpdateState>({ phase: 'idle' });
  const abort = useRef<AbortController>();
  useEffect(() => () => abort.current?.abort(), []);

  const start = useCallback(async () => {
    abort.current?.abort();
    const ctl = new AbortController();
    abort.current = ctl;
    setState({ phase: 'starting' });
    let from = currentVersion;
    try {
      const res = await serverUpdateApi.trigger();
      from = res.version;
    } catch (e) {
      if (e instanceof ApiError) return setState({ phase: 'error', message: e.message });
      // connection dropped after sending: the container is restarting
    }
    setState({ phase: 'restarting' });
    const version = await pollForNewVersion(from ?? '', {
      health: () => fetchHealth(),
      sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
      now: Date.now,
      signal: ctl.signal,
    });
    if (ctl.signal.aborted) return;
    setState(version ? { phase: 'done', version } : { phase: 'error', message: TIMEOUT_MESSAGE });
  }, [currentVersion]);

  return { state, start };
}
