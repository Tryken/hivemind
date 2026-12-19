import { useEffect, useRef, useState, type ReactNode } from 'react';
import { MoreHorizontal } from 'lucide-react';

export type RowMenuItem = { label: string; icon?: ReactNode; onSelect: () => void; disabled?: boolean; danger?: boolean };

/** "…" menu for row actions. Fixed positioning so scroll containers (tables) never clip it. */
export function RowMenu({ label, items }: { label: string; items: RowMenuItem[] }) {
  const [pos, setPos] = useState<{ top: number; right: number }>();
  const ref = useRef<HTMLDivElement>(null);
  const open = !!pos;
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node)) setPos(undefined);
    };
    const hide = () => setPos(undefined);
    document.addEventListener('keydown', close);
    document.addEventListener('mousedown', close);
    window.addEventListener('scroll', hide, true);
    window.addEventListener('resize', hide);
    return () => {
      document.removeEventListener('keydown', close);
      document.removeEventListener('mousedown', close);
      window.removeEventListener('scroll', hide, true);
      window.removeEventListener('resize', hide);
    };
  }, [open]);
  return (
    <div ref={ref} className="relative inline-flex">
      <button
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setPos(open ? undefined : { top: r.bottom + 4, right: window.innerWidth - r.right });
        }}
        className="grid h-[44px] w-[44px] place-items-center rounded-md text-ink-muted hover:bg-surface-hover md:h-[28px] md:w-[28px]"
      >
        <MoreHorizontal size={16} />
      </button>
      {pos && (
        <div
          role="menu"
          style={{ top: pos.top, right: pos.right }}
          className="fixed z-50 min-w-[190px] rounded-lg border border-line bg-surface-raised p-1 shadow-pop"
        >
          {items.map((it) => (
            <button
              key={it.label}
              type="button"
              role="menuitem"
              disabled={it.disabled}
              onClick={() => {
                setPos(undefined);
                it.onSelect();
              }}
              className={`flex min-h-[44px] w-full items-center gap-2 rounded-md px-3 text-left text-[13px] hover:bg-surface-hover disabled:cursor-not-allowed disabled:text-ink-muted disabled:hover:bg-transparent md:min-h-[32px] ${
                it.danger ? 'text-error' : 'text-ink'
              }`}
            >
              {it.icon}
              {it.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
