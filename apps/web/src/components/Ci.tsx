import { Link } from 'react-router-dom';
import { Check, Hourglass, Loader2, Minus, X } from 'lucide-react';
import type { TicketCiRun, TicketCiState } from '@ab/shared';
import { useProjectCi, useRunCi, useTicketCi } from '../api/ci';
import { Button, ErrorState, Skeleton } from '../ui/components';
import { toast } from '../ui/toast';

const STATE: Record<TicketCiState, { label: string; tone: string; Icon: typeof Check }> = {
  running: { label: 'CI läuft', tone: 'text-run bg-run-soft', Icon: Loader2 },
  success: { label: 'CI grün', tone: 'text-done bg-done-soft', Icon: Check },
  failure: { label: 'CI rot', tone: 'text-error bg-error-soft', Icon: X },
  none: { label: 'Keine CI', tone: 'text-ink-faint bg-surface-sunken', Icon: Minus },
};

const time = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : null;

const duration = (sec: number | null) => (sec == null ? null : sec < 60 ? `${sec} s` : `${Math.floor(sec / 60)} min ${sec % 60} s`);

/** Form + colour, never colour alone (circle spinner, tick, cross, dash). */
export function CiIcon({ state, checkedAt, withText }: { state: TicketCiState; checkedAt?: string | null; withText?: boolean }) {
  const { label, tone, Icon } = STATE[state];
  const at = time(checkedAt ?? null);
  const text = at ? `${label}, Stand ${at}` : label;
  const icon = <Icon size={withText ? 12 : 14} aria-hidden className={state === 'running' ? 'animate-spin motion-reduce:animate-none' : ''} />;
  if (withText)
    return (
      <span role="img" aria-label={text} title={text} className={`inline-flex h-5 flex-none items-center gap-1 rounded-sm px-2 text-[12px] font-semibold ${tone}`}>
        {icon}
        <span aria-hidden>{label}</span>
      </span>
    );
  return (
    <span role="img" aria-label={text} title={text} className={`inline-flex h-5 w-5 flex-none items-center justify-center rounded-pill ${tone}`}>
      {icon}
    </span>
  );
}

/** Card icon: nothing without GitHub link or branch lookup result. */
export function CardCi({ projectKey, ticketKey }: { projectKey: string; ticketKey: string }) {
  const q = useProjectCi(projectKey);
  const item = q.data?.linked ? q.data.tickets?.[ticketKey] : undefined;
  if (!item) return null;
  if (item.state === 'failure')
    return (
      <span className="inline-flex flex-none flex-col items-center gap-0.5">
        <CiIcon state={item.state} checkedAt={item.checkedAt} />
        <span aria-hidden className="text-[10px] font-semibold leading-none text-error">
          CI rot
        </span>
      </span>
    );
  return <CiIcon state={item.state} checkedAt={item.checkedAt} />;
}

const clock = (iso: string) => new Date(iso).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });

/** HIVE-169: card state "Wartet auf CI" (branch, start time). Only fetches while the project reports a running CI. */
export function CardCiWait({ projectKey, ticketKey }: { projectKey: string; ticketKey: string }) {
  const project = useProjectCi(projectKey);
  const running = project.data?.linked === true && project.data.tickets?.[ticketKey]?.state === 'running';
  const q = useTicketCi(ticketKey, running);
  if (!running) return null;
  if (q.isPending)
    return (
      <div role="status" aria-label="CI-Status lädt" aria-busy="true">
        <Skeleton className="h-14 w-full motion-reduce:animate-none" />
      </div>
    );
  if (q.isError || q.data.error)
    return (
      <div className="flex flex-col items-start gap-1" onClick={(e) => e.stopPropagation()}>
        <div role="alert" className="flex w-full min-w-0 items-start gap-2 rounded-md bg-error-soft px-3 py-2">
          <span className="inline-flex h-5 w-5 flex-none items-center justify-center rounded-pill bg-error-soft text-error">
            <X size={14} aria-hidden />
          </span>
          <div className="flex min-w-0 flex-col gap-1">
            <b className="text-[12px] text-error">CI-Status nicht abrufbar</b>
            <small className="break-words text-[12px] text-ink-muted">GitHub antwortet nicht.</small>
          </div>
        </div>
        <button type="button" className="min-h-[44px] cursor-pointer text-[12px] text-accent-text" onClick={() => void q.refetch()}>
          Erneut laden
        </button>
      </div>
    );
  const run = q.data.runs.find((r) => r.status !== 'completed');
  if (!run)
    return (
      <div className="flex w-full min-w-0 items-start gap-2 rounded-md bg-surface-sunken px-3 py-2">
        <span className="inline-flex h-5 w-5 flex-none items-center justify-center rounded-pill bg-surface-sunken text-ink-faint">
          <Minus size={14} aria-hidden />
        </span>
        <div className="flex min-w-0 flex-col gap-1">
          <b className="text-[12px] text-ink-muted">Kein Lauf</b>
          <small className="break-words text-[12px] text-ink-muted">Für diesen Branch läuft keine CI.</small>
        </div>
      </div>
    );
  const since = run.at ? `Gestartet um ${clock(run.at)}` : 'Gestartet';
  return (
    <div role="status" className="flex w-full min-w-0 items-start gap-2 rounded-md bg-wait-soft px-3 py-2">
      <span className="inline-flex h-5 w-5 flex-none items-center justify-center rounded-pill bg-wait-soft text-wait">
        <Hourglass size={14} aria-hidden />
      </span>
      <div className="flex min-w-0 flex-col gap-1">
        <b className="text-[12px] text-wait">Wartet auf CI</b>
        {q.data.branch && <span className="mono break-words text-[12px] text-ink">{q.data.branch}</span>}
        <small className="text-[12px] text-ink-muted">{since}</small>
      </div>
    </div>
  );
}

