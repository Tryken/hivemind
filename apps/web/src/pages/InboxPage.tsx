import { Link } from 'react-router-dom';
import { Inbox } from 'lucide-react';
import type { InboxItem, InboxSection } from '@ab/shared';
import { useInbox } from '../api/inbox';
import { ApiError } from '../api/client';
import { EmptyState, ErrorState, Skeleton } from '../ui/components';

const SECTIONS: { id: InboxSection; label: string; action: string; tone: string }[] = [
  { id: 'questions', label: 'Rückfragen', action: 'Beantworten', tone: 'wait' },
  { id: 'approvals', label: 'Freigaben', action: 'Ansehen', tone: 'accent' },
  { id: 'testing', label: 'Bereit zum Testen', action: 'Öffnen', tone: 'done' },
];

function Card({ item, action, wait }: { item: InboxItem; action: string; wait: boolean }) {
  return (
    <li
      className={`flex min-h-[44px] flex-col gap-2 rounded-lg border bg-surface px-4 py-3 shadow-card ${wait ? 'border-wait' : 'border-line'}`}
    >
      <span className="mono caption text-ink-muted">
        {item.ticketKey}
        {item.role ? ` · ${item.role}` : ''}
      </span>
      <span className="font-semibold">{item.title}</span>
      {item.detail && <span className="small text-ink-muted">{item.detail}</span>}
      <Link
        to={`/p/${item.projectKey}/t/${item.ticketKey}`}
        className="inline-flex min-h-[44px] items-center justify-center rounded-md border border-line px-4 font-semibold text-ink no-underline transition duration-fast hover:bg-surface-hover motion-reduce:transition-none"
      >
        {action}
      </Link>
    </li>
  );
}

function Loading() {
  return (
    <div className="flex flex-col gap-3 p-4" aria-label="Posteingang lädt">
      {[0, 1, 2].map((i) => (
        <div key={i} className="flex flex-col gap-2 rounded-lg border border-line bg-surface p-4">
          <Skeleton className="w-16" />
          <Skeleton className="w-2/3" />
          <Skeleton className="w-full" />
        </div>
      ))}
    </div>
  );
}

export function InboxPage() {
  const q = useInbox();
  return (
    <div className="mx-auto flex w-full max-w-[720px] flex-col gap-4 p-4">
      <h1 className="heading">Posteingang</h1>
      {q.isPending ? (
        <Loading />
      ) : q.isError ? (
        <ErrorState message={q.error instanceof ApiError ? q.error.message : 'Server nicht erreichbar'} onRetry={() => void q.refetch()} />
      ) : q.data.items.length === 0 ? (
        <EmptyState icon={<Inbox size={24} />} title="Nichts zu tun" description="Keine Rückfragen, Freigaben oder Tickets zum Testen." />
      ) : (
        SECTIONS.map((s) => {
          const items = q.data.items.filter((i) => i.section === s.id);
          if (!items.length) return null;
          return (
            <section key={s.id} aria-label={s.label} className="flex flex-col gap-3">
              <h2 className="small flex items-center gap-2 font-semibold text-ink-muted">
                {s.label}
                <span className={`caption rounded-pill px-2 ${s.tone === 'wait' ? 'bg-wait-soft text-wait' : s.tone === 'done' ? 'bg-done-soft text-done' : 'bg-accent-soft text-accent-text'}`}>
                  {items.length}
                </span>
              </h2>
              <ul className="flex flex-col gap-3">
                {items.map((i) => (
                  <Card key={`${i.section}-${i.ticketKey}`} item={i} action={s.action} wait={s.id === 'questions'} />
                ))}
              </ul>
            </section>
          );
        })
      )}
    </div>
  );
}
