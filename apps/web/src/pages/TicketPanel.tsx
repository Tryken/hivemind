import { useEffect, useRef, useState, type FormEvent } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { RichMarkdown } from '../components/RichMarkdown';
import { ArrowLeft, FileText, Paperclip, Pencil, Trash2, X } from 'lucide-react';
import {
  attachmentUrl,
  linkDesignRefs,
  openBlockers,
  STORY_POINTS,
  type Attachment,
  type Board,
  type TicketType,
} from '@ab/shared';
import { Dependencies } from '../components/Dependencies';
import {
  useAddComment,
  useDeleteTicket,
  useLoadOlderComments,
  useMoveTicket,
  useTicket,
  useUnsplitTicket,
  useUpdateTicket,
  useUpload,
} from '../api/board';
import { hasOlderComments, nextColumn } from '../board/logic';
import { MoveMenuButton } from '../components/MoveMenu';
import { AgentRuns } from '../components/AgentRuns';
import { TokenMeter } from '../components/TokenMeter';

import { TagEditor } from '../components/TagEditor';
import { QuestionForm } from '../components/QuestionForm';
import { PermissionCard, isPermissionComment } from '../components/PermissionCard';
import { useAnswer } from '../api/runs';
import type { StoredQuestion } from '@ab/shared';
import { AgentAvatar, Button, ErrorState, IconButton, Input, Skeleton, Textarea } from '../ui/components';

const ROLE_LABEL: Record<string, string> = {
  consultant: 'Berater',
  developer: 'Entwickler',
  reviewer: 'Reviewer',
  designer: 'Designer',
};

const PRIORITIES = [
  [1, 'Dringend'],
  [2, 'Hoch'],
  [3, 'Mittel'],
  [4, 'Niedrig'],
] as const;

const size = (b: number) =>
  b < 1024
    ? `${b} B`
    : b < 1024 * 1024
      ? `${Math.round(b / 1024)} KB`
      : `${(b / 1024 / 1024).toFixed(1).replace('.', ',')} MB`;
const isImage = (a: Attachment) => /^image\/(png|jpeg|gif|webp)$/.test(a.mimeType);

/** HIVE-34: the designer attaches images named "vorher" and "nachher"; the newest of each is shown side by side. */
export function pickBeforeAfter(list: Attachment[]): { before: Attachment; after: Attachment } | null {
  const last = (word: string) => [...list].reverse().find((a) => isImage(a) && a.fileName.toLowerCase().includes(word));
  const before = last('vorher');
  const after = last('nachher');
  return before && after ? { before, after } : null;
}

function BeforeAfter({ list }: { list: Attachment[] }) {
  const pair = pickBeforeAfter(list);
  if (!pair) return null;
  return (
    <section className="flex flex-col gap-2" aria-label="Vorher und nachher">
      <h2 className="heading m-0">Vorher / Nachher</h2>
      <div className="grid grid-cols-2 gap-2">
        {([['Vorher', pair.before], ['Nachher', pair.after]] as const).map(([label, a]) => (
          <figure key={a.id} className="m-0 flex flex-col gap-1">
            <figcaption className="small text-ink-muted">{label}</figcaption>
            <a href={attachmentUrl(a)} target="_blank" rel="noreferrer">
              <img src={attachmentUrl(a)} alt={`${label}: ${a.fileName}`} loading="lazy" className="w-full rounded-md border border-line" />
            </a>
          </figure>
        ))}
      </div>
    </section>
  );
}

