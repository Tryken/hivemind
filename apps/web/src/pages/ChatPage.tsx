import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { motion } from 'framer-motion';
import { ArrowLeft, ImageOff, MessageSquare, Send, SquareKanban } from 'lucide-react';
import { attachmentUrl, type AttachmentRef, type ChatMessage } from '@ab/shared';
import { useBoard } from '../api/board';
import { splitAttachmentRefs, splitRefs, useChat, useSendChat } from '../api/chat';
import { AgentAvatar, Button, EmptyState, ErrorState, Skeleton, Textarea } from '../ui/components';
import { MarkdownView } from './TicketPanel';

const EXAMPLES = [
  'Mach aus dieser Liste Tickets:\n- [ ] Import per Markdown\n- [x] Tickets löschen',
  'Was liegt gerade in „Bereit“?',
  'Starte den Entwickler auf dem wichtigsten offenen Ticket.',
];

/** Image from `attachment:<ticket>/<id>`: skeleton while loading, compact error when missing or deleted. */
export function ChatImage({ r }: { r: AttachmentRef }) {
  const [state, setState] = useState<'loading' | 'ok' | 'error'>('loading');
  if (state === 'error')
    return (
      <div
        role="img"
        aria-label="Bild nicht gefunden"
        className="small inline-flex items-center gap-1 rounded-sm border border-line px-[6px] py-1 text-ink-muted"
      >
        <ImageOff size={12} /> Bild nicht gefunden
      </div>
    );
  return (
    <span className="relative block">
      {state === 'loading' && (
        <span aria-label="Bild lädt" className="block">
          <Skeleton className="h-[120px] w-[200px]" />
        </span>
      )}
      <img
        src={attachmentUrl({ id: r.id })}
        alt={`Bild ${r.ticketKey}`}
        onLoad={() => setState('ok')}
        onError={() => setState('error')}
        className={state === 'ok' ? 'max-h-[320px] max-w-full rounded-sm' : 'hidden'}
      />
    </span>
  );
}

function Body({ text }: { text: string }) {
  return (
    <>
      {splitAttachmentRefs(text).map((p, i) =>
        typeof p === 'string' ? <MarkdownView key={i} source={p} /> : <ChatImage key={i} r={p} />,
      )}
    </>
  );
}

function Message({ m, projectKey }: { m: ChatMessage; projectKey: string }) {
  const refs = [...new Set(splitRefs(m.body).flatMap((p) => (typeof p === 'string' ? [] : [p.key])))];
  const mine = m.role === 'user';
  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      className={`flex items-end gap-[10px] ${mine ? 'justify-end' : ''}`}
    >
      {!mine && <AgentAvatar role="orchestrator" small />}
      <div
        className={`flex max-w-[78%] flex-col gap-2 rounded-lg border px-[14px] py-[10px] ${mine ? 'border-surface-hover bg-surface-hover' : 'border-line bg-surface'}`}
      >
        {mine ? <div className="whitespace-pre-wrap">{m.body}</div> : <Body text={m.body} />}
        {refs.length > 0 && (
          <div className="flex flex-wrap gap-[6px]">
            {refs.map((key) => (
              <Link
                key={key}
                to={`/p/${projectKey}/t/${key}`}
                className="mono inline-flex items-center gap-1 rounded-sm border border-line px-[6px] text-ink-muted no-underline hover:text-ink"
              >
                <SquareKanban size={12} />
                {key}
              </Link>
            ))}
          </div>
        )}
      </div>
    </motion.div>
  );
}

/** P-04 (F-15): talk to the orchestrator; it creates, starts and stops tickets for you. */
export function ChatPage() {
  const { projectKey = '' } = useParams();
  const board = useBoard(projectKey);
  const projectId = board.data?.project.id ?? '';
  const chat = useChat(projectId, projectKey);
  const send = useSendChat(projectId, projectKey);
  const [draft, setDraft] = useState('');
  const end = useRef<HTMLDivElement>(null);
  const count = chat.data?.messages.length ?? 0;

  useEffect(() => {
    end.current?.scrollIntoView?.({ block: 'end' });
  }, [count, chat.data?.busy]);

  const submit = () => {
    const body = draft.trim();
    if (!body || send.isPending) return;
    send.mutate(body, { onSuccess: () => setDraft('') });
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      submit();
    }
  };

  return (
    <div className="mx-auto flex min-h-0 w-full max-w-[860px] flex-1 flex-col">
      <div className="flex flex-none flex-wrap items-center gap-3 border-b border-line bg-surface px-6 pb-4 pt-4">
        <Link
          to={`/p/${projectKey}`}
          className="inline-flex items-center gap-1 text-[13px] text-ink-muted no-underline hover:text-ink"
        >
          <ArrowLeft size={14} /> Board
        </Link>
        <AgentAvatar role="orchestrator" small />
        <h1 className="heading m-0">Orchestrator</h1>
        <span className="mono text-ink-muted">{board.data?.project.name}</span>
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-6 py-6" aria-live="polite">
        {board.isError || chat.isError ? (
          <ErrorState
            message={((board.error ?? chat.error) as Error).message}
            onRetry={() => void (board.isError ? board.refetch() : chat.refetch())}
          />
        ) : chat.isPending ? (
          <div className="flex flex-col gap-3" aria-label="Chat lädt">
            <Skeleton className="h-10 w-2/3" />
            <Skeleton className="ml-auto h-10 w-1/2" />
          </div>
        ) : count === 0 ? (
          <EmptyState
            icon={<MessageSquare size={20} />}
            title="Sag dem Orchestrator, was du vorhast"
            description="Er legt Tickets an, ordnet sie den Spalten zu und startet Agenten. Zum Beispiel:"
            action={
              <div className="flex flex-col gap-2">
                {EXAMPLES.map((ex) => (
                  <Button key={ex} variant="ghost" size="sm" onClick={() => setDraft(ex)} className="text-left">
                    {ex.split('\n')[0]}
                  </Button>
                ))}
              </div>
            }
          />
        ) : (
          chat.data.messages.map((m) => <Message key={m.id} m={m} projectKey={projectKey} />)
        )}
        {chat.data?.busy && (
          <div className="flex items-center gap-[10px] text-ink-muted" aria-label="Orchestrator schreibt">
            <AgentAvatar role="orchestrator" small />
            <span className="inline-flex gap-1">
              <span className="h-[6px] w-[6px] animate-pulse rounded-pill bg-current" />
              <span className="h-[6px] w-[6px] animate-pulse rounded-pill bg-current [animation-delay:150ms]" />
              <span className="h-[6px] w-[6px] animate-pulse rounded-pill bg-current [animation-delay:300ms]" />
            </span>
          </div>
        )}
        <div ref={end} />
      </div>

      <form
        className="flex flex-col gap-2 border-t border-line px-6 py-4"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Textarea
          rows={3}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onKey}
          placeholder="Nachricht an den Orchestrator …"
          aria-label="Nachricht an den Orchestrator"
        />
        <div className="flex items-center justify-between">
          <span className="small text-ink-muted">Enter senden · Shift+Enter neue Zeile</span>
          <Button
            type="submit"
            variant="primary"
            icon={<Send size={14} />}
            loading={send.isPending}
            disabled={!draft.trim()}
          >
            Senden
          </Button>
        </div>
      </form>
    </div>
  );
}
