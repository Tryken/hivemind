import { Fragment, useEffect, useRef, useState, type FormEvent } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { Link } from 'react-router-dom';
import { RichMarkdown } from '../components/RichMarkdown';
import { splitAttachmentRefs } from '../api/chat';
import { ArrowLeft, FileText, ImageOff, MoreHorizontal, Paperclip, Pencil, Trash2, X } from 'lucide-react';
import { useIsMobile } from '../board/MobileBoard';
import {
  ATTACHMENTS_ANCHOR,
  attachmentThumbUrl,
  attachmentUrl,
  linkDesignRefs,
  openBlockers,
  STORY_POINTS,
  type Attachment,
  type Board,
  type TicketType,
} from '@ab/shared';
import { Dependencies } from '../components/Dependencies';
import { Lightbox } from '../components/ImageViewer';
import { Acceptance } from '../components/Acceptance';
import { CommentMenu } from '../components/CommentMenu';
import { COMMENT_REMOVED_LABEL } from '@ab/shared';
import { INBOX_REVIEW_COLUMN_NAME, isDoneColumn } from '@ab/shared';
import {
  useAddComment,
  useDeleteComment,
  useDeleteTicket,
  useLoadOlderComments,
  useMoveTicket,
  useTicket,
  useUnsplitTicket,
  useUpdateTicket,
  useUpload,
} from '../api/board';
import { useEpicActions, useEpics } from '../api/epics';
import { hasOlderComments, nextColumn } from '../board/logic';
import { MoveItems, MoveMenuButton, Popup } from '../components/MoveMenu';

const MENU_ITEM =
  'flex min-h-[44px] w-full cursor-pointer items-center gap-2 rounded-sm px-2 text-left text-[14px] text-ink hover:bg-surface-hover focus:bg-surface-hover focus:outline-none';
import { useArchiveFlow } from '../components/ArchiveFlow';
import { Archive } from 'lucide-react';
import { AgentRuns } from '../components/AgentRuns';
import { TokenMeter } from '../components/TokenMeter';
import { UsagePreview } from '../components/UsagePreview';

import { TagEditor } from '../components/TagEditor';
import { QuestionForm } from '../components/QuestionForm';
import { PermissionCard, isPermissionComment } from '../components/PermissionCard';
import { useAnswer } from '../api/runs';
import type { StoredQuestion } from '@ab/shared';
import { WaitReasonSection } from '../components/WaitReason';
import { LoopBrakeSection } from '../components/LoopBrake';
import { BuildsSection } from '../components/Ci';
import { CodeSection } from '../components/Code';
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

export { Lightbox };

/** HIVE-112: "Passt" / "Änderungen"; the answer goes into the history as a comment. */
function Feedback({ ticketKey }: { ticketKey: string }) {
  const addComment = useAddComment(ticketKey);
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  return (
    <div className="flex flex-col gap-2" role="group" aria-label="Rückmeldung zu den Bildern">
      <div className="flex gap-2">
        <Button size="sm" variant="primary" loading={addComment.isPending} onClick={() => addComment.mutate('Passt.')}>
          Passt
        </Button>
        <Button size="sm" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          Änderungen
        </Button>
      </div>
      {open && (
        <form
          className="flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (text.trim())
              addComment.mutate(`Änderungen: ${text.trim()}`, {
                onSuccess: () => {
                  setText('');
                  setOpen(false);
                },
              });
          }}
        >
          <Textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={3}
            aria-label="Gewünschte Änderungen"
            placeholder="Was soll anders sein?"
          />
          <Button type="submit" size="sm" variant="primary" className="self-end" disabled={!text.trim()}>
            Änderungen senden
          </Button>
        </form>
      )}
    </div>
  );
}

