import { useId, useState, type FormEvent } from 'react';
import { MAX_TAGS_PER_TICKET, TagSchema, type Ticket } from '@ab/shared';
import { useProjectTags } from '../api/board';
import { Input, Skeleton, TagChip } from '../ui/components';

/** HIVE-22: custom tags of a ticket (add with suggestions, remove); system tags are shown but locked. */
export function TagEditor({
  ticket,
  projectKey,
  onChange,
}: {
  ticket: Pick<Ticket, 'tags' | 'systemTags'>;
  projectKey: string;
  onChange: (tags: string[]) => void;
}) {
  const suggestions = useProjectTags(projectKey);
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const listId = useId();
  const full = ticket.tags.length >= MAX_TAGS_PER_TICKET;

  const add = (e: FormEvent) => {
    e.preventDefault();
    if (!value.trim()) return;
    const parsed = TagSchema.safeParse(value);
    if (!parsed.success) return setError(parsed.error.issues[0]?.message ?? 'Tag ungültig');
    setError(null);
    setValue('');
    if (!ticket.tags.includes(parsed.data)) onChange([...ticket.tags, parsed.data]);
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-1">
        {ticket.systemTags.map((t) => (
          <TagChip key={`s-${t}`} tag={t} system />
        ))}
        {ticket.tags.map((t) => (
          <TagChip key={t} tag={t} onRemove={() => onChange(ticket.tags.filter((x) => x !== t))} />
        ))}
        {!ticket.tags.length && !ticket.systemTags.length && <span className="text-ink-muted">Noch keine Tags</span>}
      </div>
      <form onSubmit={add}>
        <Input
          value={value}
          list={listId}
          disabled={full}
          onChange={(e) => {
            setValue(e.target.value);
            setError(null);
          }}
          placeholder={full ? 'Mehr Tags sind nicht möglich' : 'Tag eingeben, Enter zum Hinzufügen'}
          aria-label="Neuer Tag"
          aria-invalid={error ? true : undefined}
        />
        <datalist id={listId}>
          {(suggestions.data ?? [])
            .filter((s) => !ticket.tags.includes(s))
            .map((s) => (
              <option key={s} value={s} />
            ))}
        </datalist>
      </form>
      {suggestions.isPending && <Skeleton className="h-3 w-1/3" />}
      {suggestions.isError && <span className="text-[12px] text-error">Vorschläge konnten nicht geladen werden</span>}
      {error && (
        <span role="alert" className="text-[12px] text-error">
          {error}
        </span>
      )}
    </div>
  );
}
