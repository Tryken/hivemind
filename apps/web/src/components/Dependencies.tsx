import { useState, type FormEvent } from 'react';
import { Lock, Plus, X } from 'lucide-react';
import { useDependencies, useTicket } from '../api/board';
import { Button, ErrorState, IconButton, Input, Skeleton } from '../ui/components';

/** HIVE-31: predecessors ("blockiert durch") of a ticket with status, add and remove. */
export function Dependencies({ ticketKey }: { ticketKey: string }) {
  const detail = useTicket(ticketKey);
  const { add, remove } = useDependencies(ticketKey);
  const [value, setValue] = useState('');
  const list = detail.data?.ticket.blockedBy ?? [];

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
              <span className="mono text-ink-muted">{b.key}</span>
              <span className="min-w-0 flex-1 truncate">{b.title}</span>
              <span className={`small ${b.done ? 'text-done' : 'text-wait'}`}>{b.done ? 'fertig' : 'offen'}</span>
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