export function BeforeAfter({ list, ticketKey, showFeedback }: { list: Attachment[]; ticketKey: string; showFeedback: boolean }) {
  const [open, setOpen] = useState<number | null>(null);
  const pair = pickBeforeAfter(list);
  if (!pair) return null;
  const items = [
    ['Vorher', pair.before],
    ['Nachher', pair.after],
  ] as const;
  return (
    <section className="flex flex-col gap-2" aria-label="Vorher und nachher">
      <h2 className="heading m-0">Vorher / Nachher</h2>
      <div className="grid grid-cols-2 gap-2">
        {items.map(([label, a], i) => (
          <figure key={a.id} className="m-0 flex flex-col gap-1">
            <figcaption className="small text-ink-muted">{label}</figcaption>
            <button
              type="button"
              aria-label={`${label} vergrößern`}
              onClick={() => setOpen(i)}
              className="cursor-zoom-in border-0 bg-transparent p-0"
            >
              <img src={attachmentUrl(a)} alt={`${label}: ${a.fileName}`} loading="lazy" className="w-full rounded-md border border-line" />
            </button>
          </figure>
        ))}
      </div>
      {showFeedback && <Feedback ticketKey={ticketKey} />}
      {open !== null && (
        <Lightbox images={items.map(([, a]) => a)} index={open} onIndex={setOpen} onClose={() => setOpen(null)} />
      )}
    </section>
  );
}

export function Gallery({ list, ticketKey, showFeedback }: { list: Attachment[]; ticketKey: string; showFeedback: boolean }) {
  const images = list.filter(isImage);
  const [sel, setSel] = useState(0);
  const [open, setOpen] = useState(false);
  const current = images[Math.min(sel, images.length - 1)];
  const [loaded, setLoaded] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  if (!current)
    return (
      <section className="flex flex-col gap-2" aria-label="Bildergalerie">
        <p className="small m-0 text-ink-muted">Noch keine Bilder.</p>
      </section>
    );
  return (
    <section className="flex flex-col gap-2" aria-label="Bildergalerie">
      {failed === current.id ? (
        <p role="alert" className="small m-0 text-error">
          Bild konnte nicht geladen werden: {current.fileName}
        </p>
      ) : (
        <>
          {loaded !== current.id && <Skeleton className="h-72 w-full" />}
          <button
            type="button"
            aria-label={`${current.fileName} vergrößern`}
            onClick={() => setOpen(true)}
            className={`cursor-zoom-in border-0 bg-transparent p-0 ${loaded === current.id ? '' : 'sr-only'}`}
          >
            <img
              src={attachmentUrl(current)}
              alt={current.fileName}
              onLoad={() => setLoaded(current.id)}
              onError={() => setFailed(current.id)}
              className="max-h-72 w-full rounded-md border border-line object-contain"
            />
          </button>
        </>
      )}
      <div className="flex flex-wrap gap-2">
        {images.map((a, i) => (
          <button
            key={a.id}
            type="button"
            aria-label={`Bild ${i + 1}: ${a.fileName}`}
            aria-pressed={a === current}
            onClick={() => setSel(i)}
            className={`h-12 w-12 cursor-pointer overflow-hidden rounded-sm border bg-surface-sunken p-0 ${a === current ? 'border-accent' : 'border-line'}`}
          >
            <img src={attachmentUrl(a)} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" />
          </button>
        ))}
      </div>
      {showFeedback && <Feedback ticketKey={ticketKey} />}
      {open && <Lightbox images={images} index={Math.min(sel, images.length - 1)} onIndex={setSel} onClose={() => setOpen(false)} />}
    </section>
  );
}

/** HIVE-262: bare `attachment:KEY/id` refs become previews (click opens the viewer); unknown ones a fallback, never raw text. */
export function CommentBody({ body, list, ticketKey }: { body: string; list: Attachment[]; ticketKey: string }) {
  const [open, setOpen] = useState<number | null>(null);
  const parts: (string | { id: string })[] = [];
  for (const p of splitAttachmentRefs(body)) {
    const prev = parts[parts.length - 1];
    if (typeof p === 'string') parts.push(p);
    else if (typeof prev === 'string' && prev.endsWith('](')) parts.push(`attachment:${p.ticketKey}/${p.id}`);
    else parts.push({ id: p.id });
  }
  const images = list.filter(isImage);
  const idx = (id: string) => images.findIndex((a) => a.id.toLowerCase() === id.toLowerCase());
  return (
    <>
      {parts.map((p, i) => {
        if (typeof p === 'string') return p.trim() ? <MarkdownView key={i} source={p} ticketKey={ticketKey} /> : null;
        const n = idx(p.id);
        const a = n >= 0 ? images[n]! : undefined;
        if (!a)
          return (
            <span key={i} className="small mt-1 inline-flex items-center gap-1 rounded-sm border border-line px-[6px] py-1 text-ink-muted">
              <ImageOff size={12} /> Anhang nicht verfügbar
            </span>
          );
        return (
          <button
            key={i}
            type="button"
            aria-label={`${a.fileName} vergrößern`}
            onClick={() => setOpen(n)}
            className="mt-2 block max-w-full overflow-hidden rounded-md border border-line bg-surface-sunken p-0"
          >
            <img
              src={a.hasThumbnail ? attachmentThumbUrl(a) : attachmentUrl(a)}
              alt={a.fileName}
              loading="lazy"
              decoding="async"
              className="block h-auto max-h-40 w-full max-w-[320px] object-cover"
            />
          </button>
        );
      })}
      {open !== null && <Lightbox images={images} index={open} onIndex={setOpen} onClose={() => setOpen(null)} />}
    </>
  );
}

