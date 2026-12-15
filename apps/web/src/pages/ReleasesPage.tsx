import { useState } from 'react';
import ReactMarkdown from 'react-markdown';
import type { ReleasesOverview, ReleaseStep } from '@ab/shared';
import { ApiError } from '../api/client';
import { useCreateDevRelease, useReleases } from '../api/releases';
import { Button, EmptyState, ErrorState, Skeleton } from '../ui/components';
import { toast } from '../ui/toast';

const DOT: Record<ReleaseStep['state'], string> = {
  done: 'bg-success',
  active: 'bg-accent',
  pending: 'bg-line',
  failed: 'bg-error',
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

function Steps({ running }: { running: NonNullable<ReleasesOverview['running']> }) {
  return (
    <section aria-label="Release-Status" className="rounded-md border border-line bg-surface p-4">
      <h2 className="m-0 mb-2 text-[14px] font-semibold">{running.failed ? 'Release fehlgeschlagen' : 'Release läuft'}</h2>
      <ol className="m-0 flex list-none flex-col gap-2 p-0">
        {running.steps.map((s) => (
          <li key={s.id} className="flex items-center gap-2 text-[13px]">
            <span aria-hidden className={`inline-block h-2 w-2 rounded-full ${DOT[s.state]}`} />
            <span>{s.label}</span>
            <span className="text-ink-muted">{STATE_TEXT[s.state]}</span>
          </li>
        ))}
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

  return (
    <main className="mx-auto flex w-full max-w-3xl flex-col gap-5 p-4 sm:p-6">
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
              <p role="status" className="m-0 text-[13px] text-warning">
                {q.data.blocked.reason}
              </p>
            )}
            <Notes text={q.data.markdown} />
          </section>
          {q.data.running && <Steps running={q.data.running} />}
          <section aria-label="Versionen" className="flex flex-col gap-3">
            <h2 className="m-0 text-[14px] font-semibold">Versionen</h2>
            {q.data.versions.length === 0 ? (
              <EmptyState icon={<span aria-hidden>🚀</span>} title="Noch kein Release" description="Sobald ein Release veröffentlicht ist, erscheint es hier." />
            ) : (
              q.data.versions.map((v) => (
                <article key={v.tag} className="rounded-md border border-line p-3">
                  <header className="flex items-center justify-between gap-2">
                    <span className="mono text-[13px] font-medium">{v.tag}</span>
                    <span className="text-[12px] text-ink-muted">{date(v.date)}</span>
                  </header>
                  {v.notes && <Notes text={v.notes} />}
                </article>
              ))
            )}
          </section>
          {confirm && <ConfirmDialog data={q.data} onClose={() => setConfirm(false)} />}
        </>
      )}
    </main>
  );
}
