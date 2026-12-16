import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Inbox } from 'lucide-react';
import type { Answers, InboxItem, InboxItemKind, StoredQuestion } from '@ab/shared';
import { inboxKey, useFinishTesting, useInbox } from '../api/inbox';
import { useResumeTicket, useTicket } from '../api/board';
import { useAnswer } from '../api/runs';
import { useProjectCi } from '../api/ci';
import { useStuckTickets } from '../api/waitReasons';
import { WaitReasonAction, WaitReasonLine } from '../components/WaitReason';
import { QuestionForm } from '../components/QuestionForm';
import { PermissionCard, isPermissionComment } from '../components/PermissionCard';
import { ApiError } from '../api/client';
import { EmptyState, ErrorState, Skeleton } from '../ui/components';
import { toast } from '../ui/toast';

const SECTIONS: { id: string; kinds: InboxItemKind[]; label: string; action: string; tone: string }[] = [
  { id: 'loop', kinds: ['loop'], label: 'Angehalten', action: 'Fortsetzen', tone: 'error' },
  { id: 'question', kinds: ['question'], label: 'Rückfragen', action: 'Beantworten', tone: 'wait' },
  { id: 'approval', kinds: ['approval', 'permission'], label: 'Freigaben', action: 'Freigeben', tone: 'accent' },
  { id: 'testing', kinds: ['testing'], label: 'Bereit zum Testen', action: 'Öffnen', tone: 'done' },
];

/** Inline answer: loads the ticket, finds the question comment and renders its form. */
function InlineAnswer({ ticketKey, commentId }: { ticketKey: string; commentId: string }) {
  const detail = useTicket(ticketKey);
  const answer = useAnswer(ticketKey);
  const qc = useQueryClient();
  if (detail.isPending) return <Skeleton className="h-16 w-full" />;
  const c = detail.data?.comments.find((x) => x.id === commentId);
  if (detail.isError || !c?.question) return <span className="small text-error">Frage konnte nicht geladen werden</span>;
  const onSubmit = (answers: Answers) =>
    answer.mutate(
      { commentId, answers },
      {
        onSuccess: () => void qc.invalidateQueries({ queryKey: inboxKey }),
        onError: () => toast.error('Antwort konnte nicht gesendet werden'),
      },
    );
  return isPermissionComment(c) ? (
    <PermissionCard comment={c} busy={answer.isPending} onSubmit={onSubmit} />
  ) : (
    <QuestionForm comment={c as typeof c & { question: StoredQuestion }} busy={answer.isPending} onSubmit={onSubmit} />
  );
}

