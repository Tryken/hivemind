import { useState } from 'react';
import { Link } from 'react-router-dom';
import { acceptanceComplete, parseCriteria } from '@ab/shared';
import { useTicket } from '../api/board';
import { useFinishTesting, useReportBug, useSetAcceptance } from '../api/inbox';
import { Button, ErrorState, Skeleton, Textarea } from '../ui/components';
import { toast } from '../ui/toast';

const field = 'flex flex-col gap-1 small text-ink-muted';

/** HIVE-125: sheet "Fehler melden": what happened, what was expected, optional pictures, optional "back to development". */
function BugForm({ ticketKey, onClose }: { ticketKey: string; onClose: () => void }) {
  const report = useReportBug(ticketKey);
  const [happened, setHappened] = useState('');
  const [expected, setExpected] = useState('');
  const [back, setBack] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const valid = happened.trim() !== '' && expected.trim() !== '';
  const submit = () =>
    report.mutate(
      { input: { happened, expected, returnToDev: back }, files },
      {
        onSuccess: (r) => {
          toast.success(r.bug ? `${r.bug.key} angelegt` : 'Zurück an die Entwicklung gegeben');
          onClose();
        },
      },
    );
  return (
    <form
      aria-label="Fehler melden"
      className="flex flex-col gap-3 rounded-lg border border-line bg-surface p-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid) submit();
      }}
    >
      <label className={field}>
        Was passiert?
        <Textarea value={happened} onChange={(e) => setHappened(e.target.value)} rows={3} />
      </label>
      <label className={field}>
        Was erwartest du?
        <Textarea value={expected} onChange={(e) => setExpected(e.target.value)} rows={3} />
      </label>
      {!back && (
        <label className={field}>
          Bild wählen oder mit der Kamera aufnehmen
          <input
            type="file"
            accept="image/*"
            capture="environment"
            multiple
            className="min-h-[44px] text-ink"
            onChange={(e) => setFiles(Array.from(e.target.files ?? []))}
          />
        </label>
      )}
      <label className="flex min-h-[44px] items-center gap-2 text-ink">
        <input type="checkbox" checked={back} onChange={(e) => setBack(e.target.checked)} className="h-5 w-5" />
        Zurück an die Entwicklung, kein neues Bug-Ticket
      </label>
      <div className="flex gap-2">
        <Button type="submit" variant="primary" className="min-h-[44px]" disabled={!valid} loading={report.isPending}>
          {back ? 'Zurückgeben' : 'Fehler melden'}
        </Button>
        <Button className="min-h-[44px]" onClick={onClose}>
          Abbrechen
        </Button>
      </div>
    </form>
  );
}

/**
 * HIVE-125: acceptance of a ticket in "Bereit zum Testen": checklist from the criteria (detail) and the two
 * main actions. `compact` (inbox) shows only the actions; without all marks "Prüfen" replaces "Fehler melden".
 */
