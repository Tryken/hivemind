import { useEffect, useState } from 'react';
import type { AgentRun } from '@ab/shared';
import { runTokens } from '../api/runs';
import { duration } from '../ui/time';

const fmt = (n: number) => n.toLocaleString('de-DE');
const short = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)} Mio` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));

/** Running: ticks every second from the start. Finished: the total duration. */
export function RunTimer({ run }: { run: Pick<AgentRun, 'status' | 'startedAt' | 'finishedAt'> }) {
  const running = run.status === 'running';
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [running]);
  if (!run.startedAt) return null;
  const end = running ? now : run.finishedAt ? new Date(run.finishedAt).getTime() : null;
  if (end === null) return null;
  return (
    <span className="mono text-ink-muted" title={running ? 'Laufzeit' : 'Dauer'}>
      {duration(end - new Date(run.startedAt).getTime())}
    </span>
  );
}

/** HIVE-53: number of CodeGraph calls of the run, so one sees whether the agent uses it. */
export function RunCodegraph({ run }: { run: Pick<AgentRun, 'live'> }) {
  const n = run.live?.codegraphCalls;
  if (n === undefined) return null;
  return (
    <span className="mono text-ink-muted" title="Aufrufe von CodeGraph in diesem Lauf">
      CG {n}
    </span>
  );
}

/** "12k + 340k Cache": new tokens and cache reads apart, cache costs about a tenth. */
export function RunTokens({ run, compact }: { run: AgentRun; compact?: boolean }) {
  const t = runTokens(run);
  const title = `${fmt(t.fresh)} neue Tokens, ${fmt(t.cache)} aus dem Cache (kosten etwa ein Zehntel)`;
  return (
    <span className="mono text-ink-muted" title={title}>
      {compact ? short(t.fresh) : fmt(t.fresh)}
      {t.cache > 0 && <span className="text-ink-faint"> + {short(t.cache)} Cache</span>}
    </span>
  );
}