function Card({ item, action, wait }: { item: InboxItem; action: string; wait: boolean }) {
  const finish = useFinishTesting();
  const resume = useResumeTicket(item.ticketKey);
  const [open, setOpen] = useState(false);
  const commentId = item.kind === 'question' || item.kind === 'permission' ? item.commentId : null;
  const doneColumnId = item.kind === 'testing' ? item.doneColumnId : null;
  // HIVE-132: a ticket waiting for a test with a red CI gets a hint (shared, cached project query)
  const ci = useProjectCi(item.kind === 'testing' ? item.projectKey : '');
  const ciRed = item.kind === 'testing' && ci.data?.tickets?.[item.ticketKey]?.state === 'failure';
  return (
    <li
      className={`flex min-h-[44px] flex-col gap-2 rounded-lg border bg-surface px-4 py-3 shadow-card ${wait ? 'border-wait' : 'border-line'}`}
    >
      <span className="mono caption text-ink-muted">{item.ticketKey}</span>
      <span className="font-semibold">{item.title}</span>
      {(item.kind === 'approval' || item.kind === 'testing') && <span className="small text-ink-muted">{item.columnName}</span>}
      {item.kind === 'loop' && (
        <>
          <span className="small text-ink-muted">{item.reason}</span>
          <button
            type="button"
            disabled={resume.isPending}
            onClick={() => resume.mutate()}
            className="inline-flex min-h-[44px] items-center justify-center rounded-md bg-accent px-4 font-semibold text-on-accent transition duration-fast motion-reduce:transition-none disabled:opacity-50"
          >
            Fortsetzen
          </button>
        </>
      )}
      {ciRed && (
        <span role="status" className="small font-semibold text-danger">
          CI rot: Der Build des Branches ist fehlgeschlagen
        </span>
      )}
      {doneColumnId && (
        <button
          type="button"
          disabled={finish.isPending}
          onClick={() => finish.mutate({ ticketKey: item.ticketKey, doneColumnId })}
          className="inline-flex min-h-[44px] items-center justify-center rounded-md bg-accent px-4 font-semibold text-on-accent transition duration-fast motion-reduce:transition-none disabled:opacity-50"
        >
          Fertig
        </button>
      )}
      {commentId && (
        <>
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen((o) => !o)}
            className="inline-flex min-h-[44px] items-center justify-center rounded-md bg-accent px-4 font-semibold text-on-accent transition duration-fast motion-reduce:transition-none"
          >
            {open ? 'Schließen' : action}
          </button>
          {open && <InlineAnswer ticketKey={item.ticketKey} commentId={commentId} />}
        </>
      )}
      <Link
        to={`/p/${item.projectKey}/t/${item.ticketKey}`}
        className="inline-flex min-h-[44px] items-center justify-center rounded-md border border-line px-4 font-semibold text-ink no-underline transition duration-fast hover:bg-surface-hover motion-reduce:transition-none"
      >
        {commentId ? 'Ticket öffnen' : action}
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

/** HIVE-124: stuck tickets; a failed or empty list shows nothing, the inbox stays usable. */
export function StuckSection() {
  const q = useStuckTickets();
  if (q.isPending)
    return (
      <div role="status" aria-label="Hängende Tickets laden">
        <Skeleton className="h-16 w-full motion-reduce:animate-none" />
      </div>
    );
  if (q.isError) return <ErrorState message="Hängende Tickets nicht verfügbar" onRetry={() => void q.refetch()} />;
  if (!q.data.length) return null;
  return (
    <section aria-label="Hängende Tickets" className="flex flex-col gap-3">
      <h2 className="small flex items-center gap-2 font-semibold text-ink-muted">
        Hängt
        <span className="caption rounded-pill bg-error-soft px-2 text-error">{q.data.length}</span>
      </h2>
      <ul className="flex flex-col gap-3">
        {q.data.map((i) => (
          <li key={i.ticketKey} className="flex min-h-[44px] flex-col gap-2 rounded-lg border border-error bg-surface px-4 py-3 shadow-card">
            <span className="mono caption text-ink-muted">{i.ticketKey}</span>
            <span className="break-words font-semibold">{i.title}</span>
            <WaitReasonLine reason={i.reason} />
            <WaitReasonAction ticketKey={i.ticketKey} reason={i.reason} />
            <Link
              to={`/p/${i.projectKey}/t/${i.ticketKey}`}
              className="inline-flex min-h-[44px] items-center justify-center rounded-md border border-line px-4 font-semibold text-ink no-underline transition duration-fast hover:bg-surface-hover motion-reduce:transition-none"
            >
              Ticket öffnen
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function InboxPage() {
  const q = useInbox();
  return (
    <div className="mx-auto flex w-full max-w-[720px] flex-col gap-4 p-4">
      <h1 className="heading">Posteingang</h1>
      <StuckSection />
      {q.isPending ? (
        <Loading />
      ) : q.isError ? (
        <ErrorState message={q.error instanceof ApiError ? q.error.message : 'Server nicht erreichbar'} onRetry={() => void q.refetch()} />
      ) : q.data.length === 0 ? (
        <EmptyState icon={<Inbox size={24} />} title="Nichts zu tun" description="Keine Rückfragen, Freigaben oder Tickets zum Testen." />
      ) : (
        SECTIONS.map((s) => {
          const items = q.data.filter((i) => s.kinds.includes(i.kind));
          if (!items.length) return null;
          return (
            <section key={s.id} aria-label={s.label} className="flex flex-col gap-3">
              <h2 className="small flex items-center gap-2 font-semibold text-ink-muted">
                {s.label}
                <span className={`caption rounded-pill px-2 ${s.tone === 'error' ? 'bg-error-soft text-error' : s.tone === 'wait' ? 'bg-wait-soft text-wait' : s.tone === 'done' ? 'bg-done-soft text-done' : 'bg-accent-soft text-accent-text'}`}>
                  {items.length}
                </span>
              </h2>
              <ul className="flex flex-col gap-3">
                {items.map((i) => (
                  <Card key={`${i.kind}-${i.ticketKey}`} item={i} action={s.action} wait={s.id === 'question'} />
                ))}
              </ul>
            </section>
          );
        })
      )}
    </div>
  );
}
