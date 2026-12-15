import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { PushPrefs, PushState } from '@ab/shared';
import { api } from './client';

export const pushKeys = { state: ['push', 'state'] as const };

/** HIVE-104: Web Push needs a service worker, PushManager and Notification (iPhone: only as home-screen app, iOS 16.4+). */
export const pushSupported = (): boolean =>
  typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

export const ASKED_KEY = 'hivemind.push.asked';

const keyBytes = (b64: string): Uint8Array<ArrayBuffer> => {
  const bin = atob(b64.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
};

async function browserSubscription(): Promise<PushSubscription | null> {
  if (!pushSupported()) return null;
  const reg = await navigator.serviceWorker.ready;
  return reg.pushManager.getSubscription();
}

export const pushApi = {
  /** State of this device: subscribed only if the browser holds a subscription the server knows. */
  async state(): Promise<PushState & { permission: NotificationPermission | 'unsupported' }> {
    if (!pushSupported()) return { subscribed: false, prefs: allOn, permission: 'unsupported' };
    const sub = await browserSubscription();
    const state = await api<PushState>(`/push/state${sub ? `?endpoint=${encodeURIComponent(sub.endpoint)}` : ''}`);
    return { ...state, permission: Notification.permission };
  },
  /** Must run from a click (iOS). Asks for permission, subscribes the browser, registers the device at the server. */
  async enable(): Promise<'ok' | 'denied'> {
    if ((await Notification.requestPermission()) !== 'granted') return 'denied';
    const reg = await navigator.serviceWorker.ready;
    const { publicKey } = await api<{ publicKey: string }>('/push/key');
    const sub =
      (await reg.pushManager.getSubscription()) ??
      (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) }));
    const json = sub.toJSON();
    await api('/push/subscribe', { method: 'POST', body: { endpoint: json.endpoint, keys: json.keys } });
    return 'ok';
  },
  async disable(): Promise<void> {
    const sub = await browserSubscription();
    if (!sub) return;
    await api<void>('/push/subscribe', { method: 'DELETE', body: { endpoint: sub.endpoint } });
    await sub.unsubscribe();
  },
  async setPrefs(prefs: PushPrefs): Promise<PushState> {
    const sub = await browserSubscription();
    return api<PushState>('/push/prefs', { method: 'PUT', body: { endpoint: sub?.endpoint, prefs } });
  },
};

const allOn: PushPrefs = { question: true, approval: true, ready: true, failed: true, limit: true };

export const usePushState = () => useQuery({ queryKey: pushKeys.state, queryFn: pushApi.state });
export const useRefreshPush = () => {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: pushKeys.state });
};
