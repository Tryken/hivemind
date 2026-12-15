import { AlertTriangle } from 'lucide-react';
import { USAGE_MIN_SAMPLE } from '@ab/shared';
import { useUsagePreview } from '../api/usage';
import { Skeleton } from '../ui/components';

const fmt = (n: number): string => new Intl.NumberFormat('de-DE').format(n);

/** HIVE-127: estimate before the start: median tokens for the ticket's points, share of the daily budget. */
export function UsagePreview({ ticketKey }: { ticketKey: string }) {
  const q = useUsagePreview(ticketKey);
  if (q.isPending) return <Skeleton className="h-4 w-full" />;
  if (q.isError)
    return (
      <p role="alert" className="small m-0 text-error">
        Vorschau nicht verfügbar
      </p>
    );
  const p = q.data;
  if (p.points === null)
    return <p className="caption m-0 text-ink-muted">Vorschau: Das Ticket hat noch keine Punkte.</p>;
  if (p.median === null)
    return (
      <p className="caption m-0 text-ink-muted">
        Vorschau: Für {p.points} Punkte gibt es noch zu wenig Daten ({p.sample} von {USAGE_MIN_SAMPLE} abgeschlossenen Tickets).
      </p>
    );
  return (
    <div data-testid="usage-preview" className="flex flex-col gap-1">
      <p className="small m-0">
        Etwa <span className="mono">{fmt(p.median)}</span> Tokens (Median für {p.points} Punkte)
        {p.percent !== null && <>, {String(p.percent).replace('.', ',')} % des Tagesbudgets</>}
      </p>
      {p.exceeds && (
        <p role="status" className="small m-0 flex items-center gap-1 text-wait">
          <AlertTriangle size={14} aria-hidden /> Das würde das Tagesbudget sprengen.
        </p>
      )}
    </div>
  );
}
