import { useState } from 'react';
import { ChevronDown, ChevronRight, Copy } from 'lucide-react';
import type { TicketCodeFile } from '@ab/shared';
import { useTicketCode } from '../api/code';
import { useTicketCi } from '../api/ci';
import { CiIcon } from './Ci';
import { ErrorState, Skeleton } from '../ui/components';
import { toast } from '../ui/toast';

const FILE_STATUS: Record<TicketCodeFile['status'], { label: string; tone: string }> = {
  new: { label: 'neu', tone: 'text-done bg-done-soft' },
  changed: { label: 'geändert', tone: 'text-wait bg-wait-soft' },
  deleted: { label: 'gelöscht', tone: 'text-error bg-error-soft' },
};

/** "vor 10 Minuten" */
export function ago(iso: string, now = Date.now()): string {
  const min = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  if (min < 1) return 'vor weniger als einer Minute';
  if (min < 60) return `vor ${min} ${min === 1 ? 'Minute' : 'Minuten'}`;
  const h = Math.round(min / 60);
  if (h < 48) return `vor ${h} ${h === 1 ? 'Stunde' : 'Stunden'}`;
  const d = Math.round(h / 24);
  return `vor ${d} Tagen`;
}

const stamp = (iso: string) => new Date(iso).toLocaleString('de-DE');

const linkClass = 'inline-flex min-h-[44px] items-center text-[13px] text-accent-text no-underline';

function CopyBranch({ branch }: { branch: string }) {
  const copy = () =>
    navigator.clipboard
      ?.writeText(branch)
      .then(() => toast.success('Branch kopiert'))
      .catch(() => toast.error('Kopieren nicht möglich'));
  return (
    <button
      type="button"
      aria-label={`Branch ${branch} kopieren`}
      onClick={copy}
      className="mono inline-flex min-h-[44px] min-w-0 cursor-pointer items-center gap-2 border-0 bg-transparent p-0 text-left text-[13px] text-ink"
    >
      <span className="break-all">{branch}</span>
      <Copy size={14} aria-hidden className="flex-none text-ink-muted" />
    </button>
  );
}

/** HIVE-195: block "Code" of the ticket detail. */
export function CodeSection({ ticketKey }: { ticketKey: string }) {
  const q = useTicketCode(ticketKey);
  const ci = useTicketCi(ticketKey, !!q.data?.linked && !!q.data.branch);
  const [open, setOpen] = useState(false);

  let body;
  if (q.isPending)
    body = (
      <div role="status" aria-label="Code lädt" className="flex flex-col gap-2">
        <Skeleton className="h-6 w-2/3 motion-reduce:animate-none" />
        <Skeleton className="h-5 w-full motion-reduce:animate-none" />
      </div>
    );
  else if (q.isError) body = <ErrorState message="Code-Informationen nicht verfügbar" onRetry={() => void q.refetch()} />;
  else if (!q.data.branch)
    body = (
      <div className="flex flex-col gap-1 rounded-lg border border-dashed border-line px-4 py-3 text-[13px] text-ink-muted">
        <b className="text-[14px] text-ink">Kein Branch</b>
        <span>Sobald ein Agent am Ticket arbeitet, erscheint hier der Branch.</span>
      </div>
    );
  else {
    const d = q.data;
    const branch = d.branch!;
    body = (
      <>
        <div className="flex flex-wrap items-center gap-3">
          <CopyBranch branch={branch} />
          {d.linked && ci.data && !ci.data.error && <CiIcon state={ci.data.state} checkedAt={ci.data.checkedAt} />}
        </div>
        {!d.linked && <small className="text-[12px] text-ink-muted">GitHub ist für dieses Projekt nicht verbunden.</small>}
        {d.state === 'gone' && (
          <div className="flex flex-col gap-1 rounded-lg border border-dashed border-line px-4 py-3 text-[13px] text-ink-muted">
            <b className="text-[14px] text-ink">Branch nicht mehr auf GitHub</b>
            <span>Der Branch ist gelöscht oder gemergt, es gibt nichts zu vergleichen.</span>
          </div>
        )}
        {d.state === 'error' && (
          <div role="alert" className="flex flex-col gap-1 rounded-lg border border-error bg-error-soft px-4 py-3 text-[13px]">
            <b className="text-error">GitHub nicht erreichbar</b>
            <span className="break-words text-ink-muted">Commits und Dateien sind gerade nicht abrufbar.</span>
            <button type="button" className="min-h-[44px] cursor-pointer self-start border-0 bg-transparent p-0 text-accent-text" onClick={() => void q.refetch()}>
              Erneut laden
            </button>
          </div>
        )}
        {d.state === 'ok' && d.links && d.ahead != null && (
          <p className="small m-0 text-ink">
            {d.ahead} {d.ahead === 1 ? 'Commit' : 'Commits'} vor {d.base}
            {d.lastCommitAt && (
              <>
                , letzter <time dateTime={d.lastCommitAt} title={stamp(d.lastCommitAt)}>{ago(d.lastCommitAt)}</time>
              </>
            )}
          </p>
        )}
        {d.links && (
          <nav aria-label="GitHub" className="flex flex-wrap gap-x-5">
            <a className={linkClass} href={d.links.branch} target="_blank" rel="noreferrer">
              Branch
            </a>
            <a className={linkClass} href={d.links.compare} target="_blank" rel="noreferrer">
              Änderungen gegen {d.base}
            </a>
            <a className={linkClass} href={d.links.commits} target="_blank" rel="noreferrer">
              Commits
            </a>
          </nav>
        )}
        {d.state === 'ok' && d.files.length > 0 && (
          <div className="flex flex-col gap-2">
            <button
              type="button"
              aria-expanded={open}
              onClick={() => setOpen((o) => !o)}
              className="small flex min-h-[44px] w-full cursor-pointer items-center gap-2 border-0 bg-transparent p-0 text-left text-ink"
            >
              {open ? <ChevronDown size={16} aria-hidden /> : <ChevronRight size={16} aria-hidden />}
              <span>
                {d.files.length} {d.files.length === 1 ? 'Datei' : 'Dateien'} geändert
              </span>
              <span className="text-done">+{d.additions}</span>
              <span className="text-error">−{d.deletions}</span>
            </button>
            {open && (
              <>
                <ul className="m-0 flex list-none flex-col gap-1 p-0">
                  {d.files.map((f) => (
                    <li key={f.filename}>
                      <a
                        href={f.url}
                        target="_blank"
                        rel="noreferrer"
                        className="flex min-h-[44px] min-w-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-md px-2 text-[12px] text-ink no-underline hover:bg-surface-sunken"
                      >
                        <span className={`rounded-pill px-2 py-[2px] text-[11px] ${FILE_STATUS[f.status].tone}`}>{FILE_STATUS[f.status].label}</span>
                        <span title={f.filename} className="mono min-w-0 flex-1 truncate text-left [direction:rtl]">
                          <bdi>{f.filename}</bdi>
                        </span>
                        <span className="text-done">+{f.additions}</span>
                        <span className="text-error">−{f.deletions}</span>
                      </a>
                    </li>
                  ))}
                </ul>
                {d.truncated && (
                  <small className="text-[12px] text-ink-muted">
                    GitHub listet höchstens 300 Dateien. Die vollständige Liste siehst du im Vergleich auf GitHub.
                  </small>
                )}
              </>
            )}
          </div>
        )}
      </>
    );
  }

  return (
    <section aria-label="Code" className="flex flex-col gap-3">
      <h2 className="heading m-0">Code</h2>
      {body}
    </section>
  );
}
