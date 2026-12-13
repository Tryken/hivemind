import { Coins } from 'lucide-react';

const fmt = (n: number): string => new Intl.NumberFormat('de-DE').format(n);

/** HIVE-89: token use of a ticket against its budget (design: TokenMeter). */
export function TokenMeter({ used, limit, label = 'Tokens' }: { used: number; limit: number | null; label?: string }) {
  const pct = limit ? Math.min(100, Math.round((used / limit) * 100)) : 0;
  const tone = pct >= 95 ? 'bg-error' : pct >= 80 ? 'bg-wait' : 'bg-accent';
  return (
    <div className="flex flex-col gap-1" data-testid="token-meter">
      <div className="flex items-center justify-between small">
        <span className="flex items-center gap-1 text-ink-muted">
          <Coins size={14} aria-hidden />
          {label}
        </span>
        <span className="mono">
          {fmt(used)}
          {limit ? ` / ${fmt(limit)}` : ''}
        </span>
      </div>
      {limit ? (
        <div
          role="meter"
          aria-label={label}
          aria-valuenow={pct}
          aria-valuemin={0}
          aria-valuemax={100}
          className="h-1.5 overflow-hidden rounded-full bg-line"
        >
          <div className={`h-full ${tone} motion-safe:transition-[width]`} style={{ width: `${pct}%` }} />
        </div>
      ) : (
        <span className="caption text-ink-muted">Kein Budget gesetzt</span>
      )}
    </div>
  );
}