function Attachments({ ticketKey, list }: { ticketKey: string; list: Attachment[] }) {
  const upload = useUpload(ticketKey);
  const input = useRef<HTMLInputElement>(null);
  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <h2 className="heading m-0">Anhänge</h2>
        <Button
          size="sm"
          variant="ghost"
          icon={<Paperclip size={14} />}
          loading={upload.isPending}
          onClick={() => input.current?.click()}
        >
          Datei anhängen
        </Button>
        <input
          ref={input}
          type="file"
          hidden
          aria-label="Datei auswählen"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) upload.mutate(f);
            e.target.value = '';
          }}
        />
      </div>
      {list.length === 0 ? (
        <p className="small m-0 text-ink-muted">Keine Anhänge. Screenshots der Agenten landen hier.</p>
      ) : (
        <div className="grid grid-cols-2 gap-2">
          {list.map((a) => (
            <a
              key={a.id}
              href={attachmentUrl(a)}
              target="_blank"
              rel="noreferrer"
              className="flex items-center gap-[10px] rounded-md border border-line bg-surface p-[6px] pr-[10px] text-ink no-underline transition duration-fast hover:-translate-y-px hover:border-control-border"
            >
              <span className="grid h-10 w-10 flex-none place-items-center overflow-hidden rounded-sm bg-surface-sunken text-ink-muted">
                {isImage(a) ? (
                  <img
                    src={attachmentUrl(a)}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <FileText size={18} />
                )}
              </span>
              <span className="flex min-w-0 flex-col">
                <span className="truncate text-[13px] font-medium">{a.fileName}</span>
                <span className="text-[12px] text-ink-muted">{size(a.sizeBytes)}</span>
              </span>
            </a>
          ))}
        </div>
      )}
    </section>
  );
}

const time = (iso: string) => new Date(iso).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' });

/** HIVE-33: with `ticketKey`, "Design: P-02" becomes a link to the project's design page. */
export function MarkdownView({ source, ticketKey }: { source: string; ticketKey?: string }) {
  const project = ticketKey?.split('-')[0];
  return (
    <RichMarkdown
      source={source}
      projectKey={project}
      transform={project ? (s) => linkDesignRefs(s, project) : undefined}
    />
  );
}