function RunRow({ run }: { run: TicketCiRun }) {
  const state: TicketCiState = run.status !== 'completed' ? 'running' : run.conclusion === 'success' ? 'success' : run.conclusion === 'failure' ? 'failure' : 'none';
  const bad = state === 'failure';
  const parts = [state === 'running' ? 'läuft' : (run.conclusion ?? ''), duration(run.durationSec), time(run.at)].filter(Boolean);
  return (
    <li className={`flex min-w-0 items-start gap-3 rounded-lg border bg-surface px-4 py-3 ${bad ? 'border-error' : 'border-line'}`}>
      <CiIcon state={state} withText />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <b className="break-words text-[13px]">{run.name}</b>
        <small className="break-words text-[12px] text-ink-muted">{parts.join(' · ')}</small>
        {run.failedStep && <small className="break-words text-[12px] font-semibold text-error">Fehlgeschlagen: {run.failedStep}</small>}
        {run.url && (
          <a href={run.url} target="_blank" rel="noreferrer" className="inline-flex min-h-[44px] items-center text-[12px] text-accent-text no-underline">
            Auf GitHub ansehen
          </a>
        )}
      </div>
    </li>
  );
}

/** HIVE-132: section "Builds" of the ticket detail. */
export function BuildsSection({ ticketKey, projectKey }: { ticketKey: string; projectKey: string }) {
  const q = useTicketCi(ticketKey);
  const run = useRunCi(ticketKey, projectKey);
  const start = (workflow: 'CI' | 'Update screenshots', done: string) =>
    run.mutate({ workflow }, { onSuccess: () => toast.success(done), onError: (e) => toast.error((e as Error).message) });

  let body;
  if (q.isPending)
    body = (
      <div role="status" aria-label="Builds laden" className="flex flex-col gap-2">
        <Skeleton className="h-16 w-full motion-reduce:animate-none" />
        <Skeleton className="h-16 w-full motion-reduce:animate-none" />
      </div>
    );
  else if (q.isError) body = <ErrorState message="Builds nicht verfügbar" onRetry={() => void q.refetch()} />;
  else if (!q.data.linked)
    body = (
      <div className="flex flex-col items-start gap-2 rounded-lg border border-dashed border-line px-4 py-3 text-[13px] text-ink-muted">
        <b className="text-[14px] text-ink">GitHub nicht verbunden</b>
        <span>Verbinde das Projekt mit einem Repository, dann siehst du hier die Builds.</span>
        <Link to={`/p/${projectKey}/settings/github`} className="text-accent-text">
          Zu den Einstellungen
        </Link>
      </div>
    );
  else {
    const d = q.data;
    body = (
      <>
        {d.error && (
          <div role="alert" className="flex flex-col gap-1 rounded-lg border border-error bg-error-soft px-4 py-3 text-[13px]">
            <b className="text-error">GitHub nicht erreichbar</b>
            <span className="break-words text-ink-muted">
              {d.error}
              {d.checkedAt ? `. Stand vom ${time(d.checkedAt)}` : ''}
            </span>
            <Button className="min-h-[44px] self-start" onClick={() => void q.refetch()}>
              Erneut versuchen
            </Button>
          </div>
        )}
        {d.runs.length === 0 && !d.error ? (
          <div className="flex flex-col gap-1 rounded-lg border border-dashed border-line px-4 py-3 text-[13px] text-ink-muted">
            <b className="text-[14px] text-ink">Noch keine Läufe</b>
            <span>{d.branch ? `Auf ${d.branch} ist noch keine CI gelaufen.` : 'Das Ticket hat noch keinen Branch.'}</span>
          </div>
        ) : (
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {d.runs.map((r, i) => (
              <RunRow key={`${r.name}-${r.at}-${i}`} run={r} />
            ))}
          </ul>
        )}
      </>
    );
  }

  const enabled = !!q.data?.linked && !!q.data.branch;
  return (
    <section aria-label="Builds" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="heading m-0">Builds</h2>
        {q.data?.state === 'running' && (
          <span role="status" className="inline-flex items-center gap-1 text-[12px] text-ink-muted">
            <i aria-hidden className="h-2 w-2 animate-pulse rounded-pill bg-run motion-reduce:animate-none" />
            Aktualisiert alle 30 s
          </span>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" className="min-h-[44px]" disabled={!enabled || run.isPending} onClick={() => start('CI', 'CI gestartet')}>
          CI starten
        </Button>
        <Button className="min-h-[44px]" disabled={!enabled || run.isPending} onClick={() => start('Update screenshots', 'Screenshots werden neu erzeugt')}>
          Screenshots neu erzeugen
        </Button>
      </div>
      {body}
    </section>
  );
}
