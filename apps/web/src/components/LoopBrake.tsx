import { PauseCircle } from 'lucide-react';
import type { Ticket } from '@ab/shared';
import { useResumeTicket } from '../api/board';
import { Button } from '../ui/components';

/** HIVE-159: top of the ticket detail while the loop brake holds the ticket. Nothing otherwise. */
export function LoopBrakeSection({ ticket }: { ticket: Pick<Ticket, 'key' | 'loopReason' | 'loopSha' | 'loopSince'> }) {
  const resume = useResumeTicket(ticket.key);
  if (!ticket.loopReason) return null;
  return (
    <section aria-label="Angehalten: Schleife" className="flex flex-col gap-2 rounded-md border border-error bg-error-soft p-3">
      <div className="flex items-start gap-2">
        <PauseCircle size={16} aria-hidden className="mt-0.5 flex-none text-error" />
        <div className="min-w-0 break-words">
          <div className="font-semibold">Angehalten: Schleife</div>
          <div className="small text-ink-muted">{ticket.loopReason}</div>
          {(ticket.loopSha || ticket.loopSince) && (
            <div className="caption text-ink-muted">
              {ticket.loopSha && <span className="mono">Stand {ticket.loopSha.slice(0, 7)}</span>}
              {ticket.loopSha && ticket.loopSince && ' · '}
              {ticket.loopSince && new Date(ticket.loopSince).toLocaleString('de-DE')}
            </div>
          )}
        </div>
      </div>
      <Button className="min-h-[44px]" disabled={resume.isPending} onClick={() => resume.mutate()}>
        Fortsetzen
      </Button>
    </section>
  );
}
