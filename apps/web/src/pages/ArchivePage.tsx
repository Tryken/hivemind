import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Archive, ArrowLeft, RotateCcw } from 'lucide-react';
import { useRestoreTicket, useTicketSearch } from '../api/board';
import { Button, EmptyState, ErrorState, Input, Skeleton } from '../ui/components';

type Scope = 'archived' | 'all';

/** HIVE-3: archived tickets of a project; the scope filter widens the search to every ticket. */
export function ArchivePage() {
  const { projectKey = '' } = useParams();
  const [q, setQ] = useState('');
  const [scope, setScope] = useState<Scope>('archived');
  const list = useTicketSearch(projectKey, q.trim(), scope);
  const restore = useRestoreTicket(projectKey);

  return (
    <div className="mx-auto flex w-full min-w-0 max-w-[720px] flex-col gap-5 px-4 py-8 sm:px-6">
      <Link
        to={`/p/${projectKey}`}
        className="inline-flex items-center gap-1 text-[13px] text-ink-muted no-underline hover:text-ink"
      >
        <ArrowLeft size={14} /> Zurück zum Board
      </Link>
      <h1 className="title m-0">Archiv</h1>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center [&>input]:w-full">
        <Input
          aria-label="Tickets durchsuchen"
          placeholder="Titel, Beschreibung oder Nummer"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <select
          aria-label="Filter"
          value={scope}
          onChange={(e) => setScope(e.target.value as Scope)}
          className="h-8 rounded-md border border-control-border bg-surface px-2 text-[14px] text-ink"
        >
          <option value="archived">Nur archiviert</option>
          <option value="all">Alle inklusive archiviert</option>
        </select>
      </div>
      {list.isPending ? (
        <div className="flex flex-col gap-3" aria-label="Lädt">
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-8 w-2/3" />
        </div>
      ) : list.isError ? (
        <ErrorState message={(list.error as Error).message} onRetry={() => void list.refetch()} />
      ) : list.data.length === 0 ? (
        <EmptyState
          icon={<Archive size={18} />}
          title={q ? 'Keine Treffer' : 'Noch nichts archiviert'}
          description={
            q
              ? 'Probiere einen anderen Suchbegriff.'
              : 'Tickets wandern hierher, wenn sie lange genug in Fertig lagen.'
          }
        />
      ) : (
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {list.data.map((t) => (
            <li key={t.id} className="flex items-center gap-3 rounded-md border border-line bg-surface px-3 py-2">
              <Link to={`/p/${projectKey}/t/${t.key}`} className="mono text-ink-muted no-underline hover:text-ink">
                {t.key}
              </Link>
              <span className="min-w-0 flex-1 truncate">{t.title}</span>
              {t.archivedAt ? (
                <Button
                  onClick={() => restore.mutate(t)}
                  loading={restore.isPending && restore.variables?.id === t.id}
                >
                  <RotateCcw size={14} /> Wiederherstellen
                </Button>
              ) : (
                <span className="small text-ink-muted">Im Board</span>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
