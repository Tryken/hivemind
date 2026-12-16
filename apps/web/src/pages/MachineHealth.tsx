import { useState } from 'react';
import { TriangleAlert } from 'lucide-react';
import { LOW_DISK_BYTES, type CleanupResult, type Machine } from '@ab/shared';
import { ApiError } from '../api/client';
import { machinesApi } from '../api/machines';
import { Button, Skeleton } from '../ui/components';
import { toast } from '../ui/toast';
import { ago } from '../ui/time';

/** HIVE-129: bytes as German GB/MB text */
export function formatBytes(bytes: number): string {
  const gb = bytes / 1024 ** 3;
  if (gb >= 1) return `${gb.toFixed(1).replace('.', ',')} GB`;
  const mb = bytes / 1024 ** 2;
  return `${Math.round(mb)} MB`;
}

const message = (e: unknown) => (e instanceof ApiError ? e.message : 'Server nicht erreichbar');

function Tile({ value, label, low, children }: { value: string; label: string; low?: boolean; children?: React.ReactNode }) {
  return (
    <div className={`flex min-w-0 flex-col gap-[2px] rounded-md p-3 ${low ? 'bg-error-soft ring-1 ring-error' : 'bg-surface-sunken'}`}>
      <span className={`text-[18px] font-semibold ${low ? 'text-error' : ''}`}>{value}</span>
      <span className="caption break-words text-ink-muted">{label}</span>
      {children}
    </div>
  );
}

const cleanupSummary = (c: CleanupResult) => {
  const parts = [
    c.removed.worktrees && `${c.removed.worktrees} Worktrees`,
    c.removed.caches && `${c.removed.caches} Caches`,
    c.removed.trash && `${c.removed.trash} Papierkorb-Ordner`,
  ].filter(Boolean);
  return parts.length ? parts.join(', ') : 'nichts';
};

function LastCleanup({ c }: { c: CleanupResult }) {
  return (
    <ul className="small m-0 flex list-none flex-col gap-1 p-0">
      <li>
        <span className="text-ink-muted">Wann </span>
        {ago(c.at)}, {c.trigger === 'start' ? 'beim Start der App' : 'von Hand'}
      </li>
      <li>
        <span className="text-ink-muted">Entfernt </span>
        {cleanupSummary(c)}
      </li>
      {c.skipped.length > 0 && (
        <li>
          <span className="text-ink-muted">Übersprungen </span>
          {c.skipped.map((s) => `${s.what} (${s.reason})`).join(', ')}
        </li>
      )}
      {c.errors.length > 0 && (
        <li className="text-error" role="alert">
          <span>Fehler </span>
          {c.errors.join(' · ')}
        </li>
      )}
    </ul>
  );
}

const DOT = { ok: 'bg-done', bad: 'bg-error', unknown: 'bg-ink-faint' } as const;

