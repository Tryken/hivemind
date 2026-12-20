import { clearLastBoard, getLastBoard, setLastBoard } from '../lib/lastBoard';
import { useCallback, useEffect, useRef, useState, type FormEvent, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { defaultRangeExtractor, useVirtualizer } from '@tanstack/react-virtual';
import {
  closestCorners,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Link } from 'react-router-dom';
import { isLocalMove } from '../board/localMoves';
import { useMutation } from '@tanstack/react-query';
import { Lock, MessageSquare, MoreHorizontal, Plus, Trash2 } from 'lucide-react';
import {
  openBlockers,
  waitingHint,
  ACCEPTANCE_COLUMN,
  SYSTEM_TAGS,
  type AgentRun,
  type Board,
  type Column,
  type Ticket,
  type TicketType,
} from '@ab/shared';
import {
  boardApi,
  keys,
  useBoard,
  useCreateTicket,
  useFilteredBoard,
  useLoadMore,
  useMoveTicket,
  useProjectEpics,
  useProjectTags,
} from '../api/board';
import { useUi } from '../stores/ui';
import { runState, useProjectRuns, useQueue } from '../api/runs';
import { RunTimer } from '../components/RunInfo';
import { MoveItems, Popup } from '../components/MoveMenu';
import { PauseAllButton } from '../components/PauseAllButton';
import { applyMove, dropTarget, filterBoard, filterByEpic, filterByType, hiddenIn, ticketsIn, type TypeFilter } from '../board/logic';
import { MobileBoard, useIsMobile } from '../board/MobileBoard';
import { MobileHeader } from '../board/MobileHeader';
import { shouldVirtualize, VIRTUAL_ESTIMATE, VIRTUAL_OVERSCAN } from '../board/virtual';
import {
  AgentAvatar,
  AgentStatus,
  Button,
  EmptyState,
  ErrorState,
  IconButton,
  Input,
  RunProgress,
  Skeleton,
  StoryPoints,
  TicketTypeBadge,
  TagChip,
} from '../ui/components';
import { toast } from '../ui/toast';
import { TicketPanel } from './TicketPanel';
import { WaitReasonLine } from '../components/WaitReason';
import { useProjectWaitReasons } from '../api/waitReasons';
import { CardCi, CardCiWait } from '../components/Ci';
import { useArchiveFlow } from '../components/ArchiveFlow';
import { Archive } from 'lucide-react';

export function TicketCard({
  ticket,
  dragging,
  onOpen,
  run,
  columns,
  onMove,
}: {
  ticket: Ticket;
  dragging?: boolean;
  onOpen?: () => void;
  run?: AgentRun;
  columns?: Column[];
  onMove?: (columnId: string) => void;
}) {
  const state = runState(run);
  const { ticketKey: selectedKey, projectKey } = useParams(); // draft: .ab-card.is-selected
  // HIVE-124: one shared query per board; failed or empty = no line
  const waitReason = useProjectWaitReasons(projectKey ?? '').data?.[ticket.key];
  const qc = useQueryClient();
  const open = openBlockers(ticket.blockedBy);
  // HIVE-181: a ticket in "Bereit zum Testen" shows how many tickets wait for Sven's acceptance
  const blocksOpen = (ticket.blocks ?? []).filter((b) => !b.done);
  // HIVE-186: epic chip with progress; failed or unknown epic = no chip
  const epic = useProjectEpics(projectKey ?? '').data?.find((e) => e.id === ticket.epicId);
  const ownColumn = columns?.find((c) => c.id === ticket.columnId)?.name;
  // HIVE-57: context menu (right click or ⋯) at a fixed screen position
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const canMove = !!columns && !!onMove && !dragging;
  const archiveFlow = useArchiveFlow(projectKey ?? '');
  return (
    <article
      onClick={onOpen}
      onContextMenu={
        canMove
          ? (e) => {
              e.preventDefault();
              setMenu({ x: e.clientX, y: e.clientY });
            }
          : undefined
      }
      onMouseEnter={() =>
        void qc.prefetchQuery({
          queryKey: keys.ticket(ticket.key),
          queryFn: () => boardApi.ticket(ticket.key),
          staleTime: 30_000,
        })
      }
      className={`flex cursor-pointer flex-col gap-2 rounded-lg border bg-surface p-3 transition duration-base ease-out ${
        dragging
          ? 'rotate-[1.5deg] scale-[1.03] border-control-border shadow-drag'
          : state === 'waiting'
            ? 'border-wait shadow-card hover:-translate-y-px hover:shadow-hover'
            : selectedKey === ticket.key
              ? 'border-accent shadow-card hover:-translate-y-px hover:shadow-hover'
              : 'border-line shadow-card hover:-translate-y-px hover:border-control-border hover:shadow-hover'
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-2">
          <TicketTypeBadge type={ticket.type ?? 'story'} />
          <span className="mono text-ink-muted">{ticket.key}</span>
          {projectKey && <CardCi projectKey={projectKey} ticketKey={ticket.key} />}
        </span>
        <span className="inline-flex items-center gap-1">
          {ticket.storyPoints != null && <StoryPoints value={ticket.storyPoints} />}
          {canMove && (
            <IconButton
              label={`Menü für ${ticket.key}`}
              aria-haspopup="menu"
              icon={<MoreHorizontal size={14} />}
              className="h-6 w-6"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                const r = e.currentTarget.getBoundingClientRect();
                setMenu({ x: r.left, y: r.bottom + 4 });
              }}
            />
          )}
        </span>
      </div>
      {menu &&
        canMove &&
        createPortal(
          <Popup
            label={`Aktionen für ${ticket.key}`}
            onClose={closeMenu}
            style={{
              position: 'fixed',
              // HIVE-264: Menü bleibt vollständig im Viewport
              left: Math.max(8, Math.min(menu.x, window.innerWidth - 216)),
              top: Math.max(8, Math.min(menu.y, window.innerHeight - 260)),
              maxWidth: 'calc(100vw - 16px)',
            }}
          >
            <MoveItems columns={columns} columnId={ticket.columnId} onMove={onMove} onDone={closeMenu} />
            <div role="separator" className="my-1 h-px bg-line" />
            <button
              type="button"
              role="menuitem"
              className="flex w-full cursor-pointer items-center gap-2 rounded-sm px-2 py-1 text-left text-[13px] text-ink hover:bg-surface-hover focus:bg-surface-hover focus:outline-none"
              onClick={() => {
                closeMenu();
                archiveFlow.archive(ticket);
              }}
            >
              <Archive size={14} aria-hidden />
              Archivieren
            </button>
          </Popup>,
          document.body,
        )}
      {archiveFlow.dialog}
      <div className="body-strong">{ticket.title}</div>
      {waitReason && waitReason.type !== 'dependency' && <WaitReasonLine reason={waitReason} />}
      {projectKey && <CardCiWait projectKey={projectKey} ticketKey={ticket.key} />}
      {open.length > 0 && (
        <div
          className="flex items-center gap-1 text-[12px] text-wait"
          title={open.length > 1 ? `Wartet außerdem auf ${open.slice(1).map((b) => b.key).join(', ')}` : undefined}
        >
          <Lock size={13} aria-hidden />
          <span className={`truncate ${waitingHint(open[0]!).acceptance ? 'font-semibold' : ''}`}>
            {waitingHint(open[0]!).text}
          </span>
          {open.length > 1 && <span>+{open.length - 1}</span>}
        </div>
      )}
      {ownColumn === ACCEPTANCE_COLUMN && blocksOpen.length > 0 && (
        <div className="flex items-center gap-1 text-[12px] font-semibold text-wait">
          {blocksOpen.length === 1 ? 'blockiert 1 Ticket' : `blockiert ${blocksOpen.length} Tickets`}
        </div>
      )}
      {epic && (
        <div
          data-testid="epic-chip"
          title={`Epic ${epic.name}: ${epic.progress.doneTickets} von ${epic.progress.totalTickets} Tickets fertig`}
          className="inline-flex max-w-full items-center gap-1 self-start rounded-sm bg-accent-soft px-[6px] text-[11px] font-medium text-ink"
        >
          <span className="truncate">{epic.name}</span>
          <span className="shrink-0 text-ink-muted" aria-label={`${epic.progress.doneTickets} von ${epic.progress.totalTickets} fertig`}>
            {epic.progress.doneTickets}/{epic.progress.totalTickets}
          </span>
        </div>
      )}
      {(ticket.tags.length > 0 || ticket.systemTags.length > 0) && (
        <div className="flex flex-wrap gap-1" aria-label="Tags">
          {ticket.systemTags.map((t) => (
            <TagChip key={`s-${t}`} tag={t} system />
          ))}
          {ticket.tags.map((t) => (
            <TagChip key={t} tag={t} />
          ))}
        </div>
      )}
      {(ticket.assignedRole || ticket.commentCount > 0 || state) && (
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-2">
            {(run?.role ?? ticket.assignedRole) && <AgentAvatar role={run?.role ?? ticket.assignedRole!} small />}
            {state && <AgentStatus state={state} />}
          </span>
          {ticket.commentCount > 0 && (
            <span className="inline-flex items-center gap-1 text-[12px] text-ink-muted">
              <MessageSquare size={13} />
              {ticket.commentCount}
            </span>
          )}
        </div>
      )}
      {run?.live?.progress && <RunProgress live={run.live.progress} />}
      {run?.status === 'running' && (
        <div className="flex items-center gap-2 text-[12px]">
          <span className="min-w-0 flex-1 truncate text-ink-muted" title={run.live?.step ?? undefined}>
            {run.live?.step ?? 'startet'}
          </span>
          <RunTimer run={run} />
        </div>
      )}
    </article>
  );
}

type MoveProps = { columns: Column[]; onMove: (t: Ticket, columnId: string) => void };

function SortableCard({
  ticket,
  onOpen,
  run,
  columns,
  onMove,
}: { ticket: Ticket; onOpen: () => void; run?: AgentRun } & MoveProps) {
  const { setNodeRef, attributes, listeners, transform, transition, isDragging } = useSortable({ id: ticket.id });
  const reduced = useReducedMotion();
  return (
    <motion.div
      layout={reduced || isLocalMove(ticket.id) ? false : 'position'}
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={isDragging ? 'opacity-30' : ''}
      {...attributes}
      {...listeners}
    >
      <TicketCard
        ticket={ticket}
        onOpen={onOpen}
        run={run}
        columns={columns}
        onMove={(columnId) => onMove(ticket, columnId)}
      />
    </motion.div>
  );
}

function NewTicket({ projectKey, columnId, onClose }: { projectKey: string; columnId: string; onClose: () => void }) {
  const create = useCreateTicket(projectKey);
  const [title, setTitle] = useState('');
  const [type, setType] = useState<TicketType>('story');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return onClose();
    create.mutate({ title, columnId, type }, { onSuccess: () => setTitle('') });
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-1">
      <Input
        autoFocus
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onBlur={() => !title && onClose()}
        onKeyDown={(e) => e.key === 'Escape' && onClose()}
        placeholder="Titel, Enter zum Anlegen"
        aria-label="Titel des neuen Tickets"
      />
      <select
        aria-label="Typ des neuen Tickets"
        value={type}
        onChange={(e) => setType(e.target.value as TicketType)}
        className="rounded-md border border-line bg-surface px-2 py-1 text-[13px] text-ink"
      >
        <option value="story">Story</option>
        <option value="bug">Bug</option>
      </select>
    </form>
  );
}

function useColumnActions() {
  const fail = (err: unknown) => toast.error('Spalte nicht geändert', (err as Error).message);
  return {
    rename: useMutation({
      mutationFn: (v: { id: string; name: string }) => boardApi.updateColumn(v.id, { name: v.name }),
      onError: fail,
    }),
    remove: useMutation({ mutationFn: (id: string) => boardApi.deleteColumn(id), onError: fail }),
  };
}

function ColumnTitle({ column, empty }: { column: Column; empty: boolean }) {
  const [editing, setEditing] = useState(false);
  const actions = useColumnActions();
  if (!editing)
    return (
      <span
        className="cursor-text text-[13px] font-semibold"
        title="Doppelklick zum Umbenennen"
        onDoubleClick={() => setEditing(true)}
      >
        {column.name}
      </span>
    );
  return (
    <span className="flex flex-1 items-center gap-1">
      <Input
        autoFocus
        defaultValue={column.name}
        aria-label="Spaltenname"
        className="h-7 min-h-0 py-0 text-[13px]"
        onBlur={(e) => {
          const name = e.target.value.trim();
          if (name && name !== column.name) actions.rename.mutate({ id: column.id, name });
          setEditing(false);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          if (e.key === 'Escape') setEditing(false);
        }}
      />
      {empty && (
        <IconButton
          label={`Spalte ${column.name} löschen`}
          icon={<Trash2 size={14} />}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            actions.remove.mutate(column.id);
            setEditing(false);
          }}
        />
      )}
    </span>
  );
}

function AddColumn({ projectKey }: { projectKey: string }) {
  const [open, setOpen] = useState(false);
  const create = useMutation({
    mutationFn: (name: string) => boardApi.createColumn(projectKey, name),
    onError: (err) => toast.error('Spalte nicht angelegt', (err as Error).message),
  });
  return open ? (
    <form
      className="w-[288px] flex-none"
      onSubmit={(e) => {
        e.preventDefault();
        const name = new FormData(e.currentTarget).get('name') as string;
        if (name.trim()) create.mutate(name.trim());
        setOpen(false);
      }}
    >
      <Input
        name="name"
        autoFocus
        placeholder="Name der Spalte"
        aria-label="Name der neuen Spalte"
        onBlur={() => setOpen(false)}
      />
    </form>
  ) : (
    <Button variant="ghost" icon={<Plus size={16} />} className="mr-6 flex-none whitespace-nowrap" onClick={() => setOpen(true)}>
      Spalte hinzufügen
    </Button>
  );
}

type CardsProps = {
  list: Ticket[];
  onOpen: (t: Ticket) => void;
  runs: Map<string, AgentRun>;
} & MoveProps;

function PlainCards({ list, onOpen, runs, columns, onMove }: CardsProps) {
  return (
    <>
      {list.map((t) => (
        <SortableCard key={t.id} ticket={t} run={runs.get(t.id)} onOpen={() => onOpen(t)} columns={columns} onMove={onMove} />
      ))}
    </>
  );
}

/** Renders only visible cards (plus overscan). The dragged card stays mounted so dnd-kit keeps its node. */
function VirtualCards({
  list,
  onOpen,
  runs,
  columns,
  onMove,
  scrollRef,
  activeId,
}: CardsProps & { scrollRef: RefObject<HTMLDivElement>; activeId: string | null }) {
  const activeIndex = activeId ? list.findIndex((t) => t.id === activeId) : -1;
  const virtualizer = useVirtualizer({
    count: list.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => VIRTUAL_ESTIMATE,
    overscan: VIRTUAL_OVERSCAN,
    initialRect: { width: 288, height: 600 },
    getItemKey: (i) => list[i]!.id,
    rangeExtractor: (range) => {
      const indexes = defaultRangeExtractor(range);
      if (activeIndex >= 0 && !indexes.includes(activeIndex)) indexes.push(activeIndex);
      return indexes.sort((a, b) => a - b);
    },
  });
  return (
    <div className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
      {virtualizer.getVirtualItems().map((v) => {
        const t = list[v.index]!;
        return (
          <div
            key={v.key}
            data-index={v.index}
            ref={virtualizer.measureElement}
            onFocus={() => virtualizer.scrollToIndex(v.index)}
            className="absolute left-0 top-0 w-full pb-2"
            style={{ transform: `translateY(${v.start}px)` }}
          >
            <SortableCard ticket={t} run={runs.get(t.id)} onOpen={() => onOpen(t)} columns={columns} onMove={onMove} />
          </div>
        );
      })}
    </div>
  );
}

function BoardColumn({
  board,
  column,
  onOpen,
  runs,
  activeId,
  full = false,
}: {
  board: Board;
  column: Column;
  onOpen: (t: Ticket) => void;
  runs: Map<string, AgentRun>;
  activeId: string | null;
  /** HIVE-100: phone layout, the column fills the width. */
  full?: boolean;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: column.id });
  const scrollRef = useRef<HTMLDivElement>(null);
  const [adding, setAdding] = useState(false);
  const list = ticketsIn(board, column.id);
  const hidden = hiddenIn(board, column.id);
  const more = useLoadMore(board.project.key);
  const mover = useMoveTicket(board.project.key);
  const onMoveTicket = (t: Ticket, columnId: string) => mover.mutate({ ticket: t, columnId, position: 0 });
  return (
    <section
      ref={setNodeRef}
      aria-label={column.name}
      className={`flex max-h-full ${full ? 'w-full' : 'w-[288px] flex-none'} flex-col rounded-lg transition duration-base ease-out ${
        isOver ? 'bg-accent-soft shadow-[inset_0_0_0_1px_var(--accent)]' : 'bg-surface-sunken'
      }`}
    >
      <header className="flex items-center gap-2 px-3 pb-[6px] pt-[10px]">
        {/* HIVE-265: on the phone the column name and count live in the tab only */}
        {!full && (
          <>
            <ColumnTitle column={column} empty={list.length === 0} />
            <span className="text-[12px] text-ink-muted">{list.length + hidden}</span>
          </>
        )}
        <span className="flex-1" />
        <IconButton
          label={`Ticket in ${column.name} anlegen`}
          icon={<Plus size={16} />}
          onClick={() => setAdding(true)}
        />
      </header>
      <div ref={scrollRef} className="flex min-h-[48px] flex-col gap-2 overflow-y-auto px-2 pb-2 pt-1">
        <SortableContext items={list.map((t) => t.id)} strategy={verticalListSortingStrategy}>
          {shouldVirtualize(list.length) ? (
            <VirtualCards
              list={list}
              onOpen={onOpen}
              runs={runs}
              columns={board.columns}
              onMove={onMoveTicket}
              scrollRef={scrollRef}
              activeId={activeId}
            />
          ) : (
            <PlainCards list={list} onOpen={onOpen} runs={runs} columns={board.columns} onMove={onMoveTicket} />
          )}
        </SortableContext>
        {hidden > 0 && (
          <Button
            variant="ghost"
            size="sm"
            loading={more.isPending}
            onClick={() => more.mutate({ columnId: column.id, offset: list.length })}
          >
            Mehr laden ({hidden})
          </Button>
        )}
        {adding && <NewTicket projectKey={board.project.key} columnId={column.id} onClose={() => setAdding(false)} />}
      </div>
    </section>
  );
}

/** HIVE-22: tag filter bar (AND). Offers system tags plus tags used in the project. */
export function TagFilterBar({
  projectKey,
  loading,
  failed,
  empty,
  onRetry,
}: {
  projectKey: string;
  loading: boolean;
  failed: boolean;
  empty: boolean;
  onRetry: () => void;
}) {
  const tags = useProjectTags(projectKey);
  const selected = useUi((s) => s.tagFilter);
  const toggle = useUi((s) => s.toggleTag);
  const clear = useUi((s) => s.clearTags);
  const options = [...SYSTEM_TAGS.map((t) => t.toLowerCase()), ...(tags.data ?? [])];
  return (
    <div className="flex flex-wrap items-center gap-2 px-4 pt-2" role="group" aria-label="Tag-Filter">
      <span className="text-[12px] text-ink-muted">Tags</span>
      {tags.isPending ? (
        <Skeleton className="h-4 w-32" />
      ) : tags.isError ? (
        <span className="text-[12px] text-error">Tags konnten nicht geladen werden</span>
      ) : (
        options.map((t) => (
          <TagChip key={t} tag={t} system={SYSTEM_TAGS.some((s) => s.toLowerCase() === t)} active={selected.includes(t)} onClick={() => toggle(t)} />
        ))
      )}
      {tags.isSuccess && tags.data.length === 0 && (
        <span className="text-[12px] text-ink-muted">Noch keine eigenen Tags</span>
      )}
      {selected.length > 0 && (
        <Button variant="ghost" size="sm" onClick={clear}>
          Filter zurücksetzen
        </Button>
      )}
      {selected.length > 0 && loading && <Skeleton className="h-4 w-24" />}
      {selected.length > 0 && failed && (
        <span role="alert" className="text-[12px] text-error">
          Filter konnte nicht vollständig geladen werden{' '}
          <button type="button" className="cursor-pointer underline" onClick={onRetry}>
            Erneut versuchen
          </button>
        </span>
      )}
      {selected.length > 0 && empty && !loading && !failed && (
        <span className="text-[12px] text-ink-muted">Kein Ticket mit allen gewählten Tags</span>
      )}
    </div>
  );
}

/** HIVE-186: epic filter bar (OR, a ticket has one epic). Scrolls sideways on phones. */
export function EpicFilterBar({ projectKey }: { projectKey: string }) {
  const epics = useProjectEpics(projectKey);
  const selected = useUi((s) => s.epicFilter);
  const toggle = useUi((s) => s.toggleEpic);
  const clear = useUi((s) => s.clearEpics);
  // no epics (or still failing quietly): the bar stays out of the way
  if (epics.isSuccess && epics.data.length === 0) return null;
  return (
    <div
      className="flex items-center gap-2 overflow-x-auto px-4 pt-2 md:flex-wrap"
      role="group"
      aria-label="Epic-Filter"
    >
      <span className="text-[12px] text-ink-muted">Epics</span>
      {epics.isPending ? (
        <Skeleton className="h-4 w-32" />
      ) : epics.isError ? (
        <span className="text-[12px] text-error">
          Epics konnten nicht geladen werden{' '}
          <button type="button" className="cursor-pointer underline" onClick={() => void epics.refetch()}>
            Erneut versuchen
          </button>
        </span>
      ) : (
        epics.data.map((e) => (
          <TagChip
            key={e.id}
            tag={`${e.name} ${e.progress.doneTickets}/${e.progress.totalTickets}`}
            active={selected.includes(e.id)}
            onClick={() => toggle(e.id)}
          />
        ))
      )}
      {selected.length > 0 && (
        <Button variant="ghost" size="sm" onClick={clear}>
          Filter zurücksetzen
        </Button>
      )}
    </div>
  );
}

function BoardSkeleton() {
  return (
    <div className="flex gap-3 p-4" aria-label="Board lädt">
      {[0, 1, 2, 3].map((c) => (
        <div
          key={c}
          className={`flex w-[288px] flex-col gap-2 rounded-lg bg-surface-sunken p-2 max-md:w-full ${c > 0 ? 'max-md:hidden' : ''}`}
        >
          <Skeleton className="m-2 w-24" />
          {[0, 1].map((i) => (
            <div key={i} className="flex flex-col gap-[10px] rounded-lg border border-line bg-surface p-3">
              <Skeleton className="w-1/4" />
              <Skeleton className="h-3 w-11/12" />
              <Skeleton className="h-3 w-2/3" />
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

/** P-01 Board + P-02 panel. Optimistic moves, live updates via cache patches. */
import { agentLabel } from '../components/AgentCountControl';

export function BoardPage() {
  const { projectKey = '', ticketKey } = useParams();
  const navigate = useNavigate();
  const board = useBoard(projectKey);
  const move = useMoveTicket(projectKey);
  const reducedMotion = useReducedMotion();
  const runs = useProjectRuns(board.data?.project.id ?? '', projectKey);
  const queue = useQueue();
  const runByTicket = new Map((runs.data ?? []).map((r) => [r.ticketId ?? '', r]));
  const [activeId, setActiveId] = useState<string | null>(null);
  const typeFilter = useUi((s) => s.typeFilter);
  const setTypeFilter = useUi((s) => s.setTypeFilter);
  const tagFilter = useUi((s) => s.tagFilter);
  const epicFilter = useUi((s) => s.epicFilter);
  const filtered = useFilteredBoard(projectKey, tagFilter);
  const mobile = useIsMobile();
  const [mobileColumn, setMobileColumn] = useState<string | null>(null);
  const desktopSensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  // HIVE-100: no drag on phones; tickets move via the move button.
  const noSensors = useSensors();
  const sensors = mobile ? noSensors : desktopSensors;

  const loadedKey = board.data?.project.key;
  const failed = board.isError;
  useEffect(() => {
    if (loadedKey) setLastBoard(loadedKey);
  }, [loadedKey]);
  // HIVE-175: a stored board that no longer loads falls back to the project list
  const staleLast = failed && !board.data && getLastBoard() === projectKey;
  useEffect(() => {
    if (staleLast) clearLastBoard(projectKey);
  }, [staleLast, projectKey]);

  // HIVE-147: the query cache notifies asynchronously, so the card would still sit in the old column when dnd-kit
  // measures the drop target. This local move is rendered in the same pass as the end of the drag and dropped
  // as soon as the cache shows the same slot (or the move failed).
  const [pendingMove, setPendingMove] = useState<{ id: string; columnId: string; position: number } | null>(null);
  const settled = board.data?.tickets.find((t) => t.id === pendingMove?.id);
  const pendingDone =
    !!pendingMove && !!settled && settled.columnId === pendingMove.columnId && settled.position === pendingMove.position;
  useEffect(() => {
    if (pendingDone) setPendingMove(null);
  }, [pendingDone]);

  if (board.isPending) return <BoardSkeleton />;
  if (staleLast) return <Navigate to="/projekte" replace />;
  if (board.isError)
    return <ErrorState message={(board.error as Error).message} onRetry={() => void board.refetch()} />;
  const shown =
    pendingMove && !pendingDone
      ? applyMove(board.data, pendingMove.id, pendingMove.columnId, pendingMove.position)
      : board.data;
  const full = filterBoard(shown, filtered.data, tagFilter);
  // HIVE-131: the backlog is its own view; the board shows only a counter linking to it
  const backlogIds = new Set(full.columns.filter((c) => c.kind === 'backlog').map((c) => c.id));
  const backlogCount = full.tickets.filter((t) => backlogIds.has(t.columnId)).length;
  const data: Board = {
    ...full,
    columns: full.columns.filter((c) => !backlogIds.has(c.id)),
    tickets: full.tickets.filter((t) => !backlogIds.has(t.columnId)),
  };
  const view = filterByEpic(filterByType(data, typeFilter), epicFilter);
  const active = data.tickets.find((t) => t.id === activeId);
  const open = (t: Ticket) => navigate(`/p/${data.project.key}/t/${t.key}`);

  const onDragStart = (e: DragStartEvent) => setActiveId(String(e.active.id));
  const onDragEnd = (e: DragEndEvent) => {
    setActiveId(null);
    if (!e.over) return;
    const ticket = data.tickets.find((t) => t.id === e.active.id);
    const target = dropTarget(data, String(e.over.id));
    if (!ticket || !target) return;
    if (ticket.columnId === target.columnId && ticket.position === target.position) return;
    setPendingMove({ id: ticket.id, ...target });
    move.mutate({ ticket, ...target }, { onSettled: () => setPendingMove(null) });
  };

  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {mobile ? (
          <MobileHeader
            project={data.project}
            limitText={
              queue.data?.pausedUntil
                ? `5h-Limit erreicht · Agenten warten bis ${new Date(queue.data.pausedUntil).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}`
                : null
            }
            activeFilters={tagFilter.length + epicFilter.length}
            typeFilter={typeFilter}
            onTypeFilter={setTypeFilter}
            backlogCount={backlogCount}
            showBacklog={backlogIds.size > 0}
            filters={
              <>
                <TagFilterBar
                  projectKey={data.project.key}
                  loading={filtered.isFetching}
                  failed={filtered.isError}
                  empty={data.tickets.length === 0}
                  onRetry={() => void filtered.refetch()}
                />
                <EpicFilterBar projectKey={data.project.key} />
              </>
            }
          />
        ) : (
          <>
        <div className="flex items-baseline gap-3 px-4 pt-4">
          <h1 className="title m-0">
            <Link to="/projekte" title="Projektauswahl öffnen" className="text-ink no-underline hover:underline">
              {data.project.name}
            </Link>
          </h1>
          <span className="mono text-ink-muted">{data.project.key}</span>
          {queue.data?.pausedUntil && (
            <span role="status" className="rounded-sm bg-wait-soft px-2 text-[12px] font-medium text-wait">
              5h-Limit erreicht · Agenten warten bis{' '}
              {new Date(queue.data.pausedUntil).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}
            </span>
          )}
          <span className="small text-ink-muted" aria-label={`Agentenzahl ${data.project.key}`}>
            Agenten: {agentLabel(data.project)}
          </span>
          <span className="flex-1" />
          <select
            aria-label="Nach Typ filtern"
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as TypeFilter)}
            className="rounded-md border border-line bg-surface px-2 py-1 text-[13px] text-ink"
          >
            <option value="all">Alle</option>
            <option value="story">Story</option>
            <option value="bug">Bug</option>
          </select>
          {backlogIds.size > 0 && (
            <Link
              to={`/p/${data.project.key}/backlog`}
              className="rounded-sm border border-line px-2 py-[2px] text-[13px] text-ink-muted no-underline hover:text-ink"
            >
              Backlog {backlogCount}
            </Link>
          )}
          <PauseAllButton projectKey={data.project.key} paused={data.project.paused} pausedAt={data.project.pausedAt} />
          <Link
            to={`/p/${data.project.key}/chat`}
            className="inline-flex items-center gap-1 text-[13px] text-ink-muted no-underline hover:text-ink"
          >
            <MessageSquare size={14} /> Orchestrator
          </Link>
        </div>
        <TagFilterBar
          projectKey={data.project.key}
          loading={filtered.isFetching}
          failed={filtered.isError}
          empty={data.tickets.length === 0}
          onRetry={() => void filtered.refetch()}
        />
        <EpicFilterBar projectKey={data.project.key} />
          </>
        )}
        {data.tickets.length === 0 && tagFilter.length === 0 && (
          <EmptyState
            icon={<Plus size={20} />}
            title="Noch keine Tickets"
            description="Leg das erste Ticket mit dem Plus in einer Spalte an. Bald schreibst du dafür auch einfach dem Orchestrator."
          />
        )}
        {data.tickets.length > 0 && view.tickets.length === 0 && (
          <EmptyState
            icon={<Plus size={20} />}
            title={epicFilter.length > 0 ? 'Keine Tickets in diesen Epics' : 'Keine Tickets dieses Typs'}
            description={
              epicFilter.length > 0
                ? 'Setz den Epic-Filter zurück, um das ganze Board zu sehen.'
                : 'Wähle oben Alle, um das ganze Board zu sehen.'
            }
          />
        )}
        <DndContext
          sensors={sensors}
          collisionDetection={closestCorners}
          onDragStart={onDragStart}
          onDragEnd={onDragEnd}
          onDragCancel={() => setActiveId(null)}
        >
          {mobile ? (
            <MobileBoard board={view} activeId={mobileColumn} onChange={setMobileColumn}>
              {(columnId) => {
                const c = data.columns.find((x) => x.id === columnId)!;
                return (
                  <BoardColumn board={view} column={c} onOpen={open} runs={runByTicket} activeId={activeId} full />
                );
              }}
            </MobileBoard>
          ) : (
            <div data-testid="board-columns" className="flex min-h-0 min-w-0 flex-1 items-start gap-3 overflow-x-auto overflow-y-hidden p-4">
              {data.columns.map((c) => (
                <BoardColumn key={c.id} board={view} column={c} onOpen={open} runs={runByTicket} activeId={activeId} />
              ))}
              <AddColumn projectKey={data.project.key} />
            </div>
          )}
          <DragOverlay dropAnimation={reducedMotion ? null : { duration: 180, easing: 'cubic-bezier(0.2, 0, 0, 1)' }}>
            {active ? <TicketCard ticket={active} run={runByTicket.get(active.id)} dragging /> : null}
          </DragOverlay>
        </DndContext>
      </div>
      <AnimatePresence>
        {ticketKey && (
          <TicketPanel
            key={ticketKey}
            ticketKey={ticketKey}
            board={data}
            onClose={() => navigate(`/p/${data.project.key}`)}
            onOpen={(key) => navigate(`/p/${data.project.key}/t/${key}`)}
          />
        )}
      </AnimatePresence>
    </div>
  );
}
