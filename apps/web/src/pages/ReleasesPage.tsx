import { useState } from 'react';
import { PageContainer } from '../components/PageContainer';
import ReactMarkdown from 'react-markdown';
import { Link } from 'react-router-dom';
import { Check, Clock, ExternalLink, Loader2, TriangleAlert, X } from 'lucide-react';
import type { ChangelogEntry, ReleasesOverview, ReleaseStep, ReleaseVersion } from '@ab/shared';
import { ApiError } from '../api/client';
import { useCreateDevRelease, useReleases } from '../api/releases';
import { Button, EmptyState, ErrorState, Skeleton } from '../ui/components';
import { toast } from '../ui/toast';

const STEP_ICON: Record<ReleaseStep['state'], { Icon: typeof Check; tone: string }> = {
  done: { Icon: Check, tone: 'text-done' },
  active: { Icon: Loader2, tone: 'text-accent-text' },
  pending: { Icon: Clock, tone: 'text-ink-muted' },
  failed: { Icon: X, tone: 'text-error' },
};

const STATE_TEXT: Record<ReleaseStep['state'], string> = {
  done: 'fertig',
  active: 'läuft',
  pending: 'wartet',
  failed: 'fehlgeschlagen',
};

const date = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('de-DE') : '');

function Notes({ text }: { text: string }) {
  return (
    <div className="text-[13px] [&_h2]:mb-1 [&_h2]:mt-3 [&_h2]:text-[13px] [&_h2]:font-semibold [&_ul]:m-0 [&_ul]:pl-5">
      <ReactMarkdown>{text}</ReactMarkdown>
    </div>
  );
}

