import { Link } from 'react-router-dom';
import { AlertTriangle, Clock, List, Lock, Monitor, type LucideIcon } from 'lucide-react';
import type { RunnableRole, WaitReason, WaitReasonType } from '@ab/shared';
import { useStartRun } from '../api/runs';
import { useTicketWaitReason } from '../api/waitReasons';
import { Button, ErrorState, Skeleton } from '../ui/components';

const ICONS: Record<WaitReasonType, LucideIcon> = {
  dependency: Lock,
  file_overlap: Lock,
  machine_offline: Monitor,
  limit_5h: Clock,
  budget_daily: Clock,
  queued: List,
  no_agent: List,
  handoff_pending: List,
  stuck: AlertTriangle,
};

/** HIVE-124: one line under the card title; wraps instead of overflowing. */
export function WaitReasonLine({ reason }: { reason: WaitReason }) {
  const Icon = ICONS[reason.type];
  const stuck = reason.type === 'stuck';
  return (
    <div className={`flex items-start gap-1 text-[12px] ${stuck ? 'text-error' : 'text-wait'}`} title={reason.detail ?? undefined}>
      <Icon size={13} aria-hidden className="mt-px flex-none" />
      <span className={`min-w-0 break-words ${stuck ? 'font-semibold' : ''}`}>{reason.text}</span>
    </div>
  );
}

/** Button for the reason; the detail view and the inbox use the same one. */
export function WaitReasonAction({ ticketKey, reason, role = 'developer' }: { ticketKey: string; reason: WaitReason; role?: RunnableRole }) {
  const start = useStartRun(ticketKey);
  if (reason.type === 'machine_offline')
    return (
      <Link
        to="/machines"
        className="inline-flex min-h-[44px] items-center justify-center rounded-md border border-line px-4 font-semibold text-ink no-underline transition duration-fast hover:bg-surface-hover motion-reduce:transition-none"
      >
        Rechner ansehen
      </Link>
    );
  const locked = reason.type === 'dependency' || reason.type === 'file_overlap';
  const label = locked ? 'Trotzdem starten' : reason.type === 'stuck' ? 'Neu starten' : reason.type === 'no_agent' ? 'Agent starten' : null;
  if (!label) return null;
  return (
    <Button
      className="min-h-[44px]"
      disabled={start.isPending}
      onClick={() => start.mutate(locked ? { role, force: true } : role)}
    >
      {label}
    </Button>
  );
}

/** HIVE-124: section at the top of the ticket detail. Empty = nothing rendered. */
export function WaitReasonSection({ ticketKey }: { ticketKey: string }) {
  const q = useTicketWaitReason(ticketKey);
  if (q.isPending)
    return (
      <div role="status" aria-label="Wartegrund lädt">
        <Skeleton className="h-14 w-full motion-reduce:animate-none" />
      </div>
    );
  if (q.isError)
    return <ErrorState message="Wartegrund nicht verfügbar" onRetry={() => void q.refetch()} />;
  const r = q.data;
  if (!r) return null;
  const Icon = ICONS[r.type];
  const stuck = r.type === 'stuck';
  return (
    <section
      aria-label="Wartegrund"
      className={`flex flex-col gap-2 rounded-md border p-3 ${stuck ? 'border-error bg-error-soft' : 'border-line bg-surface-raised'}`}
    >
      <div className="flex items-start gap-2">
        <Icon size={16} aria-hidden className={`mt-0.5 flex-none ${stuck ? 'text-error' : 'text-wait'}`} />
        <div className="min-w-0 break-words">
          <div className="font-semibold">{r.type === 'stuck' ? 'Hängt' : r.text}</div>
          <div className="small text-ink-muted">{stuck ? r.text : (r.detail ?? '')}</div>
        </div>
      </div>
      <WaitReasonAction ticketKey={ticketKey} reason={r} />
    </section>
  );
}
