import { useState } from 'react';
import { PageContainer } from '../components/PageContainer';
import { Link } from 'react-router-dom';
import { Bot, ChevronDown, ChevronRight, Square } from 'lucide-react';
import type { ActiveRun } from '@ab/shared';
import { runState, useActiveRuns, useQueue, useStopRun } from '../api/runs';
import { ApiError } from '../api/client';
import { useProjects } from '../api/board';
import { AgentCountControl } from '../components/AgentCountControl';
import { PauseAllButton } from '../components/PauseAllButton';
import { AgentAvatar, AgentStatus, Button, EmptyState, ErrorState, Skeleton } from '../ui/components';
import { RunActivityLog } from '../components/RunActivityLog';
import { RunCodegraph, RunTimer, RunTokens } from '../components/RunInfo';

const ROLE: Record<ActiveRun['role'], string> = {
  orchestrator: 'Orchestrator',
  consultant: 'Consultant',
  developer: 'Entwickler',
  reviewer: 'Reviewer',
  designer: 'Designer',
};

function Row({ r, open, onToggle }: { r: ActiveRun; open: boolean; onToggle: () => void }) {
  const stop = useStopRun();
  const base = r.status === 'running' ? (r.live?.step ?? 'startet') : r.status === 'waiting' ? 'wartet auf deine Antwort' : r.waitReason;
  const what = r.queueRank ? `${base} · Platz ${r.queueRank}: ${r.queueReason}` : base;
  return (
    <li className="flex flex-col border-b border-line last:border-b-0">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          aria-label={`Verlauf ${r.ticketKey ?? 'Chat'}`}
          className="text-ink-muted hover:text-ink"
        >
          {open ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
        </button>
        <AgentAvatar role={r.role} small />
        <div className="flex min-w-0 flex-1 basis-40 flex-col">
          <div className="flex min-w-0 items-center gap-2">
            {r.ticketKey ? (
              <Link to={`/p/${r.projectKey}/t/${r.ticketKey}`} className="mono shrink-0">
                {r.ticketKey}
              </Link>
            ) : (
              <Link to={`/p/${r.projectKey}/chat`} className="mono shrink-0">
                {r.projectKey} Chat
              </Link>
            )}
            <span className="truncate font-medium">{r.ticketTitle ?? 'Orchestrator'}</span>
          </div>
          <span className="small truncate text-ink-muted" title={what ?? undefined}>
            {ROLE[r.role]} · {r.model}
            {r.machineName ? ` · ${r.machineName}` : ''} · {what}
          </span>
        </div>
        <RunTokens run={r} compact />
        <RunCodegraph run={r} />
        <RunTimer run={r} />
        <AgentStatus state={runState(r)!} />
        {(r.status === 'running' || r.status === 'queued') && (
          <Button size="sm" variant="ghost" icon={<Square size={13} />} loading={stop.isPending} onClick={() => stop.mutate(r.id)}>
            Stoppen
          </Button>
        )}
      </div>
      {open && (
        <div className="px-4 pb-4">
          <RunActivityLog runId={r.id} live={r.status === 'running'} height={420} />
        </div>
      )}
    </li>
  );
}

/** HIVE-24: what every agent is doing right now, over all projects, live. */
export function AgentsPage() {
  const runs = useActiveRuns();
  const queue = useQueue();
  const projects = useProjects();
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const all = runs.data ?? [];
  const list = all.filter((r) => r.status === 'running');
  const queued = all.filter((r) => r.status === 'queued');
  const waiting = all.filter((r) => r.status === 'waiting');
  const boardKey = (waiting[0] ?? queued[0])?.projectKey;
  const pausedProject = projects.data?.find((p) => p.paused);
  const pauseReason = pausedProject
    ? 'Projekt pausiert'
    : queue.data?.pausedReason === 'limit'
      ? `Limit erreicht${queue.data.pausedUntil ? ` bis ${new Date(queue.data.pausedUntil).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}` : ''}`
      : queue.data?.pausedReason === 'update'
        ? 'Server-Update'
        : null;

  return (
    <PageContainer width="wide">
      <div className="small text-ink-muted">
        Hivemind · <Link to="/agents/bibliothek">Agenten-Vorlagen</Link>
      </div>
      <div className="flex items-baseline gap-3">
        <h1 className="display m-0">Laufende Agenten</h1>
        {runs.isSuccess && (queued.length > 0 || waiting.length > 0) && (
          <span className="small text-ink-muted">
            <Link to={boardKey ? `/p/${boardKey}` : '/'}>
              {queued.length} in der Warteschlange · {waiting.length} warten auf dich
            </Link>
          </span>
        )}
      </div>
      {projects.isPending && <Skeleton className="h-6 w-64" />}
      {projects.isError && <span className="small text-ink-muted">Agentenzahl nicht ladbar</span>}
      {projects.data && projects.data.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          {projects.data.map((p) => (
            <span key={p.id} className="inline-flex flex-wrap items-center gap-2">
              <span className="mono text-ink-muted">{p.key}</span>
              <PauseAllButton projectKey={p.key} paused={p.paused} pausedAt={p.pausedAt} />
              <AgentCountControl project={p} />
            </span>
          ))}
        </div>
      )}
      <section className="rounded-lg border border-line bg-surface">
        {runs.isPending ? (
          <div className="flex flex-col gap-3 p-4" aria-label="Agenten laden">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
        ) : runs.isError ? (
          <ErrorState
            message={runs.error instanceof ApiError ? runs.error.message : 'Server nicht erreichbar'}
            onRetry={() => void runs.refetch()}
          />
        ) : list.length === 0 ? (
          <EmptyState icon={<Bot size={18} />} title="Gerade arbeitet kein Agent." description={pauseReason ?? 'Laufende Agenten aller Projekte erscheinen hier live.'} />
        ) : (
          <ul className="m-0 list-none p-0">
            {list.map((r) => (
              <Row
                key={r.id}
                r={r}
                open={open[r.id] ?? false}
                onToggle={() => setOpen((o) => ({ ...o, [r.id]: !(o[r.id] ?? false) }))}
              />
            ))}
          </ul>
        )}
      </section>
    </PageContainer>
  );
}
