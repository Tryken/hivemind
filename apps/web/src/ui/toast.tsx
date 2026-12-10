import { useSyncExternalStore } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertTriangle, Check } from 'lucide-react';

interface ToastItem {
  id: number;
  tone: 'done' | 'error';
  title: string;
  description?: string;
}

let items: ToastItem[] = [];
let nextId = 1;
const listeners = new Set<() => void>();
const set = (next: ToastItem[]) => {
  items = next;
  listeners.forEach((l) => l());
};

/** Tiny global toast store; no provider needed. */
export const toast = {
  show(tone: ToastItem['tone'], title: string, description?: string, ms = 4500) {
    const id = nextId++;
    set([...items, { id, tone, title, description }]);
    setTimeout(() => toast.dismiss(id), ms);
  },
  success: (title: string, description?: string) => toast.show('done', title, description),
  error: (title: string, description?: string) => toast.show('error', title, description),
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
  return (
    <div className="pointer-events-none fixed bottom-4 right-4 z-50 flex flex-col gap-2" aria-live="polite">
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
            </div>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
