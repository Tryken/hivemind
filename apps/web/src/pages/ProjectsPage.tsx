import { useState, type FormEvent } from 'react';
import { PageContainer } from '../components/PageContainer';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { motion, useReducedMotion } from 'framer-motion';
import { FolderKanban, Plus } from 'lucide-react';
import { CreateProjectInputSchema } from '@ab/shared';
import { boardApi, keys, useProjects } from '../api/board';
import { ApiError } from '../api/client';
import { useMachines } from '../api/machines';
import { suggestKey } from '../board/logic';
import { Button, EmptyState, ErrorState, Field, Input, Skeleton } from '../ui/components';

const STEPS = ['Basis', 'Maschine', 'Repository und Limits', 'Zusammenfassung'] as const;
/** Input fields that are validated when leaving a step. */
const STEP_FIELDS: string[][] = [['name', 'key'], ['machineId'], ['repoPath', 'repoUrl', 'maxParallelAgents']];

/** P-08: guided create dialog. All steps stay in one component so going back keeps the input. */
function CreateProject({ onDone }: { onDone: () => void }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const reduce = useReducedMotion();
  const machines = useMachines();
  const [step, setStep] = useState(0);
  const [name, setName] = useState('');
  const [key, setKey] = useState('');
  const [keyTouched, setKeyTouched] = useState(false);
  const [machineId, setMachineId] = useState('');
  const [repoPath, setRepoPath] = useState('');
  const [repoUrl, setRepoUrl] = useState('');
  const [maxAgents, setMaxAgents] = useState('1');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const effectiveKey = keyTouched ? key : suggestKey(name);
  const activeMachines = (machines.data ?? []).filter((m) => !m.revokedAt);
  const machine = activeMachines.find((m) => m.id === machineId);

  const input = () => ({
    name,
    key: effectiveKey,
    machineId: machineId || null,
    repoPath: repoPath.trim() || null,
    repoUrl: repoUrl.trim() || null,
    maxParallelAgents: Number(maxAgents),
  });

  const next = () => {
    const parsed = CreateProjectInputSchema.safeParse(input());
    if (!parsed.success) {
      const issue = parsed.error.issues.find((i) => STEP_FIELDS[step]?.includes(String(i.path[0])));
      if (issue) return setError(issue.message);
    }
    setError(undefined);
    setStep(step + 1);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (step < STEPS.length - 1) return next();
    const parsed = CreateProjectInputSchema.safeParse(input());
    if (!parsed.success) return setError(parsed.error.issues[0]!.message);
    setBusy(true);
    try {
      const p = await boardApi.createProject(parsed.data);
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
      <p className="m-0 text-[12px] text-ink-muted">
        Schritt {step + 1} von {STEPS.length}: {STEPS[step]}
      </p>
      <motion.div
        key={step}
        className="flex flex-col gap-3"
        initial={reduce ? false : { opacity: 0, x: 8 }}
        animate={{ opacity: 1, x: 0 }}
        transition={reduce ? { duration: 0 } : undefined}
      >
        {step === 0 && (
          <div className="grid grid-cols-[1fr_140px] gap-3">
            <Field label="Projektname">
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Cozy Business Spiel"
                autoFocus
              />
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
        )}
        {step === 1 &&
          (machines.isPending ? (
            <Skeleton className="w-1/2" />
          ) : machines.isError ? (
            <ErrorState message={(machines.error as Error).message} onRetry={() => void machines.refetch()} />
          ) : activeMachines.length === 0 ? (
            <EmptyState
              icon={<FolderKanban size={20} />}
              title="Keine Maschine verbunden"
              description="Du kannst das Projekt ohne Maschine anlegen. Lege unter Maschinen einen Rechner an und weise ihn später in den Projekteinstellungen zu."
            />
          ) : (
            <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
              <legend className="mb-1 text-[12px] text-ink-muted">Maschine (optional)</legend>
              {[{ id: '', name: 'Keine Maschine' }, ...activeMachines].map((m) => (
                <label key={m.id} className="flex items-center gap-2 text-ink">
                  <input type="radio" name="machine" checked={machineId === m.id} onChange={() => setMachineId(m.id)} />
                  {m.name}
                </label>
              ))}
            </fieldset>
          ))}
        {step === 2 && (
          <>
            <Field label="Pfad auf der Maschine" hint="Optional">
              <Input value={repoPath} onChange={(e) => setRepoPath(e.target.value)} className="mono" autoFocus />
            </Field>
            <Field label="Repo-URL" hint="Optional">
              <Input value={repoUrl} onChange={(e) => setRepoUrl(e.target.value)} className="mono" />
            </Field>
            <Field label="Agenten gleichzeitig" hint="1 bis 8">
              <Input value={maxAgents} onChange={(e) => setMaxAgents(e.target.value)} inputMode="numeric" />
            </Field>
          </>
        )}
        {step === 3 && (
          <dl className="m-0 grid grid-cols-[160px_1fr] gap-x-3 gap-y-1 text-ink">
            <dt className="text-ink-muted">Name</dt>
            <dd className="m-0">{name}</dd>
            <dt className="text-ink-muted">Kürzel</dt>
            <dd className="mono m-0">{effectiveKey}</dd>
            <dt className="text-ink-muted">Maschine</dt>
            <dd className="m-0">{machine?.name ?? 'Keine'}</dd>
            <dt className="text-ink-muted">Pfad</dt>
            <dd className="mono m-0">{repoPath.trim() || '–'}</dd>
            <dt className="text-ink-muted">Repo-URL</dt>
            <dd className="mono m-0">{repoUrl.trim() || '–'}</dd>
            <dt className="text-ink-muted">Agenten gleichzeitig</dt>
            <dd className="m-0">{maxAgents}</dd>
          </dl>
        )}
      </motion.div>
      {error && <p className="m-0 text-[12px] text-error">{error}</p>}
      <div className="flex gap-2">
        {step < STEPS.length - 1 ? (
          <Button type="submit" variant="primary">
            Weiter
          </Button>
        ) : (
          <Button type="submit" variant="primary" loading={busy}>
            Projekt anlegen
          </Button>
        )}
        {step > 0 && (
          <Button
            variant="ghost"
            onClick={() => {
              setError(undefined);
              setStep(step - 1);
            }}
          >
            Zurück
          </Button>
        )}
        <Button variant="ghost" onClick={onDone}>
          Abbrechen
        </Button>
      </div>
    </form>
  );
}

/** P-08 (list part): projects with the create wizard. */
export function ProjectsPage() {
  const projects = useProjects();
  const [params] = useSearchParams();
  const [creating, setCreating] = useState(params.has('neu'));

  return (
    <PageContainer className="gap-6">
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
    </PageContainer>
  );
}