function Attachments({ ticketKey, list }: { ticketKey: string; list: Attachment[] }) {
  const upload = useUpload(ticketKey);
  const input = useRef<HTMLInputElement>(null);
  return (
    <section id={ATTACHMENTS_ANCHOR} className="flex scroll-mt-4 flex-col gap-2">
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
  const deleteComment = useDeleteComment(ticketKey);
  const answer = useAnswer(ticketKey);
  const older = useLoadOlderComments(ticketKey);
  const remove = useDeleteTicket(board.project.key);
  const epics = useEpics(board.project.key);
  const epicActions = useEpicActions(board.project.key);
  const archiveFlow = useArchiveFlow(board.project.key);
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

  const comments = detail.data?.comments ?? [];
  // live comment while scrolled down: browser scroll anchoring keeps the view, we only show a hint
  const scrollRef = useRef<HTMLDivElement>(null);
  const [newAbove, setNewAbove] = useState(0);
  const lastId = useRef<string | undefined>(undefined);
  const newestId = comments[comments.length - 1]?.id;
  useEffect(() => {
    if (lastId.current && newestId && newestId !== lastId.current && (scrollRef.current?.scrollTop ?? 0) >= 40) {
      setNewAbove((n) => n + 1);
    }
    lastId.current = newestId;
  }, [newestId]);
  const openForms = comments.filter((c) => c.question && !c.answers);
  const lastAgentIdx = comments.reduce((acc, c, i) => (c.authorRole !== 'human' ? i : acc), -1);
  const mobile = useIsMobile();
  const [menu, setMenu] = useState(false);
  const deleteTicket = (tk: NonNullable<typeof t>) => {
    if (
      !window.confirm(
        `${tk.key} löschen? Kommentare, Anhänge und Agentenläufe gehen verloren. Laufende Agenten werden gestoppt.`,
      )
    )
      return;
    remove.mutate(tk, { onSuccess: onClose });
  };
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
      <header className={`flex items-center gap-2 border-b border-line px-4 py-[10px] ${mobile ? '' : 'flex-wrap'}`}>
        <IconButton
          label="Zurück zum Board"
          icon={<ArrowLeft size={18} />}
          onClick={onClose}
          className="max-md:!h-11 max-md:!w-11 md:hidden"
        />
        <span className="mono text-ink-muted">{ticketKey}</span>
        {mobile ? (
          <>
            <span className="flex-1" />
            {t && (
              <span className="relative inline-block">
                <IconButton
                  label="Ticket-Aktionen"
                  icon={<MoreHorizontal size={20} />}
                  onClick={() => setMenu((o) => !o)}
                  aria-haspopup="menu"
                  aria-expanded={menu}
                  className="max-md:!h-11 max-md:!w-11"
                />
                {menu && (
                  <Popup label="Ticket-Aktionen" onClose={() => setMenu(false)} style={{ position: 'absolute', top: '100%', right: 0, marginTop: 4 }}>
                    <MoveItems
                      columns={board.columns}
                      columnId={currentColumnId ?? t.columnId}
                      onMove={moveTo}
                      onDone={() => setMenu(false)}
                      skipNext
                    />
                    {!t.archivedAt && (
                      <button
                        type="button"
                        role="menuitem"
                        className={MENU_ITEM}
                        onClick={() => {
                          setMenu(false);
                          archiveFlow.archive(t);
                        }}
                      >
                        <Archive size={14} aria-hidden /> Archivieren
                      </button>
                    )}
                    <button
                      type="button"
                      role="menuitem"
                      className={`${MENU_ITEM} text-danger`}
                      onClick={() => {
                        setMenu(false);
                        deleteTicket(t);
                      }}
                    >
                      <Trash2 size={14} aria-hidden /> Löschen
                    </button>
                  </Popup>
                )}
              </span>
            )}
          </>
        ) : (
          <>
            {t && next && (
              <Button size="sm" variant="primary" title="Alt+→" onClick={() => moveTo(next.id)}>
                Weiter nach {next.name}
              </Button>
            )}
            {t && <MoveMenuButton columns={board.columns} columnId={currentColumnId ?? t.columnId} onMove={moveTo} />}
            <span className="flex-1" />
            {t && !t.archivedAt && (
              <Button size="sm" className="whitespace-nowrap" loading={archiveFlow.pending} onClick={() => archiveFlow.archive(t)}>
                <Archive size={14} aria-hidden /> Archivieren
              </Button>
            )}
            {t && <IconButton label="Ticket löschen" icon={<Trash2 size={16} />} onClick={() => deleteTicket(t)} />}
          </>
        )}
        {archiveFlow.dialog}
        {!mobile && <IconButton label="Schließen" icon={<X size={16} />} onClick={onClose} />}
      </header>
      {mobile && t && next && (
        <div className="flex-none border-b border-line px-4 py-2">
          <Button size="sm" variant="primary" className="!h-9 w-full" onClick={() => moveTo(next.id)}>
            Weiter nach {next.name}
          </Button>
        </div>
      )}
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
        <div
          ref={scrollRef}
          onScroll={(e) => e.currentTarget.scrollTop < 40 && setNewAbove(0)}
          className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-6 pb-6 pt-4"
        >
          <Input
            key={t.title}
            defaultValue={t.title}
            aria-label="Titel"
            onBlur={(e) => saveTitle(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
            className="title border-transparent bg-transparent px-0 hover:border-line focus:px-3 max-md:!px-0"
          />
          <LoopBrakeSection ticket={t} />
          <WaitReasonSection ticketKey={t.key} />
          {openForms.length > 0 && (
            <section
              role="region"
              aria-labelledby="open-question-title"
              className="sticky top-0 z-10 flex max-h-[60vh] shrink-0 flex-col gap-2 overflow-y-auto rounded-md border border-wait bg-surface-raised p-3"
            >
              <h2 id="open-question-title" className="heading m-0">
                Offene Rückfrage
              </h2>
              {openForms.map((c) =>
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
              {answer.isPending && <Skeleton className="h-4 w-1/2" />}
              {answer.isError && (
                <p role="alert" className="small m-0 text-error">
                  Antwort nicht gesendet: {(answer.error as Error | null)?.message ?? 'Unbekannter Fehler'}
                </p>
              )}
            </section>
          )}

          <div role="tablist" aria-label="Ticket-Bereiche" className="flex gap-1 border-b border-line">
            {(
              [
                ['history', 'Verlauf', detail.data.comments?.length ?? 0],
                ['run', 'Lauf', undefined],
                ['files', 'Anhänge', detail.data.attachments?.length ?? 0],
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

          <details className="rounded-md border border-line bg-surface px-3 py-2">
            <summary className="small cursor-pointer text-ink-muted">
              Eigenschaften: {column?.name ?? '–'} · {t.type === 'bug' ? 'Bug' : 'Story'} · {t.storyPoints ?? '–'} Punkte ·{' '}
              {PRIORITIES.find(([v]) => v === t.priority)?.[1] ?? '–'}
            </summary>
            <div className="mt-3 flex flex-col gap-5">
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
          {detail.data.usage?.branch && ['design', 'freigabe'].includes(column?.name.trim().toLowerCase() ?? '') && (
            <Link
              className="small text-accent underline"
              to={`/p/${encodeURIComponent(board.project.key)}/design?ref=${encodeURIComponent(detail.data.usage.branch)}`}
            >
              Entwurf vom Ticket-Branch ansehen
            </Link>
          )}
          {detail.data.usage ? (
            <>
              <TokenMeter used={detail.data.usage.tokensUsed} limit={detail.data.usage.tokenBudget} label="Neue Tokens des Tickets" />
              <p className="small m-0 text-ink-muted" data-testid="ticket-cache-tokens">
                Cache-Tokens: {(detail.data.usage.cacheTokens ?? 0).toLocaleString('de-DE')} · Summe:{' '}
                {(detail.data.usage.tokensUsed + (detail.data.usage.cacheTokens ?? 0)).toLocaleString('de-DE')} · Züge:{' '}
                {detail.data.usage.turns ?? 0}
              </p>
            </>
          ) : detail.isFetching ? (
            <Skeleton className="h-8 w-full" />
          ) : (
            <p role="alert" className="small m-0 text-error">
              Verbrauch nicht verfügbar
            </p>
          )}
          <UsagePreview ticketKey={ticketKey} />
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
            <dt className="text-ink-muted">Epic</dt>
            <dd className="m-0">
              <select
                aria-label="Epic"
                value={t.epicId ?? ''}
                disabled={epicActions.assign.isPending}
                onChange={(e) => epicActions.assign.mutate({ ticketKey: t.key, epicId: e.target.value || null })}
                className="max-w-full rounded-md border border-line bg-surface px-2 py-1 text-ink max-md:h-11"
              >
                <option value="">Kein Epic</option>
                {(epics.data ?? []).map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name}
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
            </div>
          </details>

          {tab === 'history' && column?.name === INBOX_REVIEW_COLUMN_NAME && (
            <Acceptance
              ticketKey={t.key}
              doneColumnId={board.columns.find((c) => isDoneColumn(c.name))?.id}
            />
          )}

          {tab === 'history' && (detail.data.children?.length ?? 0) > 0 && (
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

          {(tab === 'history' || editing) && (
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
          )}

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

          {tab === 'run' && <CodeSection ticketKey={t.key} />}
          {tab === 'run' && <BuildsSection ticketKey={t.key} projectKey={board.project.key} />}

          {tab === 'files' && (
            <>
              <Gallery list={detail.data.attachments} ticketKey={t.key} showFeedback={openForms.length === 0} />
              <Attachments ticketKey={t.key} list={detail.data.attachments} />
            </>
          )}

          {tab === 'history' && (
          <section className="flex flex-col gap-3">
            <h2 className="heading m-0">Verlauf</h2>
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
            {newAbove > 0 && (
              <Button
                size="sm"
                variant="ghost"
                className="sticky top-0 z-10 self-center"
                onClick={() => {
                  scrollRef.current?.scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' });
                  setNewAbove(0);
                }}
              >
                {newAbove === 1 ? '1 neuer Kommentar oben' : `${newAbove} neue Kommentare oben`}
              </Button>
            )}
            {(detail.data.comments?.length ?? 0) === 0 && <p className="small m-0 text-ink-muted">Noch keine Kommentare.</p>}
            {/* display only: newest first; the data (and agent context) stays chronological */}
            {detail.data.comments
              .map((c, idx) => [c, idx] as const)
              .reverse()
              .map(([c, idx]) => (
              <Fragment key={c.id}>
              <motion.div
                initial={reduced ? false : { opacity: 0, y: -4 }}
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
                    <span className="text-[13px] font-semibold">{c.deletedAt ? (c.deletedBy ?? c.authorName) : c.authorName}</span>
                    <span className="text-[12px] text-ink-muted">{time(c.createdAt)}</span>
                    {!c.deletedAt && <CommentMenu comment={c} onDelete={() => deleteComment(c.id)} />}
                  </div>
                  {c.deletedAt ? (
                    <p className="small m-0 text-ink-muted">{COMMENT_REMOVED_LABEL}</p>
                  ) : isPermissionComment(c) && c.answers ? (
                    <PermissionCard comment={c} onSubmit={() => undefined} />
                  ) : c.question && c.answers ? (
                    <QuestionForm comment={c as typeof c & { question: StoredQuestion }} onSubmit={() => undefined} />
                  ) : c.question ? (
                    <p className="small m-0 text-wait">Rückfrage oben im Ticket: {c.body}</p>
                  ) : (
                    <CommentBody body={c.body} list={detail.data.attachments} ticketKey={t.key} />
                  )}
                </div>
              </motion.div>
              {idx === lastAgentIdx && (
                <BeforeAfter list={detail.data.attachments} ticketKey={t.key} showFeedback={openForms.length === 0} />
              )}
              </Fragment>
            ))}
            {older.isPending && (
              <div className="flex flex-col gap-2">
                <Skeleton className="h-4 w-2/3" />
                <Skeleton className="h-4 w-1/2" />
              </div>
            )}
            {older.isError && (
              <p role="alert" className="small m-0 text-error">
                Ältere Kommentare konnten nicht geladen werden.
              </p>
            )}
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
          </section>
          )}
        </div>
      )}
    </motion.aside>
  );
}
