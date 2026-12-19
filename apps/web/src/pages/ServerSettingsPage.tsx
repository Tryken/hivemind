import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import {
  SetUpdateWebhookInputSchema,
  SetWeeklyBudgetInputSchema,
  STANDARD_GRANT_GROUPS,
  STANDARD_GRANT_ROLES,
  type DailyBudgetAction,
  type QueueState,
  type UpdateCheckError,
} from '@ab/shared';
import { runKeys, runsApi, useQueue } from '../api/runs';
import { useIsAdmin, useMe } from '../api/auth';
import { useProjects } from '../api/board';
import { useMachines } from '../api/machines';
import { ApiError } from '../api/client';
import { useHealth } from '../api/health';
import {
  runUpdate,
  updateApi,
  useRestartWatch,
  useSetUpdateStatus,
  useUpdateStatus,
  type UpdateOutcome,
} from '../api/update';
import { Button, EmptyState, ErrorState, Field, Input, Skeleton } from '../ui/components';
import { toast } from '../ui/toast';
import { GithubAccountsCard } from './GithubAccountsCard';

const CHECK_ERRORS: Record<UpdateCheckError, string> = {
  network: 'GitHub ist nicht erreichbar.',
  rate_limit: 'GitHub begrenzt die Anfragen gerade. Versuche es später erneut.',
  no_release: 'Es gibt noch kein Release.',
  invalid_response: 'GitHub hat eine unerwartete Antwort geliefert.',
};

const OUTCOME_TEXT = (o: UpdateOutcome): string => {
  switch (o.kind) {
    case 'ok':
      return 'Update ausgelöst. Der Server startet gleich neu …';
    case 'restarting':
      return 'Server startet neu …';
    case 'error':
      return o.httpStatus
        ? `Der Webhook hat mit HTTP ${o.httpStatus} geantwortet. Die Warteschlange läuft wieder.`
        : 'Der Webhook ist nicht erreichbar. Die Warteschlange läuft wieder.';
    case 'busy':
      return o.message;
  }
};

