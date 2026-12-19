import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { MoreHorizontal } from 'lucide-react';
import { COMMENT_DELETE_DENIAL_TEXT, commentDeleteDenial, type Comment } from '@ab/shared';
import { useMe } from '../api/auth';

const MARGIN = 8;
const GAP = 4;

/** HIVE-262: menu position anchored to the trigger: right edge aligned, flips above when below does not fit, clamped to the viewport. */
export function menuPosition(
  anchor: { top: number; bottom: number; right: number },
  menu: { width: number; height: number },
  viewport: { width: number; height: number },
): { top: number; left: number } {
  const below = anchor.bottom + GAP;
  const fitsBelow = below + menu.height + MARGIN <= viewport.height;
  const top = fitsBelow ? below : Math.max(MARGIN, anchor.top - GAP - menu.height);
  const left = Math.min(Math.max(MARGIN, anchor.right - menu.width), viewport.width - menu.width - MARGIN);
  return { top, left };
}

/** HIVE-153: "⋯" menu on a comment with "Löschen"; absent for agent comments and foreign ones. */
export function CommentMenu({ comment, onDelete }: { comment: Comment; onDelete: () => void }) {
  const me = useMe().data;
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const sheet = typeof window !== 'undefined' && window.matchMedia?.('(max-width: 767px)').matches;
  useLayoutEffect(() => {
    if (!open || sheet || !trigger.current || !menu.current) return;
    const a = trigger.current.getBoundingClientRect();
    const m = menu.current.getBoundingClientRect();
    setPos(
      menuPosition(a, { width: m.width, height: m.height }, { width: window.innerWidth, height: window.innerHeight }),
    );
  }, [open, sheet]);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent) {
        if (e.key === 'Escape') setOpen(false);
      } else if (!menu.current?.contains(e.target as Node) && !trigger.current?.contains(e.target as Node)) setOpen(false);
    };
    const dismiss = () => setOpen(false);
    document.addEventListener('keydown', close);
    document.addEventListener('mousedown', close);
    window.addEventListener('resize', dismiss);
    window.addEventListener('scroll', dismiss, true);
    return () => {
      document.removeEventListener('keydown', close);
      document.removeEventListener('mousedown', close);
      window.removeEventListener('resize', dismiss);
      window.removeEventListener('scroll', dismiss, true);
    };
  }, [open]);
  if (!me || comment.authorRole !== 'human') return null;
  const denial = commentDeleteDenial(comment, me);
  if (denial === 'foreign' || denial === 'deleted') return null;
  return (
    <div className="relative ml-auto">
      <button
        ref={trigger}
        type="button"
        aria-label="Kommentar-Aktionen"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => {
          setPos(null);
          setOpen((o) => !o);
        }}
        className="grid h-[44px] w-[44px] place-items-center rounded-md text-ink-muted hover:bg-surface-hover md:h-[30px] md:w-[30px]"
      >
        <MoreHorizontal size={16} />
      </button>
      {open &&
        createPortal(
          <div
            ref={menu}
            role="menu"
            style={sheet ? undefined : { top: pos?.top ?? 0, left: pos?.left ?? 0, visibility: pos ? 'visible' : 'hidden' }}
            className={
              sheet
                ? 'fixed inset-x-0 bottom-[calc(var(--nav-height)+var(--safe-bottom))] z-[var(--z-sheet)] rounded-t-lg border-t border-line bg-surface-raised p-2 shadow-pop'
                : 'fixed z-[var(--z-sheet)] min-w-[200px] rounded-lg border border-line bg-surface-raised p-1 shadow-pop'
            }
          >
            <button
              type="button"
              role="menuitem"
              disabled={!!denial}
              onClick={() => {
                setOpen(false);
                onDelete();
              }}
              className="flex min-h-[44px] w-full flex-col justify-center rounded-md px-3 text-left text-[13px] text-error hover:bg-surface-hover disabled:cursor-not-allowed disabled:text-ink-muted disabled:hover:bg-transparent md:min-h-[32px]"
            >
              Löschen
              {denial && <span className="small text-ink-muted">{COMMENT_DELETE_DENIAL_TEXT[denial]}</span>}
            </button>
          </div>,
          document.body,
        )}
    </div>
  );
}
