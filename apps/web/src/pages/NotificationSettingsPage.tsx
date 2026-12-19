import { useState } from 'react';
import { PageContainer } from '../components/PageContainer';
import { BellOff, BellRing } from 'lucide-react';
import { PUSH_TYPES, type PushPrefs, type PushType } from '@ab/shared';
import { ASKED_KEY, pushApi, pushSupported, usePushState, useRefreshPush } from '../api/push';
import { Button, EmptyState, ErrorState, Skeleton } from '../ui/components';
import { toast } from '../ui/toast';

export const PUSH_LABELS: Record<PushType, { title: string; hint: string }> = {
  question: { title: 'Rückfragen', hint: 'Ein Agent braucht eine Antwort von dir.' },
  approval: { title: 'Freigaben', hint: 'Ein Agent bittet um die Freigabe eines Befehls.' },
  ready: { title: 'Bereit zum Testen', hint: 'Ein Ticket ist fertig und wartet auf dich.' },
  failed: { title: 'Fehler', hint: 'Ein Lauf ist fehlgeschlagen.' },
  limit: { title: 'Limit erreicht', hint: 'Die Warteschlange pausiert wegen eines Limits.' },
};

const errText = (err: unknown) => (err instanceof Error ? err.message : undefined);

/** HIVE-104: push settings of this device: enable/disable and one switch per kind (all on by default). */
export function NotificationSettingsPage() {
  const state = usePushState();
  const refresh = useRefreshPush();
  const [busy, setBusy] = useState(false);

  const run = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await fn();
      await refresh();
      toast.success(done);
    } catch (err) {
      toast.error('Das hat nicht geklappt', errText(err));
    } finally {
      setBusy(false);
    }
  };
  const enable = () =>
    run(async () => {
      localStorage.setItem(ASKED_KEY, '1');
      if ((await pushApi.enable()) === 'denied') throw new Error('Die Erlaubnis wurde abgelehnt. Ändere sie in den Browser-Einstellungen.');
    }, 'Benachrichtigungen sind an');
  const toggle = (type: PushType, on: boolean, prefs: PushPrefs) =>
    run(() => pushApi.setPrefs({ ...prefs, [type]: on }), on ? `${PUSH_LABELS[type].title} sind an` : `${PUSH_LABELS[type].title} sind aus`);

  return (
    <PageContainer className="gap-6">
      <h1 className="title m-0">Benachrichtigungen</h1>
      <section className="flex flex-col gap-4 rounded-lg border border-line bg-surface p-4" aria-labelledby="push-title">
        <h2 id="push-title" className="heading m-0">
          Push auf dieses Gerät
        </h2>
        {state.isPending ? (
          <div role="status" aria-label="Lädt" className="flex flex-col gap-3">
            <Skeleton className="h-8 w-2/3" />
            <Skeleton className="h-8 w-full" />
          </div>
        ) : state.isError ? (
          <ErrorState message="Benachrichtigungen konnten nicht geladen werden" onRetry={() => void state.refetch()} />
        ) : !pushSupported() || state.data.permission === 'unsupported' ? (
          <EmptyState
            icon={<BellOff size={18} />}
            title="Push geht hier nicht"
            description="Auf dem iPhone ab iOS 16.4 klappt es nur, wenn du Hivemind zum Home-Bildschirm hinzufügst und von dort öffnest."
          />
        ) : state.data.permission === 'denied' ? (
          <EmptyState
            icon={<BellOff size={18} />}
            title="Erlaubnis abgelehnt"
            description="Erlaube Benachrichtigungen für Hivemind in den Einstellungen des Browsers oder Handys und lade die Seite neu."
          />
        ) : !state.data.subscribed ? (
          <EmptyState
            icon={<BellRing size={18} />}
            title="Benachrichtigungen sind aus"
            description="Aktiviere sie, um auch bei geschlossener App von Rückfragen, Freigaben und fertigen Tickets zu erfahren."
            action={
              <Button variant="primary" loading={busy} onClick={() => void enable()}>
                Benachrichtigungen aktivieren
              </Button>
            }
          />
        ) : (
          <>
            <ul className="m-0 flex list-none flex-col p-0">
              {PUSH_TYPES.map((type) => (
                <li key={type} className="border-t border-line py-3 first:border-t-0">
                  <label className="flex items-center gap-3">
                    <input
                      type="checkbox"
                      role="switch"
                      name={type}
                      checked={state.data.prefs[type]}
                      disabled={busy}
                      onChange={(e) => void toggle(type, e.target.checked, state.data.prefs)}
                      className="h-4 w-4 accent-accent"
                    />
                    <span className="flex-1">
                      <span className="body-strong block">{PUSH_LABELS[type].title}</span>
                      <span className="small block text-ink-muted">{PUSH_LABELS[type].hint}</span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
            <Button variant="danger" className="self-start" loading={busy} onClick={() => void run(pushApi.disable, 'Benachrichtigungen sind aus')}>
              Auf diesem Gerät abmelden
            </Button>
          </>
        )}
      </section>
    </PageContainer>
  );
}

/** Asks once at the first visit (a click is needed on iOS); "Später" is remembered, the settings stay reachable. */
export function PushPrompt() {
  const [open, setOpen] = useState(
    () => pushSupported() && Notification.permission === 'default' && !localStorage.getItem(ASKED_KEY),
  );
  const refresh = useRefreshPush();
  const [busy, setBusy] = useState(false);
  if (!open) return null;
  const close = () => {
    localStorage.setItem(ASKED_KEY, '1');
    setOpen(false);
  };
  const enable = async () => {
    setBusy(true);
    try {
      if ((await pushApi.enable()) === 'ok') toast.success('Benachrichtigungen sind an');
      await refresh();
    } catch (err) {
      toast.error('Aktivieren fehlgeschlagen', errText(err));
    } finally {
      setBusy(false);
      close();
    }
  };
  return (
    <div role="dialog" aria-modal="true" aria-labelledby="push-prompt-title" className="fixed inset-0 z-50 grid place-items-center bg-ink/40 p-4">
      <div className="flex w-full max-w-[420px] flex-col gap-4 rounded-lg border border-line bg-surface p-5">
        <h2 id="push-prompt-title" className="heading m-0">
          Benachrichtigungen aktivieren?
        </h2>
        <p className="m-0 text-ink-muted">
          Hivemind meldet sich bei Rückfragen, Freigaben, fertigen Tickets, Fehlern und Limits, auch wenn die App geschlossen ist. Welche
          Arten du bekommst, stellst du jederzeit in den Einstellungen ein.
        </p>
        <div className="flex justify-end gap-2">
          <Button onClick={close} disabled={busy}>
            Später
          </Button>
          <Button variant="primary" loading={busy} onClick={() => void enable()}>
            Aktivieren
          </Button>
        </div>
      </div>
    </div>
  );
}
