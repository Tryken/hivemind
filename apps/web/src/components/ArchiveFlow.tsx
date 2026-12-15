import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { Ticket } from '@ab/shared';
import { useArchiveTicket } from '../api/board';

/** HIVE-152: confirm dialog while an agent works on the ticket; "Abbrechen" has the focus and changes nothing. */
export function ArchiveRunDialog({ ticket, onCancel, onConfirm }: { ticket: Ticket; onCancel: () => void; onConfirm: () => void }) {
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    cancel.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);
  return createPortal(
    <div className="fixed inset-0 z-50 grid place-items-center bg-scrim p-4" onClick={(e) => {
      e.stopPropagation();
      onCancel();
    }}>
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="archive-run-title"
        aria-describedby="archive-run-text"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.stopPropagation()}
        className="flex w-full max-w-[420px] flex-col gap-3 rounded-lg border border-line bg-surface-raised p-4 shadow-panel"
      >
        <h2 id="archive-run-title" className="title m-0">
          Agent läuft noch
        </h2>
        <p id="archive-run-text" className="small m-0 text-ink-muted">
          An {ticket.key} arbeitet gerade ein Agent. Beim Archivieren wird er gestoppt.
        </p>
        <div className="flex justify-end gap-2">
          <button
            ref={cancel}
            type="button"
            onClick={onCancel}
            className="h-[44px] rounded-md border border-line px-4 text-[14px] text-ink md:h-[34px]"
          >
            Abbrechen
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="h-[44px] rounded-md bg-accent px-4 text-[14px] text-on-accent md:h-[34px]"
          >
            Stoppen und archivieren
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** Archive action plus the confirm dialog for running agents; render `dialog` once next to the trigger. */
export function useArchiveFlow(projectKey: string): { archive: (t: Ticket) => void; pending: boolean; dialog: ReactNode } {
  const [confirm, setConfirm] = useState<Ticket | null>(null);
  const mutation = useArchiveTicket(projectKey, setConfirm);
  return {
    archive: (ticket) => mutation.mutate({ ticket }),
    pending: mutation.isPending,
    dialog: confirm && (
      <ArchiveRunDialog
        ticket={confirm}
        onCancel={() => setConfirm(null)}
        onConfirm={() => {
          mutation.mutate({ ticket: confirm, stopRuns: true });
          setConfirm(null);
        }}
      />
    ),
  };
}
