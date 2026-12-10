import { useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { UpdateProjectInputSchema, type ProjectSettings } from '@ab/shared';
import { boardApi, keys, useProjectSettings } from '../api/board';
import { useMachines } from '../api/machines';
import { ApiError } from '../api/client';
import { Button, ErrorState, Field, Input, Skeleton, Textarea } from '../ui/components';
import { toast } from '../ui/toast';

function SettingsForm({ settings }: { settings: ProjectSettings }) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const machines = useMachines();
  const choices = (machines.data ?? []).filter((m) => !m.revokedAt || m.id === settings.machineId);

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const parsed = UpdateProjectInputSchema.safeParse({
      name: String(f.get('name')),
      machineId: String(f.get('machineId') ?? '') || null,
      repoPath: String(f.get('repoPath')).trim() || null,
      maxParallelAgents: Number(f.get('maxParallelAgents')),
      paused: f.get('paused') === 'on',
      projectDoc: String(f.get('projectDoc')),
    });
    if (!parsed.success)
      return setError(parsed.error.issues.map((i) => `${String(i.path[0])}: ${i.message}`).join(', '));
    setBusy(true);
    setError(undefined);
    try {
      await boardApi.updateProject(settings.key, parsed.data);
      await qc.invalidateQueries({ queryKey: keys.settings(settings.key) });
      toast.success('Einstellungen gespeichert');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Server nicht erreichbar');
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-5" noValidate>
      <div className="grid grid-cols-[1fr_180px] gap-4">
        <Field label="Projektname">
          <Input name="name" defaultValue={settings.name} />
        </Field>
        <Field label="Agenten gleichzeitig" hint="1 bis 8">
          <Input name="maxParallelAgents" type="number" min={1} max={8} defaultValue={settings.maxParallelAgents} />
        </Field>
      </div>
      <Field label="Rechner" hint="Hier laufen die Entwickler-Agenten dieses Projekts.">
        <select
          key={machines.data ? 'loaded' : 'loading'}
          name="machineId"
          defaultValue={settings.machineId ?? ''}
          className="h-8 rounded-md border border-control-border bg-surface px-2 text-[14px] text-ink"
        >
          <option value="">Kein Rechner</option>
          {choices.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
              {m.revokedAt ? ' (gesperrt)' : m.online ? ' · online' : ' · offline'}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Projektordner auf dem Rechner" hint="z. B. C:\Projekte\cozy">
        <Input name="repoPath" defaultValue={settings.repoPath ?? ''} className="mono" />
      </Field>
      <label className="flex items-center gap-[10px]">
        <input name="paused" type="checkbox" defaultChecked={settings.paused} className="h-4 w-4 accent-accent" />
        <span>
          Projekt pausieren <span className="text-ink-muted">· Agenten starten keine neuen Tickets</span>
        </span>
      </label>
      <Field
        label="Projektdokument (Markdown)"
        hint="Ziel, Architektur, wichtige Entscheidungen. Jeder Agent bekommt es mit, also kurz halten."
      >
        <Textarea name="projectDoc" rows={14} defaultValue={settings.projectDoc} className="mono" />
      </Field>
      {error && <p className="m-0 text-[12px] text-error">{error}</p>}
      <Button type="submit" variant="primary" loading={busy} className="self-start">
        Speichern
      </Button>
    </form>
  );
}

/** P-09 (first part): project basics, pause switch, parallel limit, project doc. Agent config follows in M4. */
export function ProjectSettingsPage() {
  const { projectKey = '' } = useParams();
  const settings = useProjectSettings(projectKey);
  return (
    <div className="mx-auto flex w-full max-w-[720px] flex-col gap-6 px-6 py-8">
      <Link
        to={`/p/${projectKey}`}
        className="inline-flex items-center gap-1 text-[13px] text-ink-muted no-underline hover:text-ink"
      >
        <ArrowLeft size={14} /> Zurück zum Board
      </Link>
      <h1 className="title m-0">Projekteinstellungen</h1>
      {settings.isPending ? (
        <div className="flex flex-col gap-3">
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-8 w-2/3" />
          <Skeleton className="h-40 w-full" />
        </div>
      ) : settings.isError ? (
        <ErrorState message={(settings.error as Error).message} onRetry={() => void settings.refetch()} />
      ) : (
        <SettingsForm settings={settings.data} />
      )}
    </div>
  );
}