/** HIVE-129: section "Zustand" of one machine (last reported values, also while offline). */
export function MachineHealth({ m }: { m: Machine }) {
  const h = m.health;
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);

  const cleanup = async () => {
    setBusy(true);
    setFailed(null);
    try {
      const r = await machinesApi.cleanup(m.id);
      if (r.result === 'busy') {
        toast.error(
          `${m.name} arbeitet gerade`,
          r.activeTickets?.length ? `Aktiv: ${r.activeTickets.join(', ')}. Aufräumen ist gesperrt.` : 'Aufräumen ist gesperrt.',
        );
      } else if (r.health?.lastCleanup?.errors.length) {
        setFailed(r.health.lastCleanup.errors.join(' · '));
      } else toast.success(`${m.name} aufgeräumt`);
    } catch (e) {
      setFailed(message(e));
    } finally {
      setBusy(false);
    }
  };

  const footer = (
    <div className="flex flex-wrap items-center gap-2 max-sm:flex-col max-sm:items-stretch">
      <Button variant="primary" loading={busy} disabled={!m.online || busy} onClick={() => void cleanup()}>
        {busy ? 'Räumt auf …' : 'Jetzt aufräumen'}
      </Button>
      <span className="caption text-ink-muted">
        {m.online
          ? 'Läuft nur, wenn kein Agent auf diesem Rechner arbeitet.'
          : 'Rechner ist offline. Aufräumen geht erst nach der Verbindung.'}
      </span>
    </div>
  );

  if (!h) {
    return (
      <section aria-label={`Zustand von ${m.name}`} className="flex flex-col items-start gap-2 rounded-lg border border-dashed border-line p-4">
        <b className="small">Noch keine Messwerte</b>
        <span className="small text-ink-muted">Die App hat noch nichts gemeldet. Aktualisiere die App auf diesem Rechner.</span>
      </section>
    );
  }

  const low = h.disk.freeBytes < LOW_DISK_BYTES;
  const used = h.disk.totalBytes ? Math.round((1 - h.disk.freeBytes / h.disk.totalBytes) * 100) : 0;
  return (
    <section aria-label={`Zustand von ${m.name}`} className="flex min-w-0 flex-col gap-4 rounded-lg border border-line bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="m-0 text-[14px]">Zustand</h3>
        <span className="caption text-ink-muted">
          {m.online ? `Gemessen ${ago(h.measuredAt)}` : `Stand: ${new Date(h.measuredAt).toLocaleString('de-DE')} (${ago(h.measuredAt)})`}
        </span>
      </div>
      {low && (
        <div role="alert" className="flex items-start gap-2 rounded-md border border-error bg-error-soft p-3 text-[13px]">
          <TriangleAlert size={16} className="mt-[1px] flex-none text-error" aria-hidden />
          <div>
            <b className="block text-error">Nur noch {formatBytes(h.disk.freeBytes)} frei</b>
            <span className="caption text-ink-muted">Unter 10 GB. Neue Läufe können scheitern. Räume jetzt auf.</span>
          </div>
        </div>
      )}
      <div>
        <p className="caption m-0 mb-2 uppercase tracking-wide text-ink-faint">Belegter Platz</p>
        {busy ? (
          <div className="grid grid-cols-4 gap-3 max-sm:grid-cols-2" role="status" aria-label="Zustand wird aktualisiert">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-[76px] w-full" />
            ))}
          </div>
        ) : (
        <div className="grid grid-cols-4 gap-3 max-sm:grid-cols-2">
          <Tile value={String(h.worktrees.count)} label={`Worktrees · ${formatBytes(h.worktrees.bytes)}`} />
          <Tile
            value={String(h.caches.generations)}
            label={`Caches · ${formatBytes(h.caches.bytes)} · Neuester fertig: ${h.caches.newestComplete === null ? '–' : h.caches.newestComplete ? 'ja' : 'nein'}`}
          />
          <Tile value={String(h.trash.folders)} label={`.hm-trash · ${formatBytes(h.trash.bytes)}`} />
          <Tile
            value={formatBytes(h.disk.freeBytes)}
            label={`frei von ${formatBytes(h.disk.totalBytes)} (${h.disk.drive})`}
            low={low}
          >
            <div className="mt-1 h-[6px] overflow-hidden rounded-pill bg-line" aria-hidden>
              <i className={`block h-full ${low ? 'bg-error' : 'bg-accent'}`} style={{ width: `${used}%` }} />
            </div>
          </Tile>
        </div>
        )}
      </div>
      <div>
        <p className="caption m-0 mb-2 uppercase tracking-wide text-ink-faint">Letztes Aufräumen</p>
        {h.lastCleanup ? <LastCleanup c={h.lastCleanup} /> : <p className="small m-0 text-ink-muted">Noch nicht aufgeräumt.</p>}
      </div>
      {h.checks.length > 0 && (
        <div>
          <p className="caption m-0 mb-2 uppercase tracking-wide text-ink-faint">Voraussetzungen</p>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-2">
            {h.checks.map((c) => (
              <div key={c.id} className="small flex min-w-0 items-center gap-2 rounded-md border border-line px-3 py-2">
                <span aria-hidden className={`h-[10px] w-[10px] flex-none rounded-pill ${DOT[c.status]}`} />
                <div className="min-w-0 break-words">
                  {c.label}
                  <small className="caption block text-ink-muted">{c.text}</small>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
      {failed && (
        <div role="alert" className="flex flex-col gap-1 rounded-lg border border-error bg-error-soft p-3 text-[13px]">
          <b className="text-error">Aufräumen fehlgeschlagen</b>
          <span className="text-ink-muted">{failed}. Details im Protokoll.</span>
        </div>
      )}
      {footer}
    </section>
  );
}
