/** HIVE-204: tray notifications for open questions, approvals and a lost connection. */
export type NotifyEvent = 'question' | 'permission' | 'disconnected';

export interface NotifyPrefs {
  notifyQuestions: boolean;
  notifyDisconnect: boolean;
}

const TEXT: Record<NotifyEvent, { title: string; body: string }> = {
  question: { title: 'Rückfrage offen', body: 'Ein Agent wartet auf deine Antwort.' },
  permission: { title: 'Freigabe offen', body: 'Ein Agent wartet auf deine Freigabe.' },
  disconnected: { title: 'Verbindung getrennt', body: 'Die Verbindung zum Server ist abgerissen.' },
};

/** Same event within this window shows only once (quick flapping). */
export const NOTIFY_DEBOUNCE_MS = 30_000;

export function createTrayNotifier(deps: {
  prefs: () => NotifyPrefs;
  show: (title: string, body: string) => void;
  now?: () => number;
}) {
  const now = deps.now ?? Date.now;
  const last = new Map<NotifyEvent, number>();
  return function notify(event: NotifyEvent): boolean {
    const p = deps.prefs();
    const enabled = event === 'disconnected' ? p.notifyDisconnect : p.notifyQuestions;
    if (!enabled) return false;
    const t = now();
    const prev = last.get(event);
    if (prev !== undefined && t - prev < NOTIFY_DEBOUNCE_MS) return false;
    last.set(event, t);
    deps.show(TEXT[event].title, TEXT[event].body);
    return true;
  };
}
