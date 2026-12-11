import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  Ban,
  BookOpen,
  CircleCheck,
  CircleX,
  Gauge,
  Info,
  KanbanSquare,
  MessageSquareText,
  PenLine,
  Search,
  Terminal,
} from 'lucide-react';
import type { ActivityKind, RunActivity } from '@ab/shared';
import { useRunActivity } from '../api/runs';
import { EmptyState, ErrorState, Skeleton } from '../ui/components';

const ICON: Record<ActivityKind, typeof Info> = {
  text: MessageSquareText,
  read: BookOpen,
  search: Search,
  write: PenLine,
  command: Terminal,
  board: KanbanSquare,
  result: CircleCheck,
  progress: Gauge,
  denied: Ban,
  system: Info,
};

const FILTERS: { id: string; label: string; kinds: ActivityKind[] | null }[] = [
  { id: 'all', label: 'Alles', kinds: null },
  { id: 'text', label: 'Text', kinds: ['text'] },
  { id: 'read', label: 'Lesen', kinds: ['read', 'search'] },
  { id: 'write', label: 'Schreiben', kinds: ['write'] },
  { id: 'command', label: 'Befehle', kinds: ['command'] },
  { id: 'board', label: 'Board', kinds: ['board'] },
  { id: 'problems', label: 'Probleme', kinds: ['denied'] },
];

const time = (iso: string) => new Date(iso).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const MONO = new Set<ActivityKind>(['command', 'read', 'search', 'write']);

function Entry({ e }: { e: RunActivity }) {
  const failed = e.ok === false;
  const Icon = e.kind === 'result' && failed ? CircleX : ICON[e.kind];
  const tone = e.kind === 'denied' || failed ? 'text-error' : e.kind === 'result' ? 'text-ink-faint' : e.kind === 'text' ? 'text-ink' : 'text-ink-muted';
  const line = (
    <span className={`min-w-0 flex-1 break-words ${MONO.has(e.kind) ? 'mono' : ''}`}>{e.summary}</span>
  );
  return (
    <li className={`flex gap-2 px-3 py-1 text-[13px] ${e.kind === 'result' ? 'pl-8' : ''} ${tone}`}>
      <span className="mono shrink-0 text-[11px] leading-5 text-ink-faint">{time(e.at)}</span>
      <Icon size={14} className="mt-[3px] shrink-0" aria-hidden />
      {e.detail ? (
        <details className="min-w-0 flex-1">
          <summary className="flex cursor-pointer list-none gap-2">{line}</summary>
          <pre className="mono mt-1 max-h-[320px] overflow-auto whitespace-pre-wrap rounded-md border border-line bg-surface-sunken p-2 text-[12px] text-ink-muted">
            {e.detail}
          </pre>
        </details>
      ) : (
        line
      )}
    </li>
  );
}

/** HIVE-24: what the agent does, live, like a Claude Code transcript. Follows new lines unless you scrolled up. */
export function RunActivityLog({ runId, live, height = 360 }: { runId: string; live?: boolean; height?: number }) {
  const q = useRunActivity(runId);
  const [filter, setFilter] = useState('all');
  const box = useRef<HTMLDivElement>(null);
  const [follow, setFollow] = useState(true);
  const kinds = FILTERS.find((f) => f.id === filter)!.kinds;
  const list = (q.data ?? []).filter((e) => !kinds || kinds.includes(e.kind) || (filter === 'problems' && e.ok === false));
  const count = list.length;

  useLayoutEffect(() => {
    if (follow && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [count, follow]);
  useEffect(() => setFollow(true), [filter]);

  const onScroll = () => {
    const el = box.current!;
    setFollow(el.scrollHeight - el.scrollTop - el.clientHeight < 24);
  };

  return (
    <div className="flex flex-col gap-2" aria-label="Verlauf des Agenten">
      <div className="flex flex-wrap gap-1" role="group" aria-label="Filter">
        {FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            aria-pressed={filter === f.id}
            onClick={() => setFilter(f.id)}
            className={`rounded-pill border px-2 py-[2px] text-[12px] transition duration-fast ${
              filter === f.id ? 'border-accent bg-accent-soft text-accent-text' : 'border-line text-ink-muted hover:text-ink'
            }`}
          >
            {f.label}
          </button>
        ))}
        {live && <span className="caption ml-auto self-center text-done">● live</span>}
      </div>
      <div className="relative">
        <div
          ref={box}
          onScroll={onScroll}
          style={{ maxHeight: height }}
          className="overflow-auto rounded-md border border-line bg-surface py-1"
        >
          {q.isPending ? (
            <div className="flex flex-col gap-2 p-3" aria-label="Verlauf lädt">
              <Skeleton className="w-2/3" />
              <Skeleton className="w-1/2" />
            </div>
          ) : q.isError ? (
            <ErrorState message="Verlauf konnte nicht geladen werden" onRetry={() => void q.refetch()} />
          ) : count === 0 ? (
            <EmptyState
              icon={<Info size={18} />}
              title={filter === 'all' ? 'Noch keine Einträge' : 'Nichts in diesem Filter'}
              description={filter === 'all' ? 'Sobald der Agent arbeitet, erscheint hier jeder Schritt.' : undefined}
            />
          ) : (
            <ol className="m-0 list-none p-0">
              {list.map((e, i) => (
                <Entry key={e.id ?? i} e={e} />
              ))}
            </ol>
          )}
        </div>
        {!follow && count > 0 && (
          <button
            type="button"
            onClick={() => setFollow(true)}
            className="absolute bottom-2 right-3 inline-flex items-center gap-1 rounded-pill border border-line bg-surface-raised px-2 py-1 text-[12px] shadow-pop"
          >
            <ArrowDown size={12} /> Zum Neuesten
          </button>
        )}
      </div>
    </div>
  );
}