/** P-02: ticket detail beside the board. Opens instantly from cache when prefetched on hover. */
export function TicketPanel({
  ticketKey,
  board,
  onClose,
  onOpen,
}: {
  ticketKey: string;
  board: Board;
  onClose: () => void;
  onOpen?: (key: string) => void;
}) {
  const reduced = useReducedMotion();
  const detail = useTicket(ticketKey);
  const unsplit = useUnsplitTicket(ticketKey);
  const update = useUpdateTicket(ticketKey);
  const addComment = useAddComment(ticketKey);
  const answer = useAnswer(ticketKey);
  const older = useLoadOlderComments(ticketKey);
  const remove = useDeleteTicket(board.project.key);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [comment, setComment] = useState('');
  const [tab, setTab] = useState<'history' | 'run' | 'files'>('history');

  const move = useMoveTicket(board.project.key);
  const t = detail.data?.ticket;
  // the board cache moves optimistically, so it is the fresher source for the current column
  const currentColumnId = board.tickets.find((x) => x.id === t?.id)?.columnId ?? t?.columnId;
  const column = board.columns.find((c) => c.id === currentColumnId);
  const next = currentColumnId ? nextColumn(board.columns, currentColumnId) : undefined;
  const moveTo = (columnId: string) => {
    const current = board.tickets.find((x) => x.id === t?.id) ?? t;
    if (current) move.mutate({ ticket: current, columnId, position: 0 });
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !editing) onClose();
      else if (e.key === 'ArrowRight' && e.altKey && next && !editing) {
        e.preventDefault();
        moveTo(next.id);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing, onClose, next?.id, t?.id]);

  const saveTitle = (value: string) => {
    if (t && value.trim() && value !== t.title) update.mutate({ title: value.trim() });
  };
  const submitComment = (e: FormEvent) => {
    e.preventDefault();
    if (comment.trim()) addComment.mutate(comment, { onSuccess: () => setComment('') });
  };

  return (
    <motion.aside
      role="dialog"
      aria-label={t ? `${t.key} ${t.title}` : 'Ticket'}
      initial={{ x: reduced ? 0 : 40, opacity: 0 }}
      animate={{ x: 0, opacity: 1 }}
      exit={{ x: reduced ? 0 : 40, opacity: 0 }}
      transition={reduced ? { duration: 0 } : { type: 'spring', stiffness: 380, damping: 34 }}
      className="fixed inset-0 z-20 flex w-full flex-col bg-surface-raised md:absolute md:inset-y-0 md:left-auto md:right-0 md:max-w-[520px] md:border-l md:border-line md:shadow-panel"
    >
      <header className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-[10px]">
        <IconButton
          label="Zurück zum Board"
          icon={<ArrowLeft size={18} />}
          onClick={onClose}
          className="max-md:!h-11 max-md:!w-11 md:hidden"
        />
        <span className="mono text-ink-muted">{ticketKey}</span>
        {t && next && (
          <Button
            size="sm"
            variant="primary"
            title="Alt+→"
            className="max-md:!h-11 max-md:!px-4"
            onClick={() => moveTo(next.id)}
          >
            Weiter nach {next.name}
          </Button>
        )}
        {t && <MoveMenuButton columns={board.columns} columnId={currentColumnId ?? t.columnId} onMove={moveTo} />}
        <span className="flex-1" />
        {t && (
          <IconButton
            label="Ticket löschen"
            icon={<Trash2 size={16} />}
            onClick={() => {
              if (
                !window.confirm(
                  `${t.key} löschen? Kommentare, Anhänge und Agentenläufe gehen verloren. Laufende Agenten werden gestoppt.`,
                )
              )
                return;
              remove.mutate(t, { onSuccess: onClose });
            }}
          />
        )}
        <IconButton label="Schließen" icon={<X size={16} />} onClick={onClose} />
      </header>
      {detail.isPending ? (
        <div className="flex flex-col gap-3 p-6">
          <Skeleton className="h-5 w-3/4" />
          <Skeleton className="w-1/3" />
          <Skeleton className="mt-4 w-full" />
          <Skeleton className="w-5/6" />
        </div>
      ) : detail.isError || !t ? (
        <ErrorState
          message={(detail.error as Error | null)?.message ?? 'Ticket nicht gefunden'}
          onRetry={() => void detail.refetch()}
        />
      ) : (
        <div className="flex flex-col gap-5 overflow-y-auto px-6 pb-6 pt-4">
          <Input
            key={t.title}
            defaultValue={t.title}
            aria-label="Titel"
            onBlur={(e) => saveTitle(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
            className="title border-transparent bg-transparent px-0 hover:border-line focus:px-3"
          />
          <div className="grid grid-cols-2 gap-3" aria-label="Status">
            {(
              [
                ['Status', column?.name ?? '–'],
                [
                  'Agent',
                  detail.data.usage?.agentRole
                    ? `${ROLE_LABEL[detail.data.usage.agentRole] ?? detail.data.usage.agentRole}${detail.data.usage.agentStatus ? ` (${detail.data.usage.agentStatus})` : ''}`
                    : 'Noch kein Lauf',
                ],
                ['Branch', detail.data.usage?.branch ?? 'Noch kein Branch'],
                ['Rechner', '–'],
              ] as const
            ).map(([label, value]) => (
              <div key={label} className="flex flex-col gap-1">
                <span className="caption text-ink-muted">{label}</span>
                <span className={label === 'Branch' && detail.data.usage?.branch ? 'mono break-all' : 'small'}>{value}</span>
              </div>
            ))}
          </div>
          {detail.data.usage ? (
            <TokenMeter used={detail.data.usage.tokensUsed} limit={detail.data.usage.tokenBudget} label="Tokens des Tickets" />
          ) : detail.isFetching ? (
            <Skeleton className="h-8 w-full" />
          ) : (
            <p role="alert" className="small m-0 text-error">
              Verbrauch nicht verfügbar
            </p>
          )}
          <dl className="m-0 grid grid-cols-[120px_1fr] items-center gap-y-2 small">
            <dt className="text-ink-muted">Spalte</dt>
            <dd className="m-0">{column?.name}</dd>
            <dt className="text-ink-muted">Typ</dt>
            <dd className="m-0">
              <select
                aria-label="Typ"
                value={t.type ?? 'story'}
                onChange={(e) => update.mutate({ type: e.target.value as TicketType })}
                className="rounded-md border border-line bg-surface px-2 py-1 text-ink"
              >
                <option value="story">Story</option>
                <option value="bug">Bug</option>
              </select>
            </dd>
            <dt className="text-ink-muted">Storypoints</dt>
            <dd className="m-0">
              <select
                aria-label="Storypoints"
                value={t.storyPoints ?? ''}
                onChange={(e) =>
                  update.mutate({
                    storyPoints: e.target.value ? (Number(e.target.value) as (typeof STORY_POINTS)[number]) : null,
                  })
                }
                className="rounded-md border border-line bg-surface px-2 py-1 text-ink"
              >
                <option value="">–</option>
                {STORY_POINTS.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </dd>
            <dt className="text-ink-muted">Priorität</dt>
            <dd className="m-0">
              <select
                aria-label="Priorität"
                value={t.priority}
                onChange={(e) => update.mutate({ priority: Number(e.target.value) })}
                className="rounded-md border border-line bg-surface px-2 py-1 text-ink"
              >
                {PRIORITIES.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
            </dd>
            <dt className="self-start pt-1 text-ink-muted">Tags</dt>
            <dd className="m-0">
              <TagEditor
                ticket={t}
                projectKey={board.project.key}
                onChange={(tags) => update.mutate({ tags })}
              />
            </dd>
          </dl>

          {detail.data.comments
            .filter((c) => c.question && !c.answers)
            .map((c) =>
              isPermissionComment(c) ? (
                <PermissionCard
                  key={c.id}
                  comment={c}
                  busy={answer.isPending}
                  onSubmit={(answers) => answer.mutate({ commentId: c.id, answers })}
                />
              ) : (
                <QuestionForm
                  key={c.id}
                  comment={c as typeof c & { question: StoredQuestion }}
                  busy={answer.isPending}
                  onSubmit={(answers) => answer.mutate({ commentId: c.id, answers })}
                />
              ),
            )}

<Dependencies ticketKey={t.key} />
          {detail.data.parentKey && (
            <p className="small m-0 text-ink-muted">
              Unter-Ticket von{' '}
              <button
                type="button"
                className="mono cursor-pointer border-0 bg-transparent p-0 text-ink underline"
                onClick={() => onOpen?.(detail.data.parentKey!)}
              >
                {detail.data.parentKey}
              </button>
            </p>
          )}

          {(detail.data.children?.length ?? 0) > 0 && (
            <section className="flex flex-col gap-2" aria-label="Unter-Tickets">
              <div className="flex items-center justify-between">
                <h2 className="heading m-0">Unter-Tickets</h2>
                <Button
                  size="sm"
                  variant="ghost"
                  loading={unsplit.isPending}
                  onClick={() => {
                    if (
                      window.confirm(
                        `Aufteilung von ${t.key} lösen? Die Unter-Tickets bleiben als normale Tickets bestehen.`,
                      )
                    )
                      unsplit.mutate();
                  }}
                >
                  Aufteilung lösen
                </Button>
              </div>
              <ul className="m-0 flex list-none flex-col gap-1 p-0">
                {detail.data.children!.map((c) => (
                  <li key={c.key}>
                    <button
                      type="button"
                      onClick={() => onOpen?.(c.key)}
                      className="flex w-full cursor-pointer items-center gap-2 rounded-md border border-line bg-surface px-2 py-1 text-left text-[13px] text-ink hover:border-control-border"
                    >
                      <span className="mono text-ink-muted">{c.key}</span>
                      <span className="min-w-0 flex-1 truncate">{c.title}</span>
                      <span className="text-ink-muted">{c.columnName}</span>
                      <span className="text-ink-muted">{c.storyPoints ?? '–'}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <h2 className="heading m-0">Beschreibung</h2>
              {!editing && (
                <Button
                  size="sm"
                  variant="ghost"
                  icon={<Pencil size={14} />}
                  onClick={() => {
                    setDraft(t.description);
                    setEditing(true);
                  }}
                >
                  Bearbeiten
                </Button>
              )}
            </div>
            {editing ? (
              <div className="flex flex-col gap-2">
                <Textarea
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  rows={10}
                  aria-label="Beschreibung in Markdown"
                  className="mono"
                />
                <div className="flex gap-2">
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => {
                      update.mutate({ description: draft });
                      setEditing(false);
                    }}
                  >
                    Speichern
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>
                    Abbrechen
                  </Button>
                </div>
              </div>
            ) : t.description ? (
              <MarkdownView source={t.description} ticketKey={t.key} />
            ) : (
              <p className="small m-0 text-ink-muted">Noch keine Beschreibung. Markdown wird unterstützt.</p>
            )}
          </section>

          <div role="tablist" aria-label="Ticket-Bereiche" className="flex gap-1 border-b border-line">
            {(
              [
                ['history', 'Verlauf', detail.data.comments.length],
                ['run', 'Lauf', undefined],
                ['files', 'Anhänge', detail.data.attachments.length],
              ] as const
            ).map(([value, label, count]) => (
              <button
                key={value}
                type="button"
                role="tab"
                aria-selected={tab === value}
                onClick={() => setTab(value)}
                className={`small -mb-px cursor-pointer border-0 border-b-2 bg-transparent px-3 py-2 transition duration-fast ${
                  tab === value ? 'border-accent text-ink' : 'border-transparent text-ink-muted hover:text-ink'
                }`}
              >
                {label}
                {count ? <span className="ml-1 text-ink-muted">{count}</span> : null}
              </button>
            ))}
          </div>

          {tab === 'run' && (
            <>
              <AgentRuns
                ticketId={t.id}
                ticketKey={t.key}
                storyPoints={t.storyPoints}
                blocked={openBlockers(t.blockedBy).length > 0}
              />
              <section className="flex flex-col gap-1" aria-label="Tokens">
                <span className="caption text-ink-muted">Tokens für dieses Ticket</span>
                <span className="small text-ink-muted">Noch keine Daten.</span>
              </section>
            </>
          )}

          {tab === 'files' && (
            <>
              <BeforeAfter list={detail.data.attachments} />
              <Attachments ticketKey={t.key} list={detail.data.attachments} />
            </>
          )}

          {tab === 'history' && (
          <section className="flex flex-col gap-3">
            <h2 className="heading m-0">Verlauf</h2>
            {detail.data.comments.length === 0 && <p className="small m-0 text-ink-muted">Noch keine Kommentare.</p>}
            {hasOlderComments(detail.data) && (
              <Button
                size="sm"
                variant="ghost"
                className="self-start"
                loading={older.isPending}
                onClick={() => older.mutate(detail.data.comments[0]!.id)}
              >
                Ältere Kommentare laden ({detail.data.ticket.commentCount - detail.data.comments.length})
              </Button>
            )}
            {older.isPending && (
              <div className="flex flex-col gap-2">
                <Skeleton className="h-4 w-2/3" />
                <Skeleton className="h-4 w-1/2" />
              </div>
            )}
            {detail.data.comments.map((c) => (
              <motion.div
                key={c.id}
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                className="flex gap-[10px]"
              >
                <AgentAvatar
                  role={c.authorRole}
                  small
                  initials={c.authorRole === 'human' ? c.authorName.slice(0, 2).toUpperCase() : undefined}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline gap-2">
                    <span className="text-[13px] font-semibold">{c.authorName}</span>
                    <span className="text-[12px] text-ink-muted">{time(c.createdAt)}</span>
                  </div>
                  {isPermissionComment(c) && c.answers ? (
                    <PermissionCard comment={c} onSubmit={() => undefined} />
                  ) : c.question && c.answers ? (
                    <QuestionForm comment={c as typeof c & { question: StoredQuestion }} onSubmit={() => undefined} />
                  ) : c.question ? (
                    <p className="small m-0 text-wait">Rückfrage oben im Ticket: {c.body}</p>
                  ) : (
                    <MarkdownView source={c.body} ticketKey={t.key} />
                  )}
                </div>
              </motion.div>
            ))}
            <form onSubmit={submitComment} className="flex flex-col gap-2">
              <Textarea
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                rows={3}
                placeholder="Kommentar schreiben, @Agent erwähnen …"
                aria-label="Kommentar"
              />
              <Button
                type="submit"
                variant="primary"
                size="sm"
                loading={addComment.isPending}
                className="self-end"
                disabled={!comment.trim()}
              >
                Kommentieren
              </Button>
            </form>
          </section>
          )}
        </div>
      )}
    </motion.aside>
  );
}
