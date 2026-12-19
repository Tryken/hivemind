import { useEffect, useRef, useState, type ReactNode, type TouchEvent } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import type { Board } from '@ab/shared';
import { NARROW_QUERY } from '../stores/ui';
import { activeColumnIndex, columnCount, swipeTarget } from './logic';

/** HIVE-100: true while the window is phone width (same breakpoint as the narrow sidebar). */
export function useIsMobile(): boolean {
  const query = () => typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia(NARROW_QUERY).matches;
  const [mobile, setMobile] = useState(query);
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia(NARROW_QUERY);
    const onChange = () => setMobile(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return mobile;
}

/** Tab strip with column name and count; scrolls horizontally and keeps the active tab visible. */
export function ColumnTabs({
  board,
  activeId,
  onSelect,
}: {
  board: Board;
  activeId: string;
  onSelect: (columnId: string) => void;
}) {
  const activeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    activeRef.current?.scrollIntoView?.({ inline: 'nearest', block: 'nearest' });
  }, [activeId]);
  return (
    <div role="tablist" aria-label="Spalten" className="flex flex-none gap-1 overflow-x-auto border-b border-line px-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      {board.columns.map((c) => {
        const active = c.id === activeId;
        return (
          <button
            key={c.id}
            ref={active ? activeRef : undefined}
            role="tab"
            type="button"
            aria-selected={active}
            onClick={() => onSelect(c.id)}
            className={`inline-flex min-h-[44px] flex-none items-center gap-2 whitespace-nowrap rounded-md px-3 text-[14px] transition duration-fast ease-out motion-reduce:transition-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus-ring ${
              active ? 'bg-surface-hover font-medium text-ink' : 'text-ink-muted'
            }`}
          >
            {c.name}
            <span className="text-[12px] text-ink-muted">{columnCount(board, c.id)}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Shows exactly one column; swiping sideways or tapping a tab switches. `children` renders the active column. */
export function MobileBoard({
  board,
  activeId,
  onChange,
  children,
}: {
  board: Board;
  activeId: string | null;
  onChange: (columnId: string) => void;
  children: (columnId: string) => ReactNode;
}) {
  const reduced = useReducedMotion();
  const start = useRef<{ x: number; y: number } | null>(null);
  const index = activeColumnIndex(board.columns, activeId);
  const current = board.columns[index];
  if (!current) return null;
  const onTouchStart = (e: TouchEvent) => {
    const t = e.touches[0];
    start.current = t ? { x: t.clientX, y: t.clientY } : null;
  };
  const onTouchEnd = (e: TouchEvent) => {
    const t = e.changedTouches[0];
    const s = start.current;
    start.current = null;
    if (!t || !s) return;
    const next = swipeTarget(index, board.columns.length, t.clientX - s.x, t.clientY - s.y);
    const target = board.columns[next];
    if (target && next !== index) onChange(target.id);
  };
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden" data-testid="mobile-board">
      <ColumnTabs board={board} activeId={current.id} onSelect={onChange} />
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden px-4 pb-4 pt-2" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
        <motion.div
          key={current.id}
          className="flex min-h-0 flex-1 flex-col"
          initial={reduced ? false : { opacity: 0, x: 16 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ duration: reduced ? 0 : 0.18 }}
        >
          {children(current.id)}
        </motion.div>
      </div>
    </div>
  );
}
