import { useEffect, useRef, useState } from 'react';
import { MoreHorizontal } from 'lucide-react';
import { COMMENT_DELETE_DENIAL_TEXT, commentDeleteDenial, type Comment } from '@ab/shared';
import { useMe } from '../api/auth';

/** HIVE-153: "⋯" menu on a comment with "Löschen"; absent for agent comments and foreign ones. */
export function CommentMenu({ comment, onDelete }: { comment: Comment; onDelete: () => void }) {
  const me = useMe().data;
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('keydown', close);
    document.addEventListener('mousedown', close);
    return () => {
      document.removeEventListener('keydown', close);
      document.removeEventListener('mousedown', close);
    };
  }, [open]);
  if (!me || comment.authorRole !== 'human') return null;
  const denial = commentDeleteDenial(comment, me);
  if (denial === 'foreign' || denial === 'deleted') return null;
  return (
    <div ref={ref} className="relative ml-auto">
      <button
        type="button"
        aria-label="Kommentar-Aktionen"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="grid h-[44px] w-[44px] place-items-center rounded-md text-ink-muted hover:bg-surface-hover md:h-[30px] md:w-[30px]"
      >
        <MoreHorizontal size={16} />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 z-10 mt-1 min-w-[200px] rounded-lg border border-line bg-surface-raised p-1 shadow-pop">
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
        </div>
      )}
    </div>
  );
}
