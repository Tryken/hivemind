import { useEffect, useRef, useState, type FormEvent } from 'react';
import { PageContainer } from '../components/PageContainer';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { Bot } from 'lucide-react';
import type { AgentRunLocation, LibraryAgent } from '@ab/shared';
import { useCreateLibraryAgent, useDuplicateLibraryAgent, useLibraryAgents } from '../api/agent-library';
import { ApiError } from '../api/client';
import { Button, EmptyState, ErrorState, Field, Input, Skeleton, Textarea } from '../ui/components';
import { toast } from '../ui/toast';

const usage = (n: number) => (n === 0 ? 'Nicht verwendet' : n === 1 ? 'In 1 Projekt' : `In ${n} Projekten`);

function CreateDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (a: LibraryAgent) => void }) {
  const create = useCreateLibraryAgent();
  const [name, setName] = useState('');
  const [basePrompt, setBasePrompt] = useState('');
  const [runLocation, setRunLocation] = useState<AgentRunLocation>('local');
  const nameRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    nameRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    create.mutate({ name: name.trim(), basePrompt, runLocation }, { onSuccess: onCreated });
  };
  const error = create.error ? (create.error instanceof ApiError ? create.error.message : 'Server nicht erreichbar') : undefined;
  const choice = (value: AgentRunLocation, label: string) => (
    <Button
      variant={runLocation === value ? 'primary' : 'secondary'}
      aria-pressed={runLocation === value}
      onClick={() => setRunLocation(value)}
      className="justify-center max-md:h-10"
    >
      {label}
    </Button>
  );

  return createPortal(
    <div className="fixed inset-0 z-50 grid place-items-center bg-scrim p-4" onClick={onClose}>
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="agent-create-title"
        onClick={(e) => e.stopPropagation()}
        onSubmit={submit}
        className="flex w-full max-w-[480px] flex-col gap-3 rounded-lg border border-line bg-surface-raised p-5 shadow-panel"
      >
        <h2 id="agent-create-title" className="title m-0">
          Agent anlegen
        </h2>
        <Field label="Name" error={error}>
          <Input ref={nameRef} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Basis-Prompt">
          <Textarea rows={4} value={basePrompt} onChange={(e) => setBasePrompt(e.target.value)} />
        </Field>
        <div className="flex flex-col gap-[6px]" role="group" aria-label="Ausführung">
          <span className="text-[13px] font-medium">Ausführung</span>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {choice('local', 'Auf dem Rechner')}
            {choice('server', 'Auf dem Server')}
          </div>
        </div>
        <div className="flex justify-end gap-2 max-md:flex-col-reverse">
          <Button onClick={onClose} className="justify-center max-md:h-10">
            Abbrechen
          </Button>
          <Button
            variant="primary"
            type="submit"
            loading={create.isPending}
            disabled={!name.trim()}
            className="justify-center max-md:h-10"
          >
            Anlegen
          </Button>
        </div>
      </form>
    </div>,
    document.body,
  );
}

function Row({ a, highlight, onDuplicate, busy }: { a: LibraryAgent; highlight: boolean; onDuplicate: () => void; busy: boolean }) {
  const ref = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (highlight) ref.current?.focus();
  }, [highlight]);
  return (
    <li
      ref={ref}
      tabIndex={-1}
      className={[
        'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded-md border bg-surface px-4 py-3 md:grid-cols-[minmax(0,1fr)_120px_150px_auto] md:gap-4',
        highlight ? 'border-accent' : 'border-line',
      ].join(' ')}
    >
      <div className="min-w-0">
        <div className="truncate text-[14px] font-semibold">
          <Link to={`/agents/${a.id}`} aria-label={`${a.name} bearbeiten`}>
            {a.name}
          </Link>
        </div>
        <div className="small truncate text-ink-muted">
          Modell nach Regel · {a.runLocation === 'server' ? 'Server' : 'Rechner'}
        </div>
      </div>
      <span
        className={[
          'inline-flex w-fit justify-self-end rounded-md px-2 py-[2px] text-[12px] md:justify-self-start',
          a.builtinRole ? 'bg-accent-soft text-accent-text' : 'bg-surface-sunken text-ink-muted',
        ].join(' ')}
      >
        {a.builtinRole ? 'Standard' : 'Eigener'}
      </span>
      <span className="text-[13px] text-ink-muted">{usage(a.projectCount)}</span>
      <div className="col-span-2 grid md:col-span-1">
        <Button onClick={onDuplicate} loading={busy} aria-label={`${a.name} duplizieren`} className="justify-center max-md:h-10">
          Duplizieren
        </Button>
      </div>
    </li>
  );
}

/** HIVE-212: server-wide agent library: list with project usage, create, duplicate. */
export function AgentLibraryPage() {
  const agents = useLibraryAgents();
  const duplicate = useDuplicateLibraryAgent();
  const [creating, setCreating] = useState(false);
  const [fresh, setFresh] = useState<string | null>(null);

  const onDuplicate = (a: LibraryAgent) =>
    duplicate.mutate(a.id, {
      onSuccess: (copy) => {
        setFresh(copy.id);
        toast.success(`Kopie „${copy.name}“ angelegt`);
      },
      onError: () =>
        toast.error('Der Agent konnte nicht dupliziert werden', 'Es wurde nichts angelegt.', () => onDuplicate(a)),
    });

  return (
    <PageContainer width="wide">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="small text-ink-muted">Serverweit</div>
          <h1 className="display m-0">Agenten-Vorlagen</h1>
        </div>
        <Button variant="primary" onClick={() => setCreating(true)} className="max-md:h-10">
          Agent anlegen
        </Button>
      </div>
      <div className="small text-ink-muted">
        Agenten gelten für alle Projekte. Eine Änderung wirkt überall, wo der Agent verwendet wird.{' '}
        <Link to="/agents">Laufende Agenten ansehen</Link>
      </div>
      {agents.isPending ? (
        <div className="flex flex-col gap-3" aria-label="Agenten laden">
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-16 w-full" />
        </div>
      ) : agents.isError ? (
        <ErrorState
          message={agents.error instanceof ApiError ? agents.error.message : 'Die Agenten konnten nicht geladen werden.'}
          onRetry={() => void agents.refetch()}
        />
      ) : agents.data.length === 0 ? (
        <EmptyState
          icon={<Bot size={18} />}
          title="Noch keine Agenten"
          description="Lege einen eigenen Agenten an, der in Projekten verwendet werden kann."
          action={<Button variant="primary" onClick={() => setCreating(true)}>Agent anlegen</Button>}
        />
      ) : (
        <ul className="m-0 flex list-none flex-col gap-3 p-0">
          {agents.data.map((a) => (
            <Row
              key={a.id}
              a={a}
              highlight={a.id === fresh}
              busy={duplicate.isPending && duplicate.variables === a.id}
              onDuplicate={() => onDuplicate(a)}
            />
          ))}
        </ul>
      )}
      {creating && (
        <CreateDialog
          onClose={() => setCreating(false)}
          onCreated={(a) => {
            setCreating(false);
            setFresh(a.id);
            toast.success(`Agent „${a.name}“ angelegt`);
          }}
        />
      )}
    </PageContainer>
  );
}
