import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { motion } from 'framer-motion';
import { FolderKanban, Plus } from 'lucide-react';
import { CreateProjectInputSchema } from '@ab/shared';
import { boardApi, keys, useProjects } from '../api/board';
import { ApiError } from '../api/client';
import { suggestKey } from '../board/logic';
import { Button, EmptyState, ErrorState, Field, Input, Skeleton } from '../ui/components';

function CreateProject({ onDone }: { onDone: () => void }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [key, setKey] = useState('');
  const [keyTouched, setKeyTouched] = useState(false);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const effectiveKey = keyTouched ? key : suggestKey(name);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const parsed = CreateProjectInputSchema.safeParse({ name, key: effectiveKey });
    if (!parsed.success) return setError(parsed.error.issues[0]!.message);
    setBusy(true);
    try {
      const p = await boardApi.createProject(parsed.data.name, parsed.data.key);
      await qc.invalidateQueries({ queryKey: keys.projects });
      onDone();
      navigate(`/p/${p.key}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Server nicht erreichbar');
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-4 rounded-lg border border-line bg-surface p-4" noValidate>
      <div className="grid grid-cols-[1fr_140px] gap-3">
        <Field label="Projektname">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Cozy Business Spiel" autoFocus />
        </Field>
        <Field label="Kürzel" hint="Für Ticket-IDs">
          <Input
            value={effectiveKey}
            onChange={(e) => {
              setKeyTouched(true);
              setKey(e.target.value.toUpperCase());
            }}
            className="mono"
          />
        </Field>
      </div>
      {error && <p className="m-0 text-[12px] text-error">{error}</p>}
      <div className="flex gap-2">
        <Button type="submit" variant="primary" loading={busy}>
          Projekt anlegen
        </Button>
        <Button variant="ghost" onClick={onDone}>
          Abbrechen
        </Button>
      </div>
    </form>
  );
}

/** P-08 (list part): projects with a create form. */
export function ProjectsPage() {
  const projects = useProjects();
  const [params] = useSearchParams();
  const [creating, setCreating] = useState(params.has('neu'));

  return (
    <div className="mx-auto flex w-full max-w-[880px] flex-col gap-6 px-6 py-8">
      <div className="flex items-center gap-3">
        <h1 className="title m-0 flex-1">Projekte</h1>
        {!creating && (projects.data?.length ?? 0) > 0 && (
          <Button variant="primary" icon={<Plus size={16} />} onClick={() => setCreating(true)}>
            Projekt anlegen
          </Button>
        )}
      </div>
      {creating && <CreateProject onDone={() => setCreating(false)} />}
      {projects.isPending ? (
        <div className="grid grid-cols-2 gap-3">
          {[0, 1].map((i) => (
            <div key={i} className="flex flex-col gap-3 rounded-lg border border-line bg-surface p-4">
              <Skeleton className="w-1/2" />
              <Skeleton className="w-1/4" />
            </div>
          ))}
        </div>
      ) : projects.isError ? (
        <ErrorState message={(projects.error as Error).message} onRetry={() => void projects.refetch()} />
      ) : projects.data.length === 0 && !creating ? (
        <EmptyState
          icon={<FolderKanban size={20} />}
          title="Noch keine Projekte"
          description="Lege dein erstes Projekt an. Danach kannst du dem Orchestrator schreiben oder selbst Tickets anlegen."
          action={
            <Button variant="primary" icon={<Plus size={16} />} onClick={() => setCreating(true)}>
              Projekt anlegen
            </Button>
          }
        />
      ) : (
        <div className="grid grid-cols-2 gap-3">
          {projects.data.map((p, i) => (
            <motion.div
              key={p.id}
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: i * 0.03 }}
            >
              <Link
                to={`/p/${p.key}`}
                className="flex flex-col gap-1 rounded-lg border border-line bg-surface p-4 text-ink no-underline shadow-card transition duration-base ease-out hover:-translate-y-px hover:border-control-border hover:shadow-hover"
              >
                <span className="heading">{p.name}</span>
                <span className="mono text-ink-muted">{p.key}</span>
              </Link>
            </motion.div>
          ))}
        </div>
      )}
    </div>
  );
}
