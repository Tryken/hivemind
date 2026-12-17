import { useState, type FormEvent } from 'react';
import { Lock, Plus, X } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { ACCEPTANCE_COLUMN, waitingHint } from '@ab/shared';
import { useDependencies, useTicket } from '../api/board';
import { Button, ErrorState, IconButton, Input, Skeleton } from '../ui/components';

/** HIVE-31: predecessors ("blockiert durch") of a ticket with status, add and remove. */
export function Dependencies({ ticketKey }: { ticketKey: string }) {
  const detail = useTicket(ticketKey);
  const { add, remove } = useDependencies(ticketKey);
  const [value, setValue] = useState('');
  const list = detail.data?.ticket.blockedBy ?? [];
  const blocks = (detail.data?.ticket.blocks ?? []).filter((b) => !b.done);
  const { projectKey } = useParams();

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const key = value.trim().toUpperCase();
    if (key) add.mutate(key, { onSuccess: () => setValue('') });
  };

  return (
    <section className="flex flex-col gap-2" aria-label="Vorgänger">
      <h2 className="heading m-0">Blockiert durch</h2>
      {detail.isPending ? (
        <Skeleton className="h-8 w-full" />
      ) : detail.isError ? (
        <ErrorState message="Die Vorgänger konnten nicht geladen werden." onRetry={() => void detail.refetch()} />
      ) : list.length === 0 ? (
        <p className="small m-0 text-ink-muted">Keine Vorgänger. Das Ticket startet, sobald es an der Reihe ist.</p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-1 p-0">
          {list.map((b) => (
            <li key={b.id} className="flex items-center gap-2">
              <Lock size={13} className={b.done ? 'text-done' : 'text-wait'} aria-hidden />
              <Link to={`/p/${projectKey}/t/${b.key}`} className="mono text-ink-muted underline">
                {b.key}
              </Link>
              <span className="min-w-0 flex-1 truncate">{b.title}</span>
              <span className={`small ${b.done ? 'text-done' : 'text-wait'}`}>
                {b.done ? 'fertig' : b.column === ACCEPTANCE_COLUMN ? waitingHint(b).text : `offen (${b.column ?? 'unbekannt'})`}
              </span>
              <IconButton
                label={`${b.key} als Vorgänger entfernen`}
                icon={<X size={14} />}
                onClick={() => remove.mutate(b.key)}
                disabled={remove.isPending}
              />
            </li>
          ))}
        </ul>
      )}
      {blocks.length > 0 && (
        <div>
          <h3 className="small m-0 text-ink-muted">Blockiert</h3>
          <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
            {blocks.map((b) => (
              <li key={b.id}>
                <Link to={`/p/${projectKey}/t/${b.key}`} className="mono text-ink-muted underline" title={b.title}>
                  {b.key}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
      <form onSubmit={submit} className="flex items-center gap-2">
        <Input
          aria-label="Vorgänger-Ticket"
          placeholder="Ticket-Key, z. B. HIVE-12"
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
        <Button size="sm" type="submit" variant="ghost" icon={<Plus size={14} />} loading={add.isPending}>
          Vorgänger hinzufügen
        </Button>
      </form>
    </section>
  );
}
