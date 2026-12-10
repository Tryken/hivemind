import { useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertTriangle, Bell, Check, Clock, HelpCircle, MessageSquare } from 'lucide-react';
import type { Notification, NotificationKind } from '@ab/shared';
import { boardApi, useNotifications } from '../api/board';
import { useUi } from '../stores/ui';
import { Button, Skeleton } from '../ui/components';

const KIND: Record<NotificationKind, [typeof Bell, string]> = {
  question: [HelpCircle, 'bg-wait-soft text-wait'],
  reply: [MessageSquare, 'bg-run-soft text-run'],
  ready: [Check, 'bg-done-soft text-done'],
  failed: [AlertTriangle, 'bg-error-soft text-error'],
  limit: [Clock, 'bg-wait-soft text-wait'],
};

const ago = (iso: string, now = Date.now()) => {
  const m = Math.round((now - new Date(iso).getTime()) / 60_000);
  if (m < 1) return 'gerade eben';
  if (m < 60) return `vor ${m} Min.`;
  const h = Math.round(m / 60);
  return h < 24 ? `vor ${h} Std.` : new Date(iso).toLocaleDateString('de-DE');
};

/** F-07: bell with unread counter; entries jump to their ticket and get marked read. */
export function NotificationBell() {
  const { data, isPending } = useNotifications();
  const open = useUi((s) => s.bellOpen);
  const setOpen = useUi((s) => s.setBell);
  const navigate = useNavigate();
  const unread = data?.filter((n) => !n.read).length ?? 0;

  const go = (n: Notification) => {
    if (!n.read) void boardApi.markRead([n.id]);
    setOpen(false);
    if (n.projectKey && n.ticketKey) navigate(`/p/${n.projectKey}/t/${n.ticketKey}`);
  };

  return (
    <div className="relative">
      <button
        type="button"
        aria-label={unread ? `Benachrichtigungen, ${unread} ungelesen` : 'Benachrichtigungen'}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="relative inline-grid h-[30px] w-[30px] place-items-center rounded-md text-ink-muted transition duration-fast hover:bg-surface-hover hover:text-ink"
      >
        <Bell size={16} />
        <AnimatePresence>
          {unread > 0 && (
            <motion.span
              initial={{ scale: 0.4 }}
              animate={{ scale: 1 }}
              exit={{ scale: 0 }}
              transition={{ type: 'spring', stiffness: 500, damping: 20 }}
              className="absolute -right-[3px] -top-[3px] h-4 min-w-4 rounded-pill bg-accent px-1 text-[10px] font-semibold leading-4 text-on-accent"
            >
              {unread}
            </motion.span>
          )}
        </AnimatePresence>
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            role="dialog"
            aria-label="Benachrichtigungen"
            initial={{ opacity: 0, y: -4, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.16 }}
            className="absolute right-0 top-9 z-40 w-[380px] rounded-xl border border-line bg-surface-raised p-[6px] shadow-pop"
          >
            <div className="flex items-center justify-between px-3 py-2">
              <span className="heading">Benachrichtigungen</span>
              {unread > 0 && (
                <Button size="sm" variant="ghost" onClick={() => void boardApi.markRead('all')}>
                  Alle gelesen
                </Button>
              )}
            </div>
            {isPending ? (
              <div className="flex flex-col gap-2 p-3">
                <Skeleton className="w-3/4" />
                <Skeleton className="w-1/2" />
              </div>
            ) : !data?.length ? (
              <p className="small m-0 px-3 pb-4 pt-1 text-ink-muted">
                Noch nichts. Hier landen Rückfragen und fertige Tickets der Agenten.
              </p>
            ) : (
              <ul className="m-0 max-h-[420px] list-none overflow-y-auto p-0">
                {data.map((n) => {
                  const [Icon, tone] = KIND[n.kind];
                  return (
                    <li key={n.id}>
                      <button
                        type="button"
                        onClick={() => go(n)}
                        className="flex w-full items-start gap-[10px] rounded-md px-3 py-[10px] text-left transition duration-fast hover:bg-surface-hover"
                      >
                        <span className={`grid h-[26px] w-[26px] flex-none place-items-center rounded-pill ${tone}`}>
                          <Icon size={14} />
                        </span>
                        <span className="flex min-w-0 flex-1 flex-col gap-[2px]">
                          <span
                            className={`text-[13px] leading-[18px] ${n.read ? 'text-ink-muted' : 'font-medium text-ink'}`}
                          >
                            {n.title}
                          </span>
                          <span className="text-[12px] text-ink-muted">
                            {n.ticketKey ? `${n.ticketKey} · ` : ''}
                            {ago(n.createdAt)}
                          </span>
                        </span>
                        {!n.read && (
                          <span aria-label="Ungelesen" className="mt-[6px] h-2 w-2 flex-none rounded-pill bg-accent" />
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
