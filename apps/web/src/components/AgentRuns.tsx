import { Play, Square } from 'lucide-react';
import type { AgentRun } from '@ab/shared';
import { runState, useStartRun, useStopRun, useTicketRuns } from '../api/runs';
import { AgentAvatar, AgentStatus, Button, ErrorState, RunProgress, Skeleton } from '../ui/components';
import { ago } from '../ui/time';

const ROLE: Record<AgentRun['role'], string> = {
  orchestrator: 'Orchestrator',
  consultant: 'Consultant',
  developer: 'Entwickler',
};
const fmt = (n: number) => n.toLocaleString('de-DE');
export const tokensOf = (r: AgentRun) => r.inputTokens + r.outputTokens + r.cacheTokens;

/** F-11/F-14 in the ticket: who works on it, start/stop, tokens per run and in total. */
export function AgentRuns({ ticketId, ticketKey }: { ticketId: string; ticketKey: string }) {
  const runs = useTicketRuns(ticketId, ticketKey);
  const start = useStartRun(ticketKey);
  const stop = useStopRun();
  const list = runs.data ?? [];
  const active = list.find((r) => r.status === 'queued' || r.status === 'running');
  const total = list.reduce((n, r) => n + tokensOf(r), 0);

  return (
    <section className="flex flex-col gap-3" aria-label="Agenten">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="heading m-0 flex-1">Agenten</h2>
        {active ? (
          <Button
            size="sm"
            variant="danger"
            icon={<Square size={13} />}
            loading={stop.isPending}
            onClick={() => stop.mutate(active.id)}
          >
            Agent stoppen
          </Button>
        ) : (
          <>
            <Button size="sm" variant="ghost" icon={<Play size={13} />} onClick={() => start.mutate('consultant')}>
              Consultant starten
            </Button>
            <Button size="sm" icon={<Play size={13} />} onClick={() => start.mutate('developer')}>
              Entwickler starten
            </Button>
          </>
        )}
      </div>
      {runs.isPending ? (
        <Skeleton className="h-8 w-full" />
      ) : runs.isError ? (
        <ErrorState message="Die Läufe konnten nicht geladen werden." onRetry={() => void runs.refetch()} />
      ) : list.length === 0 ? (
        <p className="small m-0 text-ink-muted">
          Noch kein Lauf. Agenten starten von selbst, wenn das Ticket in „Neu“ oder „Bereit“ landet.
        </p>
      ) : (
        <>
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {list.slice(0, 5).map((r) => (
              <li
                key={r.id}
                className="flex flex-col gap-2 rounded-md border border-line bg-surface px-3 py-2 text-[13px]"
              >
                <div className="flex items-center gap-2">
                  <AgentAvatar role={r.role} small />
                  <span className="font-medium">{ROLE[r.role]}</span>
                  <span className="mono text-ink-muted">{r.model}</span>
                  <span className="flex-1" />
                  {r.error && (
                    <span className="max-w-[180px] truncate text-error" title={r.error}>
                      {r.error}
                    </span>
                  )}
                  <span className="mono text-ink-muted">{fmt(tokensOf(r))}</span>
                  <AgentStatus state={runState(r)!} />
                  <span className="text-[12px] text-ink-muted">{ago(r.createdAt)}</span>
                </div>
                {r.status === 'running' && <RunProgress live={r.live} />}
                {r.status === 'running' && r.live && (
                  <p className="small m-0 text-ink-muted">Noch offen: {r.live.next}</p>
                )}
              </li>
            ))}
          </ul>
          <p className="small m-0 text-ink-muted">
            Tokens für dieses Ticket: <span className="mono text-ink">{fmt(total)}</span>
          </p>
        </>
      )}
    </section>
  );
}