export function Acceptance({
  ticketKey,
  doneColumnId,
  href,
  compact = false,
}: {
  ticketKey: string;
  doneColumnId: string | null | undefined;
  href?: string;
  compact?: boolean;
}) {
  const detail = useTicket(ticketKey);
  const set = useSetAcceptance(ticketKey);
  const finish = useFinishTesting();
  const [reporting, setReporting] = useState(false);
  const [confirming, setConfirming] = useState(false);

  if (detail.isPending)
    return (
      <div role="status" aria-label="Abnahme lädt" className="flex flex-col gap-2">
        <Skeleton className="h-4 w-1/2" />
        <Skeleton className="h-11 w-full" />
      </div>
    );
  // An answer without a ticket (e.g. an empty body) must not crash the whole page (inbox).
  if (detail.isError || !detail.data?.ticket)
    return <ErrorState message="Abnahme konnte nicht geladen werden" onRetry={() => void detail.refetch()} />;

  const t = detail.data.ticket;
  const criteria = parseCriteria(t.description);
  const marks = t.acceptance ?? {};
  const doneCount = criteria.filter((c) => marks[c]).length;
  const complete = acceptanceComplete(criteria, marks);
  const openBugs = (t.blockedBy ?? []).filter((b) => b.type === 'bug' && !b.done);
  const pass = (confirmOpenBugs?: boolean) => {
    if (doneColumnId) finish.mutate({ ticketKey, doneColumnId, confirmOpenBugs });
  };

  return (
    <section className="flex flex-col gap-3" aria-label="Abnahme">
      {!compact && (
        <>
          <div className="flex items-center justify-between">
            <h2 className="heading m-0">Abnahme</h2>
            {criteria.length > 0 && (
              <span className="small text-ink-muted">
                {doneCount} von {criteria.length}
              </span>
            )}
          </div>
          {criteria.length === 0 ? (
            <p className="small m-0 text-ink-muted">Dieses Ticket hat keine Akzeptanzkriterien. Prüfe es frei.</p>
          ) : (
            <>
              <div
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={criteria.length}
                aria-valuenow={doneCount}
                className="h-2 overflow-hidden rounded-full bg-surface-hover"
              >
                <div className="h-full bg-accent" style={{ width: `${(doneCount / criteria.length) * 100}%` }} />
              </div>
              <ul className="m-0 flex list-none flex-col gap-1 p-0">
                {criteria.map((c) => {
                  const state = marks[c];
                  return (
                    <li key={c} className="flex min-h-[44px] items-center gap-2 rounded-md border border-line bg-surface px-2">
                      <label className="flex min-w-0 flex-1 items-center gap-2 text-ink">
                        <input
                          type="checkbox"
                          className="h-5 w-5 shrink-0"
                          checked={state === 'checked'}
                          disabled={set.isPending}
                          onChange={(e) => set.mutate({ criterion: c, state: e.target.checked ? 'checked' : null })}
                        />
                        <span className={state === 'skipped' ? 'text-ink-muted line-through' : ''}>{c}</span>
                      </label>
                      {state !== 'checked' && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="min-h-[44px]"
                          disabled={set.isPending}
                          onClick={() => set.mutate({ criterion: c, state: state === 'skipped' ? null : 'skipped' })}
                        >
                          {state === 'skipped' ? 'Zurücknehmen' : 'Überspringen'}
                        </Button>
                      )}
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </>
      )}
      {openBugs.length > 0 && (
        <p className="small m-0 text-wait" role="status">
          Offener Fehler: {openBugs.map((b) => b.key).join(', ')}
        </p>
      )}
      {confirming && openBugs.length > 0 ? (
        <div className="flex flex-col gap-2 rounded-lg border border-wait p-3">
          <p className="small m-0 text-ink">
            {openBugs.map((b) => `${b.key} ${b.title}`).join(', ')} ist noch offen. Willst du das Ticket trotzdem abschließen?
          </p>
          <div className="flex gap-2">
            <Button variant="primary" className="min-h-[44px]" loading={finish.isPending} onClick={() => pass(true)}>
              Trotzdem bestanden
            </Button>
            <Button className="min-h-[44px]" onClick={() => setConfirming(false)}>
              Abbrechen
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button
            variant="primary"
            className="min-h-[44px]"
            disabled={!complete || !doneColumnId}
            loading={finish.isPending}
            onClick={() => (openBugs.length > 0 ? setConfirming(true) : pass())}
          >
            Bestanden
          </Button>
          {compact && !complete && href ? (
            <Link
              to={href}
              className="inline-flex min-h-[44px] items-center rounded-md border border-line px-3 font-medium text-ink no-underline hover:bg-surface-hover"
            >
              Prüfen
            </Link>
          ) : (
            <Button className="min-h-[44px]" aria-expanded={reporting} onClick={() => setReporting((r) => !r)}>
              Fehler melden
            </Button>
          )}
        </div>
      )}
      {!complete && !compact && <p className="small m-0 text-ink-muted">Hake alle Punkte ab oder überspringe sie, dann kannst du bestehen.</p>}
      {reporting && <BugForm ticketKey={ticketKey} onClose={() => setReporting(false)} />}
    </section>
  );
}