const formatElapsed = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} min`;

function WebhookForm({ configured, masked }: { configured: boolean; masked: string | null }) {
  const setStatus = useSetUpdateStatus();
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const save = async (url: string | null, done: string) => {
    setBusy(true);
    setError(undefined);
    try {
      setStatus(await updateApi.setWebhook(url));
      setValue('');
      toast.success(done);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Server nicht erreichbar');
    } finally {
      setBusy(false);
    }
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const parsed = SetUpdateWebhookInputSchema.safeParse({ url: value });
    if (!parsed.success || !value.trim()) return setError(parsed.success ? 'Webhook-Adresse fehlt' : parsed.error.issues[0]!.message);
    void save(parsed.data.url, 'Webhook gespeichert');
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-3" noValidate>
      <p className="m-0 text-[13px] text-ink-muted" data-testid="webhook-status">
        {configured ? `Webhook hinterlegt · ${masked ?? ''}` : 'Noch kein Webhook hinterlegt.'}
      </p>
      <Field label={configured ? 'Neue Webhook-Adresse' : 'Webhook-Adresse'} hint="Wird verschlüsselt gespeichert und nie wieder angezeigt." error={error}>
        <Input
          name="webhook"
          type="password"
          autoComplete="off"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          className="mono"
        />
      </Field>
      <div className="flex gap-2">
        <Button type="submit" variant="primary" loading={busy}>
          {configured ? 'Webhook ersetzen' : 'Webhook speichern'}
        </Button>
        {configured && (
          <Button variant="danger" disabled={busy} onClick={() => void save(null, 'Webhook entfernt')}>
            Webhook entfernen
          </Button>
        )}
      </div>
    </form>
  );
}

/** HIVE-49: developer settings, off by default */
function DevSettings({ autoUpdate, webhookConfigured }: { autoUpdate: boolean; webhookConfigured: boolean }) {
  const setStatus = useSetUpdateStatus();
  const [busy, setBusy] = useState(false);
  const toggle = async (enabled: boolean) => {
    setBusy(true);
    try {
      setStatus(await updateApi.setAuto(enabled));
      toast.success(enabled ? 'Auto-Update ist an' : 'Auto-Update ist aus');
    } catch (err) {
      toast.error('Speichern fehlgeschlagen', err instanceof Error ? err.message : undefined);
    } finally {
      setBusy(false);
    }
  };
  return (
    <fieldset className="m-0 flex flex-col gap-2 border-0 border-t border-line p-0 pt-4">
      <legend className="mb-2 text-[13px] font-semibold text-ink">Entwicklereinstellungen</legend>
      <label className="flex items-center gap-2 text-[14px] text-ink">
        <input
          name="autoUpdate"
          type="checkbox"
          checked={autoUpdate}
          disabled={busy}
          onChange={(e) => void toggle(e.target.checked)}
          className="h-4 w-4 accent-accent"
        />
        Auto-Update
      </label>
      <p className="m-0 text-[13px] text-ink-muted">
        Prüft alle 5 Minuten auf ein neues Release. Gibt es eins, starten keine neuen Agenten mehr, und sobald keiner mehr
        läuft, aktualisiert sich der Server selbst.
        {!webhookConfigured && ' Dafür braucht es einen Update-Webhook.'}
      </p>
    </fieldset>
  );
}

function UpdateCard() {
  const status = useUpdateStatus();
  const setStatus = useSetUpdateStatus();
  const health = useHealth();
  const [checking, setChecking] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [running, setRunning] = useState(false);
  const [outcome, setOutcome] = useState<UpdateOutcome>();
  const [versionBefore, setVersionBefore] = useState<string>();
  const [gaveUp, setGaveUp] = useState(false);
  const watching = (outcome?.kind === 'ok' || outcome?.kind === 'restarting') && !gaveUp;
  const watch = useRestartWatch(watching, versionBefore);
  const back = watch.done;

  // HIVE-50: no new version after the watch period: say so and lift the update pause
  useEffect(() => {
    if (!watch.timedOut) return;
    setGaveUp(true);
    void updateApi.abort().catch(() => undefined);
  }, [watch.timedOut]);

  const check = async () => {
    setChecking(true);
    try {
      setStatus(await updateApi.check());
    } catch (err) {
      toast.error('Prüfung fehlgeschlagen', err instanceof Error ? err.message : undefined);
    } finally {
      setChecking(false);
    }
  };

  const confirm = async () => {
    setRunning(true);
    const fresh = await status.refetch(); // counts may have changed while the dialog was open
    setVersionBefore(fresh.data?.current ?? status.data?.current);
    setGaveUp(false);
    setOutcome(await runUpdate());
    setConfirming(false);
    setRunning(false);
  };

  return (
    <section className="flex flex-col gap-4" aria-labelledby="server-update-title">
      <h2 id="server-update-title" className="m-0 text-[15px] font-semibold text-ink">
        Server-Updates
      </h2>
      {status.isPending ? (
        <div className="flex flex-col gap-3" aria-label="Lädt">
          <Skeleton className="h-8 w-2/3" />
          <Skeleton className="h-8 w-1/2" />
        </div>
      ) : status.isError ? (
        <ErrorState message={(status.error as Error).message} onRetry={() => void status.refetch()} />
      ) : (
        <>
          <p className="m-0 text-[13px] text-ink-muted" data-testid="version-line">
            Installierte Version: v{health.data?.version ?? status.data.current}
            {status.data.checkedAt && ` · zuletzt geprüft am ${new Date(status.data.checkedAt).toLocaleString('de-DE')}`}
          </p>
          {status.data.error && (
            <p role="alert" className="m-0 text-[13px] text-error">
              {CHECK_ERRORS[status.data.error]}
            </p>
          )}
          {status.data.updateAvailable ? (
            <p className="m-0 text-[14px] text-ink" data-testid="update-available">
              Version v{status.data.latest} ist verfügbar.
            </p>
          ) : (
            status.data.checkedAt &&
            !status.data.error && (
              <EmptyState icon={<span aria-hidden>✓</span>} title="Der Server ist aktuell" />
            )
          )}
          <div className="flex gap-2">
            <Button onClick={() => void check()} loading={checking}>
              Auf Updates prüfen
            </Button>
            {status.data.updateAvailable && status.data.webhookConfigured && (
              <Button
                variant="primary"
                disabled={status.data.running > 0 || watching}
                onClick={() => setConfirming(true)}
              >
                Server aktualisieren
              </Button>
            )}
          </div>
          {status.data.updateAvailable && status.data.running > 0 && (
            <p className="m-0 text-[13px] text-ink-muted">
              Das Update ist erst im Leerlauf möglich. Es laufen {status.data.running} Agenten.
            </p>
          )}
          {confirming && (
            <div role="alertdialog" aria-label="Server aktualisieren" className="flex flex-col gap-3 rounded-md border border-line bg-surface p-4">
              <p className="m-0 text-[14px] text-ink">
                Die Warteschlange wird pausiert und der Server startet neu. Es laufen {status.data.running} und es
                warten {status.data.queued} Runs. Wartende Runs bleiben erhalten und starten nach dem Neustart.
              </p>
              <div className="flex gap-2">
                <Button variant="primary" loading={running} onClick={() => void confirm()}>
                  Jetzt aktualisieren
                </Button>
                <Button disabled={running} onClick={() => setConfirming(false)}>
                  Abbrechen
                </Button>
              </div>
            </div>
          )}
          {outcome && (
            <p
              role={outcome.kind === 'error' || outcome.kind === 'busy' || gaveUp ? 'alert' : 'status'}
              className={`m-0 text-[13px] ${outcome.kind === 'error' || outcome.kind === 'busy' || gaveUp ? 'text-error' : 'text-ink-muted'}`}
              data-testid="update-outcome"
            >
              {back
                ? `Server ist wieder erreichbar · v${health.data?.version ?? ''}`
                : gaveUp
                  ? 'Der Server meldet nach 10 Minuten noch die alte Version. Prüfe das Deployment in Portainer. Die Warteschlange läuft wieder.'
                  : watching
                    ? `${OUTCOME_TEXT(outcome)} (${formatElapsed(watch.elapsedSeconds)})`
                    : OUTCOME_TEXT(outcome)}
            </p>
          )}
          <div className="border-t border-line pt-4">
            <WebhookForm configured={status.data.webhookConfigured} masked={status.data.webhookMasked} />
          </div>
          <DevSettings autoUpdate={status.data.autoUpdate} webhookConfigured={status.data.webhookConfigured} />
        </>
      )}
    </section>
  );
}

/** HIVE-65: agents stop starting from this weekly utilization; off by default */
function WeeklyBudgetCard() {
  const queue = useQueue();
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [value, setValue] = useState<string>();
  const current = queue.data?.weeklyBudget ?? null;
  const shown = value ?? (current === null ? '' : String(current));
  const save = async (percent: number | null) => {
    setBusy(true);
    try {
      client.setQueryData(runKeys.queue, await runsApi.setWeeklyBudget(percent));
      setValue(undefined);
      toast.success(percent === null ? 'Wochenbudget ist aus' : `Agenten pausieren ab ${percent} % Wochenauslastung`);
    } catch (err) {
      toast.error('Speichern fehlgeschlagen', err instanceof Error ? err.message : undefined);
    } finally {
      setBusy(false);
    }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const parsed = SetWeeklyBudgetInputSchema.safeParse({ percent: Number(shown) });
    if (!parsed.success || shown.trim() === '') return toast.error('Prozentwert zwischen 1 und 100 angeben');
    void save(parsed.data.percent);
  };
  return (
    <section className="flex flex-col gap-3" aria-labelledby="weekly-budget-title">
      <h2 id="weekly-budget-title" className="m-0 text-[15px] font-semibold text-ink">
        Wochenbudget für Agenten
      </h2>
      {queue.isPending ? (
        <Skeleton className="h-8 w-2/3" />
      ) : queue.isError ? (
        <ErrorState message={(queue.error as Error).message} onRetry={() => void queue.refetch()} />
      ) : (
        <form onSubmit={submit} className="flex flex-col gap-3" noValidate>
          <Field label="Agenten pausieren ab (% Wochenauslastung)" hint="Leer lassen oder entfernen: kein Budget. So bleibt für deine eigene Arbeit etwas übrig.">
            <div className="flex items-center gap-2">
              <Input
                name="weeklyBudget"
                inputMode="numeric"
                placeholder="z. B. 80"
                value={shown}
                onChange={(e) => setValue(e.target.value)}
                className="w-28"
              />
              <span className="text-ink-muted" data-testid="weekly-budget-unit">
                %
              </span>
            </div>
          </Field>
          <div className="flex gap-2">
            <Button type="submit" variant="primary" loading={busy}>
              Budget speichern
            </Button>
            {current !== null && (
              <Button disabled={busy} onClick={() => void save(null)}>
                Budget entfernen
              </Button>
            )}
          </div>
          {current !== null && <DailyBudgetControls queue={queue.data} />}
        </form>
      )}
    </section>
  );
}

/** HIVE-229: read-only list of the built-in commands that run without a permission request */
export function StandardGrantsCard() {
  return (
    <section className="flex flex-col gap-3 rounded-lg border border-line bg-surface p-5" aria-labelledby="std-grants-title">
      <h2 id="std-grants-title" className="m-0 text-[15px] font-semibold text-ink">
        Standard-Freigaben
      </h2>
      {STANDARD_GRANT_GROUPS.length === 0 ? (
        <p className="m-0 text-[13px] text-ink-muted">Keine Standard-Freigaben hinterlegt. Jeder Befehl außerhalb der Projektliste fragt nach.</p>
      ) : (
        <>
          <p className="m-0 text-[13px] text-ink-muted">
            Diese Befehle laufen für Entwickler, Reviewer und Designer ohne Rückfrage. Die Liste ist fest und lässt sich hier nicht ändern.
          </p>
          {STANDARD_GRANT_GROUPS.map((g) => (
            <div key={g.id} className="flex flex-col gap-2">
              <h3 className="m-0 mt-2 text-[12px] font-normal uppercase tracking-wide text-ink-faint">{g.title}</h3>
              {g.grants.map((x) => (
                <div key={x.command} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md bg-surface-sunken px-3 py-2">
                  <code className="min-w-0 flex-[1_1_220px] break-words font-mono text-[12px] text-ink">{x.command}</code>
                  <small className="min-w-0 flex-[1_1_180px] text-[12px] text-ink-muted">{x.description}</small>
                </div>
              ))}
              {g.note && <p className="m-0 text-[12px] text-ink-muted">{g.note}</p>}
            </div>
          ))}
          <ul className="m-0 flex list-none flex-wrap gap-1 p-0" aria-label="Gilt für">
            {STANDARD_GRANT_ROLES.map((r) => (
              <li key={r} className="rounded-md border border-line px-2 py-0.5 text-[11px] text-ink-muted">
                {r}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

/** HIVE-65: daily budget =(cap − total) ÷ days to reset; overrides hold for today only */
function DailyBudgetControls({ queue }: { queue: QueueState }) {
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [raise, setRaise] = useState('');
  const d = queue.daily;
  const send = async (body: DailyBudgetAction, ok: string) => {
    setBusy(true);
    try {
      client.setQueryData(runKeys.queue, await runsApi.dailyBudget(body));
      toast.success(ok);
    } catch (err) {
      toast.error('Speichern fehlgeschlagen', err instanceof Error ? err.message : undefined);
    } finally {
      setBusy(false);
    }
  };
  const fmt = (n: number) => n.toLocaleString('de-DE', { maximumFractionDigits: 1 });
  return (
    <div className="flex flex-col gap-2" role="group" aria-label="Tagesbudget">
      <h3 className="m-0 text-[13px] font-semibold text-ink">Tagesbudget</h3>
      <p className="m-0 text-[13px] text-ink-muted">
        {d === null || d === undefined
          ? 'Sobald die Wochenauslastung bekannt ist, wird das Tagesbudget berechnet.'
          : !d.enabled
            ? 'Das Tagesbudget ist ausgeschaltet.'
            : `Heute ${fmt(d.used)} von ${fmt(d.allowance + (d.override === 'raise' ? (d.raisedBy ?? 0) : 0))} % verbraucht${d.override === 'off' ? ' (heute übersteuert: aus)' : ''}.`}
      </p>
      <div className="flex flex-wrap items-end gap-2">
        <Button disabled={busy || !d?.enabled} onClick={() => void send({ action: 'today_off' }, 'Tagesbudget gilt heute nicht')}>
          Für heute ausschalten
        </Button>
        <Input
          aria-label="Prozentpunkte zum Anheben"
          inputMode="decimal"
          className="w-24"
          value={raise}
          onChange={(e) => setRaise(e.target.value)}
        />
        <Button
          disabled={busy || !d?.enabled}
          onClick={() => {
            const percent = Number(raise.replace(',', '.'));
            if (!(percent >= 0.5 && percent <= 100)) return toast.error('Prozentpunkte zwischen 0,5 und 100 angeben');
            void send({ action: 'raise', percent }, `Tagesbudget heute um ${percent} % angehoben`);
          }}
        >
          Für heute anheben
        </Button>
        {d?.override && (
          <Button disabled={busy} onClick={() => void send({ action: 'reset' }, 'Übersteuerung zurückgenommen')}>
            Übersteuerung zurücknehmen
          </Button>
        )}
        <Button
          disabled={busy}
          onClick={() =>
            void (d?.enabled === false
              ? send({ action: 'enable' }, 'Tagesbudget ist an')
              : send({ action: 'disable' }, 'Tagesbudget ist aus'))
          }
        >
          {d?.enabled === false ? 'Tagesbudget einschalten' : 'Tagesbudget ausschalten'}
        </Button>
      </div>
    </div>
  );
}

/** HIVE-91: all projects with machine and run location; links to the project settings. */
function ProjectsCard() {
  const projects = useProjects();
  const machines = useMachines();
  const machineName = (id: string | null) => machines.data?.find((m) => m.id === id)?.name ?? 'Kein Rechner';
  return (
    <section className="flex flex-col gap-3 rounded-lg border border-line bg-surface p-5" aria-labelledby="projects-title">
      <h2 id="projects-title" className="heading m-0 text-ink">
        Projekte
      </h2>
      {projects.isPending ? (
        <Skeleton className="h-16 w-full" />
      ) : projects.isError ? (
        <ErrorState message={(projects.error as Error).message} onRetry={() => void projects.refetch()} />
      ) : projects.data.length === 0 ? (
        <EmptyState icon={<span aria-hidden>📁</span>} title="Keine Projekte" description="Lege auf der Startseite ein Projekt an." />
      ) : (
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {projects.data.map((p) => (
            <li key={p.id} className="flex items-center justify-between gap-3 text-[13px]">
              <Link to={`/p/${p.key}/settings`} className="text-ink no-underline hover:underline">
                {p.name} <span className="mono text-ink-muted">{p.key}</span>
              </Link>
              <span className="text-ink-muted">
                {machineName(p.machineId)} · {p.runLocation === 'server' ? 'Server' : 'Rechner'}
                {p.paused ? ' · pausiert' : ''}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** HIVE-16: global server settings, admins only. The server enforces the role; this page is comfort. */
export function ServerSettingsPage() {
  const me = useMe();
  const admin = useIsAdmin();
  return (
    <div className="mx-auto flex w-full max-w-[720px] flex-col gap-6 px-6 py-8">
      <Link to="/" className="inline-flex items-center gap-1 text-[13px] text-ink-muted no-underline hover:text-ink">
        <ArrowLeft size={14} /> Zurück zu den Projekten
      </Link>
      <div>
        <div className="small text-ink-muted">Hivemind</div>
        <h1 className="display m-0">Server-Einstellungen</h1>
      </div>
      {me.isPending ? (
        <Skeleton className="h-8 w-2/3" />
      ) : admin ? (
        <>
          <WeeklyBudgetCard />
          <StandardGrantsCard />
          <ProjectsCard />
          <GithubAccountsCard />
          <UpdateCard />
        </>
      ) : (
        <EmptyState icon={<span aria-hidden>🔒</span>} title="Nur für Admins" description="Server-Einstellungen darf nur ein Admin ändern." />
      )}
    </div>
  );
}