function TicketGroup({ title, entries }: { title: string; entries: ChangelogEntry[] }) {
  if (entries.length === 0) return null;
  return (
    <div className="flex flex-col gap-1">
      <h3 className="m-0 mt-1 text-[12px] font-semibold text-ink-muted">
        {title} ({entries.length})
      </h3>
      <ul className="m-0 flex list-none flex-col p-0">
        {entries.map((e) => (
          <li key={e.key}>
            <Link
              to={`/p/${e.key.split('-')[0]}/t/${e.key}`}
              className="flex min-h-9 items-center gap-2 rounded-md px-2 text-[14px] hover:bg-surface-sunken focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
            >
              <span className="mono shrink-0 text-[12px] text-accent">{e.key}</span>
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{e.title || 'Ticket nicht mehr vorhanden'}</span>
              {e.storyPoints != null && <span className="shrink-0 text-[12px] text-ink-muted">{e.storyPoints} P</span>}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** HIVE-231: collapsible version with the tickets stored at release time. */
function VersionCard({ version: v, initiallyOpen }: { version: ReleaseVersion; initiallyOpen: boolean }) {
  const [open, setOpen] = useState(initiallyOpen);
  const t = v.tickets;
  return (
    <article className="rounded-md border border-line p-3">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex min-h-11 w-full items-center justify-between gap-2 bg-transparent text-left text-ink"
      >
        <span className="flex min-w-0 items-center gap-2">
          <span aria-hidden className="w-4 text-[12px] text-ink-muted">
            {open ? '▾' : '▸'}
          </span>
          <span className="mono text-[13px] font-medium">{v.tag}</span>
          {t.incomplete && <span className="rounded-sm bg-accent-soft px-2 text-[11px] font-semibold text-accent-text">Unvollständig</span>}
        </span>
        <span className="text-[12px] text-ink-muted">
          {date(v.date)} · {t.count === 1 ? '1 Ticket' : `${t.count} Tickets`}
        </span>
      </button>
      {open && (
        <div className="flex flex-col gap-2 sm:pl-6">
          {t.incomplete && (
            <p className="m-0 rounded-md bg-accent-soft px-3 py-2 text-[12px] text-accent-text">
              Nachgetragen aus Git. Es fehlen vermutlich Tickets, weil nicht jeder Merge einen Ticket-Key trug.
            </p>
          )}
          {t.count === 0 ? <p className="m-0 text-[12px] text-ink-muted">Keine Tickets erfasst</p> : (
            <>
              <TicketGroup title="Neu" entries={t.features} />
              <TicketGroup title="Fehlerbehebungen" entries={t.fixes} />
            </>
          )}
          {v.notes && t.count === 0 && <Notes text={v.notes} />}
        </div>
      )}
    </article>
  );
}

function Steps({ running }: { running: NonNullable<ReleasesOverview['running']> }) {
  return (
    <section aria-label="Release-Status" className="rounded-md border border-line bg-surface p-4">
      <h2 className="m-0 mb-2 text-[14px] font-semibold">{running.failed ? 'Release fehlgeschlagen' : 'Release läuft'}</h2>
      <ol className="m-0 flex list-none flex-col gap-2 p-0">
        {running.steps.map((s) => {
          const { Icon, tone } = STEP_ICON[s.state];
          return (
            <li key={s.id} data-state={s.state} className={`flex items-center gap-2 text-[13px] ${s.state === 'done' ? 'text-ink' : ''}`}>
              <Icon size={16} aria-hidden className={`shrink-0 ${tone} ${s.state === 'active' ? 'animate-pulse motion-reduce:animate-none' : ''}`} />
              <span>{s.label}</span>
              <span className={`ml-auto text-[12px] font-semibold ${s.state === 'done' ? 'text-done' : s.state === 'failed' ? 'text-error' : 'text-ink-muted'}`}>
                {STATE_TEXT[s.state]}
              </span>
            </li>
          );
        })}
      </ol>
      {running.url && (
        <a href={running.url} target="_blank" rel="noreferrer" className="mt-2 inline-block text-[13px] text-accent">
          Lauf auf GitHub öffnen
        </a>
      )}
    </section>
  );
}

function ConfirmDialog({ data, onClose }: { data: ReleasesOverview; onClose: () => void }) {
  const create = useCreateDevRelease();
  const start = async () => {
    try {
      await create.mutateAsync();
      toast.success('Dev-Release gestartet');
      onClose();
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Server nicht erreichbar');
    }
  };
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4" onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <div role="dialog" aria-modal="true" aria-label="Dev-Release erstellen" className="flex max-h-[90vh] w-full max-w-lg flex-col gap-3 overflow-auto rounded-t-lg border border-line bg-surface p-5 sm:rounded-lg">
        <h2 className="m-0 text-[16px] font-semibold">Dev-Release erstellen</h2>
        <p className="m-0 text-[13px] text-ink-muted">
          Das Protokoll kommt in den Release-Text. Bauen und Selbstaktualisierung von Server und App dauern 15 bis 25 Minuten.
        </p>
        <Notes text={data.markdown} />
        <div className="flex flex-wrap justify-end gap-2">
          <Button onClick={onClose}>Abbrechen</Button>
          <Button variant="primary" loading={create.isPending} onClick={() => void start()}>
            Release starten
          </Button>
        </div>
      </div>
    </div>
  );
}

export function ReleasesPage() {
  const q = useReleases();
  const [confirm, setConfirm] = useState(false);
  const blockedUrl = q.data?.blocked?.url;

  return (
    <PageContainer width="wide" className="gap-5">
      <h1 className="m-0 text-[20px] font-semibold">Releases</h1>
      {q.isPending ? (
        <div className="flex flex-col gap-3" aria-busy="true">
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-32 w-full" />
          <Skeleton className="h-24 w-full" />
        </div>
      ) : q.isError ? (
        <ErrorState message={(q.error as Error).message} onRetry={() => void q.refetch()} />
      ) : (
        <>
          <section className="flex flex-col gap-3 rounded-md border border-line bg-surface p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="m-0 text-[14px]">
                {q.data.lastTag ? `Seit ${q.data.lastTag.replace(/^v/, '')} ` : 'Bisher '}
                {q.data.changelog.count === 1 ? 'ist 1 Ticket fertig' : `sind ${q.data.changelog.count} Tickets fertig`}
              </p>
              <Button variant="primary" disabled={!!q.data.blocked} onClick={() => setConfirm(true)}>
                Dev-Release erstellen
              </Button>
            </div>
            {q.data.blocked && (
              <div role="alert" className="flex items-start gap-2 rounded-md bg-error-soft p-3 text-[13px] text-error">
                <TriangleAlert size={16} aria-hidden className="mt-0.5 shrink-0" />
                <div className="flex min-w-0 flex-col gap-1">
                  <b className="[overflow-wrap:anywhere]">{q.data.blocked.reason}</b>
                  <span>Behebe den Fehler, dann kannst du releasen.</span>
                  {blockedUrl && (
                    <a href={blockedUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-semibold text-error underline">
                      Lauf auf GitHub öffnen <ExternalLink size={12} aria-hidden />
                    </a>
                  )}
                </div>
              </div>
            )}
            <Notes text={q.data.markdown} />
          </section>
          {q.data.running && <Steps running={q.data.running} />}
          <section aria-label="Versionen" className="flex flex-col gap-3">
            <h2 className="m-0 text-[14px] font-semibold">Versionen</h2>
            {q.data.versions.length === 0 ? (
              <EmptyState icon={<span aria-hidden>🚀</span>} title="Noch kein Release" description="Sobald ein Release veröffentlicht ist, erscheint es hier." />
            ) : (
              q.data.versions.map((v, i) => <VersionCard key={v.tag} version={v} initiallyOpen={i === 0} />)
            )}
          </section>
          {confirm && <ConfirmDialog data={q.data} onClose={() => setConfirm(false)} />}
        </>
      )}
    </PageContainer>
  );
}
