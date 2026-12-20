import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ImagePlus, Loader2, X } from 'lucide-react';
import { CreateTicketInputSchema, TICKET_TYPE_LABELS, type TicketType } from '@ab/shared';
import { boardApi, keys, useProjects } from '../api/board';
import { toast } from '../ui/toast';
import { useUi } from '../stores/ui';

const field =
  'w-full rounded-md border border-line bg-surface-sunken px-3 text-[14px] text-ink placeholder:text-ink-faint';

/** HIVE-126: "Neues Ticket" from anywhere (header, command palette, share target). Lands in the first column. */
export function NewTicketDialog() {
  const draft = useUi((s) => s.newTicket);
  const close = useUi((s) => s.closeNewTicket);
  if (!draft) return null;
  return <Form key={JSON.stringify([draft.title, draft.text, draft.projectKey, draft.files?.length])} onClose={close} />;
}

function Form({ onClose }: { onClose: () => void }) {
  const draft = useUi((s) => s.newTicket)!;
  const { projectKey: routeKey } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const projects = useProjects();
  const [project, setProject] = useState(draft.projectKey ?? routeKey ?? '');
  const [title, setTitle] = useState(draft.title ?? '');
  const [text, setText] = useState(draft.text ?? '');
  const [type, setType] = useState<TicketType>('story');
  const [files, setFiles] = useState<File[]>(draft.files ?? []);
  const [error, setError] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!project && projects.data?.length) setProject(projects.data[0]!.key);
  }, [project, projects.data]);
  useEffect(() => titleRef.current?.focus(), []);

  const create = useMutation({
    mutationFn: async () => {
      const parsed = CreateTicketInputSchema.safeParse({ title, description: text, type });
      if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? 'Eingabe ungültig');
      if (!project) throw new Error('Wähle ein Projekt');
      const ticket = await boardApi.createTicket(project, parsed.data);
      const failed: string[] = [];
      for (const f of files) await boardApi.upload(ticket.key, f).catch(() => failed.push(f.name));
      return { ticket, failed };
    },
    onSuccess: ({ ticket, failed }) => {
      void qc.invalidateQueries({ queryKey: keys.board(project) });
      if (failed.length) toast.error(`${ticket.key} angelegt`, `Bild nicht angehängt: ${failed.join(', ')}`);
      else toast.success(`${ticket.key} angelegt`, 'Liegt in „Neu“, der Consultant verfeinert es.');
      onClose();
      if (draft.shared) navigate(`/p/${project}/t/${ticket.key}`);
    },
    onError: (e) => setError(e instanceof Error ? e.message : 'Ticket konnte nicht angelegt werden'),
  });

  const titleError = error !== null && /titel/i.test(error);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    create.mutate();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-scrim md:items-start md:pt-[10vh]"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
      onKeyDown={(e) => e.key === 'Escape' && onClose()}
    >
      <form
        role="dialog"
        aria-label="Neues Ticket"
        aria-modal="true"
        onSubmit={submit}
        className="flex max-h-full w-full flex-col gap-3 overflow-y-auto rounded-t-xl border border-line bg-surface-raised p-4 shadow-pop md:w-[520px] md:rounded-xl"
      >
        <div className="flex items-center gap-2">
          <h2 className="heading m-0 flex-1">Neues Ticket</h2>
          <button type="button" onClick={onClose} aria-label="Schließen" className="grid h-[44px] w-[44px] place-items-center rounded-md text-ink-muted hover:text-ink md:h-[30px] md:w-[30px]">
            <X size={16} />
          </button>
        </div>
        {draft.shared && <p className="small m-0 rounded-md bg-surface-sunken px-3 py-2 text-ink-muted">Aus anderer App geteilt</p>}
        <label className="flex flex-col gap-1 text-[13px] text-ink-muted">
          Projekt
          <select value={project} onChange={(e) => setProject(e.target.value)} className={`${field} h-[44px] md:h-[34px]`}>
            {(projects.data ?? []).map((p) => (
              <option key={p.key} value={p.key}>
                {p.name} ({p.key})
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-[13px] text-ink-muted">
          Titel
          <input
            ref={titleRef}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={200}
            placeholder="Was ist das Problem oder die Idee?"
            aria-invalid={titleError || undefined}
            className={`${field} h-[44px] md:h-[34px] ${titleError ? 'border-error' : ''}`}
          />
        </label>
        <label className="flex flex-col gap-1 text-[13px] text-ink-muted">
          Text (optional)
          <textarea value={text} onChange={(e) => setText(e.target.value)} rows={5} placeholder="Details, oder per Diktat der Handy-Tastatur" className={`${field} py-2`} />
        </label>
        <fieldset className="m-0 flex gap-2 border-0 p-0">
          <legend className="mb-1 text-[13px] text-ink-muted">Typ</legend>
          {(['story', 'bug'] as const).map((t) => (
            <label
              key={t}
              className={`inline-flex h-[44px] flex-1 cursor-pointer items-center justify-center rounded-md border text-[14px] md:h-[34px] ${type === t ? 'border-accent bg-surface-hover text-ink' : 'border-line text-ink-muted'}`}
            >
              <input type="radio" name="ticket-type" value={t} checked={type === t} onChange={() => setType(t)} className="sr-only" />
              {TICKET_TYPE_LABELS[t]}
            </label>
          ))}
        </fieldset>
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={picker}
            type="file"
            accept="image/*"
            multiple
            hidden
            aria-label="Bilddateien"
            onChange={(e) => {
              setFiles((f) => [...f, ...Array.from(e.target.files ?? [])]);
              e.target.value = '';
            }}
          />
          <button type="button" onClick={() => picker.current?.click()} className="inline-flex h-[44px] items-center gap-2 rounded-md border border-line px-3 text-[13px] text-ink-muted hover:text-ink md:h-[30px]">
            <ImagePlus size={14} aria-hidden /> Bild anhängen
          </button>
          {files.map((f, i) => (
            <span key={`${f.name}-${i}`} className="inline-flex max-w-full items-center gap-1 rounded-pill bg-surface-sunken px-2 py-1 text-[12px] text-ink-muted">
              <span className="truncate">{f.name}</span>
              <button type="button" aria-label={`${f.name} entfernen`} onClick={() => setFiles((l) => l.filter((_, j) => j !== i))}>
                <X size={12} />
              </button>
            </span>
          ))}
        </div>
        {error && (
          <p role="alert" className="small m-0 rounded-md bg-error-soft px-3 py-2 text-error">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="h-[44px] rounded-md border border-line px-4 text-[14px] text-ink-muted hover:text-ink md:h-[34px]">
            Abbrechen
          </button>
          <button
            type="submit"
            disabled={create.isPending}
            className="inline-flex h-[44px] items-center gap-2 rounded-md bg-accent px-4 text-[14px] text-on-accent disabled:opacity-60 md:h-[34px]"
          >
            {create.isPending && <Loader2 size={14} className="animate-spin" aria-hidden />}
            {create.isPending ? 'Legt an …' : 'Ticket anlegen'}
          </button>
        </div>
      </form>
    </div>
  );
}
