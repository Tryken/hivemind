import { useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Layers, Pencil, Trash2, X } from 'lucide-react';
import { isDoneColumn, type EpicWithProgress } from '@ab/shared';
import { useBoard } from '../api/board';
import { epicNameError, useEpicActions, useEpics } from '../api/epics';
import { PageContainer } from '../components/PageContainer';
import { Button, EmptyState, ErrorState, IconButton, Input, Skeleton } from '../ui/components';

/** Name form for creating and renaming; the save button stays disabled while the name is invalid or a duplicate. */
export function EpicForm({
  epics,
  epic,
  busy,
  onSubmit,
  onCancel,
}: {
  epics: { id: string; name: string }[];
  epic?: EpicWithProgress;
  busy?: boolean;
  onSubmit: (name: string) => void;
  onCancel?: () => void;
}) {
  const [name, setName] = useState(epic?.name ?? '');
  const [touched, setTouched] = useState(false);
  const error = epicNameError(name, epics, epic?.id);
  const unchanged = !!epic && name.trim() === epic.name;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!error && !unchanged) onSubmit(name.trim());
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-2" aria-label={epic ? 'Epic umbenennen' : 'Epic anlegen'}>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          aria-label="Epic-Name"
          aria-invalid={touched && !!error}
          placeholder="Name des Epics"
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setTouched(true);
          }}
          className="min-w-0 flex-1"
        />
        <Button type="submit" variant="primary" className="max-md:!h-11" disabled={!!error || unchanged} loading={busy}>
          {epic ? 'Speichern' : 'Epic anlegen'}
        </Button>
        {onCancel && (
          <Button type="button" className="max-md:!h-11" onClick={onCancel}>
            Abbrechen
          </Button>
        )}
      </div>
      {touched && error && (
        <p role="alert" className="small m-0 text-error">
          {error}
        </p>
      )}
    </form>
  );
}

function Progress({ p }: { p: EpicWithProgress['progress'] }) {
  const pct = p.totalTickets ? Math.round((p.doneTickets / p.totalTickets) * 100) : 0;
  return (
    <div className="flex flex-col gap-1">
      <span className="small text-ink-muted">
        {p.doneTickets} von {p.totalTickets} fertig · {p.donePoints} von {p.totalPoints} Punkten
      </span>
      <div
        role="progressbar"
        aria-label="Fortschritt"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        className="h-1 w-full overflow-hidden rounded-full bg-surface-sunken"
      >
        <div className="h-full bg-accent" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

/** HIVE-187: epics of a project: create, rename, delete, and the tickets of each epic with progress. */
export function EpicsPage() {
  const { projectKey = '' } = useParams();
  const epics = useEpics(projectKey);
  const board = useBoard(projectKey);
  const { create, rename, remove, assign } = useEpicActions(projectKey);
  const [editing, setEditing] = useState<string | null>(null);

  const columnName = (id: string) => board.data?.columns.find((c) => c.id === id)?.name ?? '';
  const list = epics.data ?? [];

  return (
    <PageContainer className="gap-5">
      <Link
        to={`/p/${projectKey}`}
        className="inline-flex items-center gap-1 text-[13px] text-ink-muted no-underline hover:text-ink"
      >
        <ArrowLeft size={14} /> Zurück zum Board
      </Link>
      <h1 className="title m-0">Epics</h1>
      <EpicForm key={create.data?.id ?? 'neu'} epics={list} busy={create.isPending} onSubmit={(name) => create.mutate(name)} />
      {epics.isPending ? (
        <div className="flex flex-col gap-3" aria-label="Lädt">
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-16 w-full" />
        </div>
      ) : epics.isError ? (
        <ErrorState message={(epics.error as Error).message} onRetry={() => void epics.refetch()} />
      ) : list.length === 0 ? (
        <EmptyState
          icon={<Layers size={18} />}
          title="Noch keine Epics"
          description="Lege oben ein Epic an und ordne ihm Tickets zu."
        />
      ) : (
        <ul className="m-0 flex list-none flex-col gap-3 p-0">
          {list.map((e) => {
            const members = (board.data?.tickets ?? []).filter((t) => t.epicId === e.id);
            return (
              <li key={e.id} className="flex flex-col gap-3 rounded-md border border-line bg-surface p-3">
                {editing === e.id ? (
                  <EpicForm
                    epics={list}
                    epic={e}
                    busy={rename.isPending}
                    onCancel={() => setEditing(null)}
                    onSubmit={(name) => rename.mutate({ id: e.id, name }, { onSuccess: () => setEditing(null) })}
                  />
                ) : (
                  <div className="flex items-center gap-2">
                    <h2 className="heading m-0 min-w-0 flex-1 truncate">{e.name}</h2>
                    <IconButton label={`${e.name} umbenennen`} icon={<Pencil size={16} />} onClick={() => setEditing(e.id)} />
                    <IconButton
                      label={`${e.name} löschen`}
                      icon={<Trash2 size={16} />}
                      onClick={() => {
                        if (
                          window.confirm(
                            `Epic „${e.name}“ löschen? Die ${e.progress.totalTickets} Tickets bleiben erhalten und verlieren nur das Epic.`,
                          )
                        )
                          remove.mutate(e.id);
                      }}
                    />
                  </div>
                )}
                <Progress p={e.progress} />
                {members.length === 0 ? (
                  <p className="small m-0 text-ink-muted">Noch keine Tickets zugeordnet. Ordne sie im Ticket-Panel zu.</p>
                ) : (
                  <ul className="m-0 flex list-none flex-col gap-1 p-0">
                    {members.map((t) => (
                      <li key={t.id} className="flex items-center gap-2 small">
                        <Link to={`/p/${projectKey}/t/${t.key}`} className="mono text-ink-muted no-underline hover:text-ink">
                          {t.key}
                        </Link>
                        <span className="min-w-0 flex-1 truncate">{t.title}</span>
                        <span className={isDoneColumn(columnName(t.columnId)) ? 'text-success' : 'text-ink-muted'}>
                          {columnName(t.columnId)}
                        </span>
                        <span className="text-ink-muted">{t.storyPoints ?? '–'} P</span>
                        <IconButton
                          label={`${t.key} aus Epic entfernen`}
                          icon={<X size={14} />}
                          onClick={() => assign.mutate({ ticketKey: t.key, epicId: null })}
                        />
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </PageContainer>
  );
}
