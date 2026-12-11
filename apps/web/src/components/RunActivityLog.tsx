import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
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
import { useActivityPaging, useRunActivity } from '../api/runs';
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

const ESTIMATE = 28;
const OVERSCAN = 8;
/** Scrolled this close to the top / bottom (px) the next page is fetched. */
const EDGE = 120;

interface EntryProps {
  e: RunActivity;
  index: number;
  top: number;
  open: boolean;
  onToggle: (open: boolean) => void;
  measure: (el: HTMLLIElement | null) => void;
}

/** Positioned row of the virtual list; its open/closed state lives in the parent so it survives unmounting. */
function Entry({ e, index, top, open, onToggle, measure }: EntryProps) {
  const failed = e.ok === false;
  const Icon = e.kind === 'result' && failed ? CircleX : ICON[e.kind];
  const tone = e.kind === 'denied' || failed ? 'text-error' : e.kind === 'result' ? 'text-ink-faint' : e.kind === 'text' ? 'text-ink' : 'text-ink-muted';
  const line = (
    <span className={`min-w-0 flex-1 break-words ${MONO.has(e.kind) ? 'mono' : ''}`}>{e.summary}</span>
  );
  return (
    <li
      ref={measure}
      data-index={index}
      style={{ transform: `translateY(${top}px)` }}
      className={`absolute left-0 top-0 flex w-full gap-2 px-3 py-1 text-[13px] ${e.kind === 'result' ? 'pl-8' : ''} ${tone}`}
    >
      <span className="mono shrink-0 text-[11px] leading-5 text-ink-faint">{time(e.at)}</span>
      <Icon size={14} className="mt-[3px] shrink-0" aria-hidden />
      {e.detail ? (
        <details className="min-w-0 flex-1" open={open} onToggle={(ev) => onToggle(ev.currentTarget.open)}>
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
  const paging = useActivityPaging(runId);
  const [filter, setFilter] = useState('all');
  const box = useRef<HTMLDivElement>(null);
  const [follow, setFollow] = useState(true);
  /** Opened details by line id; rows unmount while scrolled away, the state must not. */
  const [opened, setOpened] = useState<Set<number>>(() => new Set());
  const kinds = FILTERS.find((f) => f.id === filter)!.kinds;
  const list = useMemo(
    () => (q.data ?? []).filter((e) => !kinds || kinds.includes(e.kind) || (filter === 'problems' && e.ok === false)),
    [q.data, kinds, filter],
  );
  const count = list.length;
  const anchor = useRef<{ id: number; off: number } | null>(null);

  const virtualizer = useVirtualizer({
    count,
    getScrollElement: () => box.current,
    estimateSize: () => ESTIMATE,
    overscan: OVERSCAN,
    initialRect: { width: 600, height },
    getItemKey: (i) => list[i]?.id ?? `i${i}`,
  });
  const total = virtualizer.getTotalSize();

  // after older lines were put in front: keep the first visible line where it was
  const firstId = list[0]?.id;
  useLayoutEffect(() => {
    const a = anchor.current;
    if (!a || !box.current) return;
    const idx = list.findIndex((e) => e.id === a.id);
    const start = idx > 0 ? virtualizer.getOffsetForIndex(idx, 'start')?.[0] : undefined;
    if (start !== undefined) box.current.scrollTop = start + a.off;
    anchor.current = null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firstId]);

  useLayoutEffect(() => {
    if (follow && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [count, total, follow]);
  useEffect(() => setFollow(true), [filter]);

  const onScroll = () => {
    const el = box.current!;
    setFollow(el.scrollHeight - el.scrollTop - el.clientHeight < 24);
    if (el.scrollTop < EDGE && !paging.window.atStart && count > 0) {
      const first = virtualizer.getVirtualItems()[0];
      const item = first && list[first.index];
      if (item?.id !== undefined && first) anchor.current = { id: item.id, off: el.scrollTop - first.start };
      void paging.loadOlder();
    } else if (paging.window.detached && el.scrollHeight - el.scrollTop - el.clientHeight < EDGE) {
      void paging.loadNewer();
    }
  };

  const toNewest = () => {
    if (paging.window.detached) void q.refetch();
    setFollow(true);
  };
  const setOpen = (id: number | undefined, open: boolean) => {
    if (id === undefined) return;
    setOpened((s) => {
      if (s.has(id) === open) return s;
      const n = new Set(s);
      if (open) n.add(id);
      else n.delete(id);
      return n;
    });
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
            <ol className="relative m-0 w-full list-none p-0" style={{ height: total }}>
              {virtualizer.getVirtualItems().map((v) => {
                const e = list[v.index]!;
                return (
                  <Entry
                    key={v.key}
                    e={e}
                    index={v.index}
                    top={v.start}
                    open={e.id !== undefined && opened.has(e.id)}
                    onToggle={(o) => setOpen(e.id, o)}
                    measure={virtualizer.measureElement}
                  />
                );
              })}
            </ol>
          )}
        </div>
        {!follow && count > 0 && (
          <button
            type="button"
            onClick={toNewest}
            className="absolute bottom-2 right-3 inline-flex items-center gap-1 rounded-pill border border-line bg-surface-raised px-2 py-1 text-[12px] shadow-pop"
          >
            <ArrowDown size={12} /> Zum Neuesten
          </button>
        )}
      </div>
    </div>
  );
}
