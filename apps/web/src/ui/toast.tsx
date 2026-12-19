import { useEffect, useSyncExternalStore } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertTriangle, Check } from 'lucide-react';

interface ToastItem {
  id: number;
  tone: 'done' | 'error';
  title: string;
  description?: string;
  /** HIVE-126: "Rückgängig" button with a countdown bar */
  undo?: { run: () => void; ms: number };
  /** HIVE-153: "Erneut versuchen"; error toast with retry stays until dismissed */
  retry?: () => void;
}

/** HIVE-126: how long the undo button stays available */
export const UNDO_MS = 8000;

let items: ToastItem[] = [];
let nextId = 1;
const listeners = new Set<() => void>();
const set = (next: ToastItem[]) => {
  items = next;
  listeners.forEach((l) => l());
};

/** Tiny global toast store; no provider needed. */
export const toast = {
  show(tone: ToastItem['tone'], title: string, description?: string, ms: number | null = 4500, undo?: ToastItem['undo'], retry?: () => void) {
    const id = nextId++;
    set([...items, { id, tone, title, description, undo, retry }]);
    if (ms !== null) setTimeout(() => toast.dismiss(id), ms);
  },
  /** Success toast with a "Rückgängig" button for 8 seconds. */
  undo: (title: string, run: () => void, description?: string) =>
    toast.show('done', title, description, UNDO_MS, { run, ms: UNDO_MS }),
  success: (title: string, description?: string) => toast.show('done', title, description),
  error: (title: string, description?: string, retry?: () => void) =>
    toast.show('error', title, description, retry ? null : 4500, undefined, retry),
  dismiss: (id: number) => set(items.filter((t) => t.id !== id)),
  clear: () => set([]),
  items: () => items,
};

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function Toaster() {
  const list = useSyncExternalStore(subscribe, () => items);
  const has = list.length > 0;
  useEffect(() => {
    if (!has) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') toast.clear();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [has]);
  return (
    <div className="pointer-events-none fixed bottom-[calc(var(--nav-height)+var(--safe-bottom)+1rem)] right-4 z-50 md:bottom-4 flex flex-col gap-2" aria-live="polite">
      <AnimatePresence>
        {list.map((t) => (
          <motion.div
            key={t.id}
            role="status"
            initial={{ opacity: 0, y: 12, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8 }}
            transition={{ type: 'spring', stiffness: 420, damping: 32 }}
            className="pointer-events-auto flex w-[360px] items-start gap-3 rounded-lg border border-line bg-surface-raised p-3 shadow-pop"
          >
            <span
              className={`grid h-[22px] w-[22px] flex-none place-items-center rounded-pill ${t.tone === 'done' ? 'bg-done-soft text-done' : 'bg-error-soft text-error'}`}
            >
              {t.tone === 'done' ? <Check size={14} /> : <AlertTriangle size={14} />}
            </span>
            <div className="min-w-0 flex-1">
              <div className="body-strong">{t.title}</div>
              {t.description && <div className="small text-ink-muted">{t.description}</div>}
              {t.retry && (
                <button
                  type="button"
                  onClick={() => {
                    toast.dismiss(t.id);
                    t.retry!();
                  }}
                  className="mt-2 inline-flex min-h-[44px] items-center rounded-md border border-line px-3 text-[13px] text-ink hover:bg-surface-hover md:min-h-[30px]"
                >
                  Erneut versuchen
                </button>
              )}
              {t.undo && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      toast.dismiss(t.id);
                      t.undo!.run();
                    }}
                    className="mt-2 inline-flex min-h-[44px] items-center rounded-md border border-line px-3 text-[13px] text-ink hover:bg-surface-hover md:min-h-[30px]"
                  >
                    Rückgängig
                  </button>
                  <div className="mt-2 h-[3px] overflow-hidden rounded-pill bg-surface-sunken motion-reduce:hidden" aria-hidden>
                    <motion.div
                      className="h-full bg-accent"
                      initial={{ width: '100%' }}
                      animate={{ width: '0%' }}
                      transition={{ duration: t.undo.ms / 1000, ease: 'linear' }}
                    />
                  </div>
                </>
              )}
            </div>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
