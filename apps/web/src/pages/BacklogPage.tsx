import { useState, type FormEvent } from 'react';
import { PageContainer } from '../components/PageContainer';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { GripVertical, ListTodo } from 'lucide-react';
import { readyBlocker, type Column, type Ticket } from '@ab/shared';
import { boardApi, keys, useBoard, useCreateTicket, useMoveTicket } from '../api/board';
import { Button, EmptyState, ErrorState, Input, Skeleton, StoryPoints, TagChip, TicketTypeBadge } from '../ui/components';
import { toast } from '../ui/toast';

const PRIORITY = ['', 'Dringend', 'Hoch', 'Normal', 'Niedrig'];

function Row({
  ticket,
  index,
  selected,
  missing,
  onToggle,
  onOpen,
}: {
  ticket: Ticket;
  index: number;
  selected: boolean;
  missing: string | null;
  onToggle: () => void;
  onOpen: () => void;
}) {
  const s = useSortable({ id: ticket.id });
  return (
    <li
      ref={s.setNodeRef}
      style={{ transform: CSS.Transform.toString(s.transform), transition: s.transition }}
      data-testid="backlog-row"
      className={`flex flex-wrap items-center gap-3 md:grid md:grid-cols-[16px_16px_20px_72px_minmax(0,1fr)_96px_72px_56px] md:flex-nowrap rounded-md border border-line bg-surface px-3 py-2 ${s.isDragging ? 'opacity-60' : ''}`}
    >
      <button
        type="button"
        aria-label={`${ticket.key} verschieben`}
        className="cursor-grab text-ink-muted"
        {...s.attributes}
        {...s.listeners}
      >
        <GripVertical size={16} />
      </button>
      <input type="checkbox" aria-label={`${ticket.key} auswählen`} checked={selected} onChange={onToggle} />
      <span className="mono w-5 text-ink-muted">{index + 1}</span>
      <span className="mono text-ink-muted">{ticket.key}</span>
      <div className="flex min-w-0 basis-[12rem] flex-1 items-center gap-2 md:basis-auto">
        <button type="button" onClick={onOpen} title={ticket.title} className="min-w-0 truncate text-left text-ink">
          {ticket.title}
        </button>
        {selected && missing && <span className="small flex-none whitespace-nowrap text-wait">{missing}</span>}
        {ticket.tags.map((t) => (
          <span key={t} className="flex-none">
            <TagChip tag={t} />
          </span>
        ))}
      </div>
      <TicketTypeBadge type={ticket.type} />
      <span className="small whitespace-nowrap text-ink-muted">{PRIORITY[ticket.priority]}</span>
      <span className="flex justify-end">
        {ticket.storyPoints != null ? (
          <StoryPoints value={ticket.storyPoints} />
        ) : (
          <span title="Noch nicht geschätzt" className="small text-ink-muted">
            –
          </span>
        )}
      </span>
    </li>
  );
}

