import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { ArrowRight } from 'lucide-react';
import type { Column } from '@ab/shared';
import { nextColumn } from '../board/logic';

/** HIVE-57: "Weiter nach …" and "Verschieben nach …" items. Targets land at the top of the column. */
export function MoveItems({
  columns,
  columnId,
  onMove,
  onDone,
  skipNext = false,
}: {
  columns: Column[];
  columnId: string;
  onMove: (columnId: string) => void;
  onDone?: () => void;
  /** HIVE-265: phone shows "Weiter nach …" as its own bar, so the menu omits it */
  skipNext?: boolean;
}) {
  const next = nextColumn(columns, columnId);
  const others = [...columns].sort((a, b) => a.position - b.position).filter((c) => c.id !== columnId);
  const item =
    'flex w-full cursor-pointer items-center gap-2 rounded-sm px-2 py-1 text-left text-[13px] text-ink hover:bg-surface-hover focus:bg-surface-hover focus:outline-none';
  const pick = (id: string) => {
    onMove(id);
    onDone?.();
  };
  return (
    <>
      {next && !skipNext && (
        <button type="button" role="menuitem" className={item} onClick={() => pick(next.id)}>
          <ArrowRight size={14} />
          Weiter nach {next.name}
        </button>
      )}
      {others.length > 0 && (
        <div role="group" aria-label="Verschieben nach …">
          <div className="px-2 py-1 text-[12px] text-ink-muted">Verschieben nach …</div>
          {others.map((c) => (
            <button key={c.id} type="button" role="menuitem" className={item} onClick={() => pick(c.id)}>
              {c.name}
            </button>
          ))}
        </div>
      )}
    </>
  );
}

/** Small popup menu: closes on Escape and outside click, arrow keys move focus between items. */
export function Popup({
  children,
  onClose,
  style,
  label,
}: {
  children: ReactNode;
  onClose: () => void;
  style?: CSSProperties;
  label: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('[role=menuitem]')?.focus();
    const down = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    document.addEventListener('mousedown', down);
    return () => document.removeEventListener('mousedown', down);
  }, [onClose]);
  return (
    <div
      ref={ref}
      role="menu"
      aria-label={label}
      style={style}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        const items = [...(ref.current?.querySelectorAll<HTMLElement>('[role=menuitem]') ?? [])];
        const i = items.indexOf(document.activeElement as HTMLElement);
        if (e.key === 'Escape') {
          e.stopPropagation();
          onClose();
        } else if (e.key === 'ArrowDown') {
          e.preventDefault();
          items[(i + 1) % items.length]?.focus();
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          items[(i - 1 + items.length) % items.length]?.focus();
        }
        // keep Enter/Space from reaching the card's drag-and-drop key handler
        e.stopPropagation();
      }}
      className="z-30 flex min-w-[200px] flex-col rounded-md border border-line bg-surface-raised p-1 shadow-panel"
    >
      {children}
    </div>
  );
}

/** Button that opens the move menu below it (panel header). */
export function MoveMenuButton({
  columns,
  columnId,
  onMove,
}: {
  columns: Column[];
  columnId: string;
  onMove: (columnId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <span className="relative inline-block">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="inline-flex h-[26px] items-center max-md:!h-11 max-md:!px-4 gap-[6px] rounded-md border border-line bg-surface px-2 text-[13px] font-medium text-ink hover:bg-surface-hover"
      >
        Verschieben nach …
      </button>
      {open && (
        <Popup label="Verschieben nach …" onClose={() => setOpen(false)} style={{ position: 'absolute', top: '100%', left: 0, marginTop: 4 }}>
          <MoveItems columns={columns} columnId={columnId} onMove={onMove} onDone={() => setOpen(false)} />
        </Popup>
      )}
    </span>
  );
}
