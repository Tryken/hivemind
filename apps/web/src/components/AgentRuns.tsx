import { useState } from 'react';
import { ChevronDown, ChevronRight, Play, Square } from 'lucide-react';
import type { AgentRun } from '@ab/shared';
import { runState, useStartRun, useStopRun, useTicketRuns } from '../api/runs';
import { AgentAvatar, AgentStatus, Button, ErrorState, RunProgress, Skeleton } from '../ui/components';
import { ago } from '../ui/time';
import { RunActivityLog } from './RunActivityLog';
import { RunCodegraph, RunTimer, RunTokens } from './RunInfo';

const ROLE: Record<AgentRun['role'], string> = {
  orchestrator: 'Orchestrator',
  consultant: 'Consultant',
  developer: 'Entwickler',
  reviewer: 'Reviewer',
  designer: 'Designer',
};
const fmt = (n: number) => n.toLocaleString('de-DE');
export const tokensOf = (r: AgentRun) => r.inputTokens + r.outputTokens + r.cacheTokens;

function RunRow({ r, open, onToggle }: { r: AgentRun; open: boolean; onToggle: () => void }) {
  const step = r.status === 'running' ? r.live?.step : null;
  const active = r.status === 'running' || r.status === 'queued' || r.status === 'waiting';
  const progress = active ? r.live?.progress : null;
  return (
    <li className="flex flex-col rounded-md border border-line bg-surface text-[13px]">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="flex w-full items-center gap-2 px-3 py-2 text-left"
      >
        {open ? <ChevronDown size={14} className="text-ink-muted" /> : <ChevronRight size={14} className="text-ink-muted" />}
        <AgentAvatar role={r.role} small />
        <span className="font-medium">{ROLE[r.role]}</span>
        <span className="mono text-ink-muted">{r.model}</span>
        <span className="flex-1" />
        {r.error && (
          <span className="max-w-[180px] truncate text-error" title={r.error}>
            {r.error}
          </span>
        )}
        <RunTokens run={r} compact />
        <RunCodegraph run={r} />
        <RunTimer run={r} />
        <AgentStatus state={runState(r)!} />
        <span className="text-[12px] text-ink-muted">{ago(r.createdAt)}</span>
      </button>
      {step && <p className="small m-0 truncate px-3 pb-2 pl-9 text-ink-muted">{step}</p>}
      {progress && (
        <div className="flex flex-col gap-1 px-3 pb-2 pl-9">
          <RunProgress live={progress} />
          <p className="small m-0 text-ink-muted">Noch offen: {progress.next}</p>
        </div>
      )}
      {open && (
        <div className="border-t border-line p-2">
          <RunActivityLog runId={r.id} live={r.status === 'running'} />
        </div>
      )}
    </li>
  );
}

/** F-11/F-14 in the ticket: who works on it, start/stop, tokens per run and in total. */
export function AgentRuns({
  ticketId,
  ticketKey,
  blocked = false,
  storyPoints,
}: {
  ticketId: string;
  ticketKey: string;
  /** HIVE-31: open predecessors hold the ticket back; "Trotzdem starten" overrides once */
  blocked?: boolean;
  storyPoints?: number | null;
}) {
  const runs = useTicketRuns(ticketId, ticketKey);
  const start = useStartRun(ticketKey);
  const stop = useStopRun();
  const list = runs.data ?? [];
  const active = list.find((r) => r.status === 'queued' || r.status === 'running');
  const total = list.reduce((n, r) => n + tokensOf(r), 0);
  // the newest run is open by default; a click toggles any run
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const isOpen = (r: AgentRun, i: number) => toggled[r.id] ?? i === 0;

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
            <Button size="sm" variant="ghost" icon={<Play size={13} />} onClick={() => start.mutate('reviewer')}>
              Reviewer starten
            </Button>
            <Button size="sm" variant="ghost" icon={<Play size={13} />} onClick={() => start.mutate('designer')}>
              Designer starten
            </Button>
          </>
        )}
      </div>
      {blocked && (!active || active.status === 'queued') && (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-line bg-surface-sunken px-3 py-2">
          <Button
            size="sm"
            variant="ghost"
            icon={<Play size={13} />}
            loading={start.isPending}
            onClick={() =>
              start.mutate({ role: active && active.role !== 'orchestrator' ? active.role : 'developer', force: true })
            }
          >
            Trotzdem starten
          </Button>
          <span className="min-w-0 flex-1 text-[12px] text-ink-muted">startet trotz offener Abhängigkeit</span>
        </div>
      )}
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
            {list.slice(0, 5).map((r, i) => (
              <RunRow key={r.id} r={r} open={isOpen(r, i)} onToggle={() => setToggled((t) => ({ ...t, [r.id]: !isOpen(r, i) }))} />
            ))}
          </ul>
          <p className="small m-0 text-ink-muted" data-testid="run-points">
            Storypunkte: <span className="mono text-ink">{storyPoints ?? 'keine (Standardmodell)'}</span>
          </p>
          <p className="small m-0 text-ink-muted">
            Tokens für dieses Ticket: <span className="mono text-ink">{fmt(total)}</span>
          </p>
        </>
      )}
    </section>
  );
}