/** HIVE-131: the backlog list (drafts without effect), quick capture, ordering and planning. */
export function BacklogPage() {
  const { projectKey = '' } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const board = useBoard(projectKey);
  const create = useCreateTicket(projectKey);
  const move = useMoveTicket(projectKey);
  const [title, setTitle] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  if (board.isPending)
    return (
      <div className="flex flex-col gap-2 p-4" aria-busy="true">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-9 w-full" />
        ))}
      </div>
    );
  if (board.isError) return <ErrorState message={(board.error as Error).message} onRetry={() => void board.refetch()} />;

  const columns = board.data.columns;
  const backlog = columns.find((c: Column) => c.kind === 'backlog');
  if (!backlog) return <ErrorState message="Dieses Projekt hat keinen Backlog." />;
  const list = board.data.tickets.filter((t) => t.columnId === backlog.id).sort((a, b) => a.position - b.position);
  const chosen = list.filter((t) => selected.includes(t.id));
  const points = chosen.reduce((n, t) => n + (t.storyPoints ?? 0), 0);
  const blocked = chosen.map((t) => ({ t, why: readyBlocker(t.description) })).filter((x) => x.why);

  const add = (e: FormEvent) => {
    e.preventDefault();
    const text = title.trim();
    if (!text) return;
    setTitle('');
    create.mutate({ title: text, columnId: backlog.id });
  };

  const onDragEnd = (e: DragEndEvent) => {
    if (!e.over || e.active.id === e.over.id) return;
    const from = list.findIndex((t) => t.id === e.active.id);
    const to = list.findIndex((t) => t.id === e.over!.id);
    if (from < 0 || to < 0) return;
    move.mutate({ ticket: list[from]!, columnId: backlog.id, position: to });
  };

  const plan = async (columnName: 'Neu' | 'Bereit') => {
    const target = columns.find((c) => c.name === columnName);
    if (!target) return toast.error(`Spalte „${columnName}“ fehlt`);
    setBusy(true);
    const failed: string[] = [];
    for (const t of chosen) {
      try {
        await boardApi.moveTicket(t.key, target.id, 9999);
      } catch (err) {
        failed.push(`${t.key}: ${(err as Error).message}`);
      }
    }
    await qc.invalidateQueries({ queryKey: keys.board(projectKey) });
    setSelected([]);
    setBusy(false);
    if (failed.length) toast.error('Nicht alle Tickets verschoben', failed.join(' · '));
    else toast.success(`${chosen.length} Ticket${chosen.length === 1 ? '' : 's'} nach ${columnName} verschoben`);
  };

  return (
    <div className="min-h-0 min-w-0 flex-1 overflow-y-auto">
    <PageContainer width="wide" className="gap-3">
      <div className="flex items-baseline gap-3">
        <h1 className="title m-0">Backlog</h1>
        <span className="mono text-ink-muted">{board.data.project.key}</span>
        <span className="flex-1" />
        <Link to={`/p/${projectKey}`} className="text-[13px] text-ink-muted no-underline hover:text-ink">
          Zum Board
        </Link>
      </div>
      <form onSubmit={add} className="flex gap-2">
        <Input
          aria-label="Neues Ticket"
          placeholder="Titel eingeben und Enter drücken"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
        <Button type="submit" disabled={!title.trim()}>
          Anlegen
        </Button>
      </form>
      {chosen.length > 0 && (
        <div role="status" className="flex flex-wrap items-center gap-3 rounded-md bg-accent-soft px-3 py-2">
          <span className="small">
            {chosen.length} ausgewählt, {points} Punkte
          </span>
          <span className="flex-1" />
          {blocked.length > 0 && (
            <span className="small text-wait">
              Nach Bereit geht nicht: {blocked.map((b) => `${b.t.key} (${b.why})`).join(', ')}
            </span>
          )}
          <Button disabled={busy} onClick={() => void plan('Neu')}>
            Nach Neu verschieben
          </Button>
          <Button disabled={busy || blocked.length > 0} onClick={() => void plan('Bereit')}>
            Nach Bereit verschieben
          </Button>
        </div>
      )}
      {list.length === 0 ? (
        <EmptyState
          icon={<ListTodo size={20} />}
          title="Der Backlog ist leer"
          description="Tippe oben einen Titel und drücke Enter. Backlog-Tickets starten keinen Agenten."
        />
      ) : (
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
          <SortableContext items={list.map((t) => t.id)} strategy={verticalListSortingStrategy}>
            <ul className="m-0 flex list-none flex-col gap-1 p-0">
              {list.map((t, i) => (
                <Row
                  key={t.id}
                  ticket={t}
                  index={i}
                  selected={selected.includes(t.id)}
                  missing={readyBlocker(t.description)}
                  onToggle={() =>
                    setSelected((s) => (s.includes(t.id) ? s.filter((x) => x !== t.id) : [...s, t.id]))
                  }
                  onOpen={() => navigate(`/p/${projectKey}/t/${t.key}`)}
                />
              ))}
            </ul>
          </SortableContext>
        </DndContext>
      )}
    </PageContainer>
    </div>
  );
}
