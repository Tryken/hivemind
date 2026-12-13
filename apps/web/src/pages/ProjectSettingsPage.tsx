import { useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import {
  ArchiveAfterDaysSchema,
  SetClaudeTokenInputSchema,
  UpdateProjectInputSchema,
  type ClaudeTokenStatus,
  type ProjectSettings,
} from '@ab/shared';
import { boardApi, keys, useBoard, useGlobalSettings, useProjectSettings } from '../api/board';
import { AgentConfigCard } from '../components/AgentConfigCard';
import { useMachines } from '../api/machines';
import { useRebuildState, useStartRebuild } from '../api/docs';
import { ApiError } from '../api/client';
import { Button, ErrorState, Field, Input, Skeleton, Textarea } from '../ui/components';
import { toast } from '../ui/toast';
import { AgentCountControl } from '../components/AgentCountControl';
import { ModelSettingsCard } from '../components/ModelSettingsCard';
import { AgentSettingsCard } from '../components/AgentSettingsCard';
import { serverTokenApi, useServerToken, useSetTokenStatus } from '../api/server-token';

/** F-16: write-only Claude token for server runs. Shows only "stored yes/no" and when. */
function ServerTokenCard() {
  const status = useServerToken();
  const setStatus = useSetTokenStatus();
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const run = async (fn: () => Promise<ClaudeTokenStatus>, done: string) => {
    setBusy(true);
    setError(undefined);
    try {
      setStatus(await fn());
      setValue('');
      toast.success(done);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Server nicht erreichbar');
    } finally {
      setBusy(false);
    }
  };

  const save = (e: FormEvent) => {
    e.preventDefault();
    const parsed = SetClaudeTokenInputSchema.safeParse({ token: value });
    if (!parsed.success) return setError(parsed.error.issues[0]!.message);
    void run(() => serverTokenApi.set(parsed.data.token), 'Token gespeichert');
  };

  return (
    <section className="flex flex-col gap-3 border-t border-line pt-6" aria-labelledby="server-token-title">
      <h2 id="server-token-title" className="m-0 text-[15px] font-semibold text-ink">
        Claude-Token für den Server
      </h2>
      {status.isPending ? (
        <Skeleton className="h-8 w-2/3" />
      ) : status.isError ? (
        <ErrorState message={(status.error as Error).message} onRetry={() => void status.refetch()} />
      ) : (
        <>
          <p className="m-0 text-[13px] text-ink-muted" data-testid="token-status">
            {status.data.present
              ? `Token vorhanden · gespeichert am ${new Date(status.data.updatedAt!).toLocaleString('de-DE')}`
              : 'Noch kein Token hinterlegt. Erzeuge ihn mit „claude setup-token“ und füge ihn hier ein.'}
          </p>
          <form onSubmit={save} className="flex flex-col gap-3" noValidate>
            <Field
              label={status.data.present ? 'Neuer Token' : 'Token'}
              hint="Wird verschlüsselt gespeichert und nie wieder angezeigt."
              error={error}
            >
              <Input
                name="token"
                type="password"
                autoComplete="off"
                value={value}
                onChange={(e) => setValue(e.target.value)}
                className="mono"
              />
            </Field>
            <div className="flex gap-2">
              <Button type="submit" variant="primary" loading={busy}>
                {status.data.present ? 'Token ersetzen' : 'Token speichern'}
              </Button>
              {status.data.present && (
                <Button
                  variant="danger"
                  disabled={busy}
                  onClick={() => void run(serverTokenApi.clear, 'Token gelöscht')}
                >
                  Token löschen
                </Button>
              )}
            </div>
          </form>
        </>
      )}
    </section>
  );
}

/** HIVE-3: global default for all projects; saved on its own, since it is not part of the project form. */
function GlobalArchiveSetting() {
  const qc = useQueryClient();
  const global = useGlobalSettings();
  const [busy, setBusy] = useState(false);
  const save = async (value: string) => {
    const parsed = ArchiveAfterDaysSchema.safeParse(Number(value));
    if (!parsed.success) return toast.error('Ungültiger Wert', parsed.error.issues[0]?.message);
    setBusy(true);
    try {
      qc.setQueryData(keys.globalSettings, await boardApi.updateGlobalSettings({ archiveAfterDays: parsed.data }));
      toast.success('Globalen Wert gespeichert');
    } catch (err) {
      toast.error('Speichern fehlgeschlagen', err instanceof Error ? err.message : undefined);
    } finally {
      setBusy(false);
    }
  };
  if (global.isPending) return <Skeleton className="h-8 w-1/2" />;
  if (global.isError) return <ErrorState message={(global.error as Error).message} onRetry={() => void global.refetch()} />;
  return (
    <Field label="Globaler Standard für alle Projekte (Tage)" hint="Standard ist 14. Gilt, wenn ein Projekt keinen eigenen Wert hat.">
      <div className="flex items-center gap-2">
        <Input
          key={global.data.archiveAfterDays}
          aria-label="Globaler Archiv-Standard"
          type="number"
          min={1}
          step={1}
          defaultValue={global.data.archiveAfterDays}
          onBlur={(e) => {
            if (e.currentTarget.value !== String(global.data.archiveAfterDays)) void save(e.currentTarget.value);
          }}
          disabled={busy}
        />
      </div>
    </Field>
  );
}

/** HIVE-76: queue rank per agent column; higher starts first. Saved on leaving the field. */
function QueuePriorityFields({ projectKey }: { projectKey: string }) {
  const qc = useQueryClient();
  const board = useBoard(projectKey);
  const cols = (board.data?.columns ?? []).filter((c) => c.triggerRole);
  if (!cols.length) return null;
  const save = async (id: string, value: string) => {
    const n = Number(value);
    if (!Number.isInteger(n) || n < 0 || n > 1000) return toast.error('Ungültiger Wert', 'Gib eine ganze Zahl von 0 bis 1000 ein');
    try {
      await boardApi.updateColumn(id, { queuePriority: n });
      await qc.invalidateQueries({ queryKey: keys.board(projectKey) });
      toast.success('Priorität gespeichert');
    } catch (err) {
      toast.error('Speichern fehlgeschlagen', err instanceof Error ? err.message : undefined);
    }
  };
  return (
    <Field
      label="Warteschlange: Priorität je Spalte"
      hint="Höhere Zahl startet zuerst. Standard: je weiter rechts, desto wichtiger (Review vor Bereit vor Neu)."
    >
      <div className="flex flex-col gap-2">
        {cols.map((c) => (
          <label key={c.id} className="flex items-center gap-3">
            <span className="w-40">{c.name}</span>
            <Input
              aria-label={`Priorität ${c.name}`}
              type="number"
              min={0}
              max={1000}
              step={1}
              defaultValue={c.queuePriority}
              onBlur={(e) => {
                if (e.currentTarget.value !== String(c.queuePriority)) void save(c.id, e.currentTarget.value);
              }}
              className="w-24"
            />
            <span className="text-ink-muted">Limit</span>
            <Input
              aria-label={`Limit ${c.name}`}
              type="number"
              min={1}
              max={8}
              step={1}
              placeholder="–"
              defaultValue={c.agentLimit ?? ''}
              onBlur={(e) => {
                const v = e.currentTarget.value.trim();
                const n = v === '' ? null : Number(v);
                if (n !== null && (!Number.isInteger(n) || n < 1 || n > 8)) return toast.error('Ungültiger Wert', 'Gib 1 bis 8 ein oder lass das Feld leer');
                if (n !== c.agentLimit) void boardApi.updateColumn(c.id, { agentLimit: n }).then(() => qc.invalidateQueries({ queryKey: keys.board(projectKey) }));
              }}
              className="w-20"
            />
          </label>
        ))}
      </div>
    </Field>
  );
}

function SettingsForm({ settings }: { settings: ProjectSettings }) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const machines = useMachines();
  const globalDays = useGlobalSettings().data?.archiveAfterDays;
  const choices = (machines.data ?? []).filter((m) => !m.revokedAt || m.id === settings.machineId);
  const token = useServerToken();
  const hasToken = token.data?.present === true;

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const parsed = UpdateProjectInputSchema.safeParse({
      name: String(f.get('name')),
      machineId: String(f.get('machineId') ?? '') || null,
      repoPath: String(f.get('repoPath')).trim() || null,
      maxParallelAgents: Number(f.get('maxParallelAgents')),
      minParallelAgents: Number(f.get('minParallelAgents')),
      dailyTokenBudget: String(f.get('dailyTokenBudget')).trim() ? Number(f.get('dailyTokenBudget')) : null,
      runLocation: String(f.get('runLocation') ?? 'local'),
      paused: f.get('paused') === 'on',
      reserveReviewSlot: f.get('reserveReviewSlot') === 'on',
      projectDoc: String(f.get('projectDoc')),
      archiveAfterDays: String(f.get('archiveAfterDays')).trim() ? Number(f.get('archiveAfterDays')) : null,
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
      <div className="grid grid-cols-[1fr_120px_120px] gap-4">
        <Field label="Projektname">
          <Input name="name" defaultValue={settings.name} />
        </Field>
        <Field label="Min" hint="1 bis Max">
          <Input
            name="minParallelAgents"
            type="number"
            min={1}
            max={8}
            defaultValue={settings.minParallelAgents ?? settings.maxParallelAgents}
          />
        </Field>
        <Field label="Max" hint="bis 8">
          <Input name="maxParallelAgents" type="number" min={1} max={8} defaultValue={settings.maxParallelAgents} />
        </Field>
      </div>
      <Field
        label="Tagesbudget (Tokens)"
        hint="Optional. Mit Budget und Min unter Max passt sich die Agentenzahl dem Verbrauch an; leer = immer Max."
      >
        <Input name="dailyTokenBudget" type="number" min={10000} defaultValue={settings.dailyTokenBudget ?? ''} />
      </Field>
      <AgentCountControl project={settings} />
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
      <Field
        label="Orchestrator und Consultant laufen auf"
        hint={
          hasToken
            ? 'Entwickler-Agenten laufen immer auf dem Rechner.'
            : 'Server ist erst wählbar, wenn unten ein Claude-Token hinterlegt ist.'
        }
      >
        <select
          name="runLocation"
          defaultValue={settings.runLocation}
          className="h-8 rounded-md border border-control-border bg-surface px-2 text-[14px] text-ink"
        >
          <option value="local">Rechner des Projekts</option>
          <option value="server" disabled={!hasToken}>
            Server
          </option>
        </select>
      </Field>
      <label className="flex items-center gap-[10px]">
        <input name="paused" type="checkbox" defaultChecked={settings.paused} className="h-4 w-4 accent-accent" />
        <span>
          Projekt pausieren <span className="text-ink-muted">· Agenten starten keine neuen Tickets</span>
        </span>
      </label>
      <label className="flex items-center gap-[10px]">
        <input
          name="reserveReviewSlot"
          type="checkbox"
          defaultChecked={settings.reserveReviewSlot ?? false}
          className="h-4 w-4 accent-accent"
        />
        <span>
          Platz für Reviews freihalten <span className="text-ink-muted">· ab 2 Agenten, andere Rollen nutzen höchstens einen Platz weniger</span>
        </span>
      </label>
      <QueuePriorityFields projectKey={settings.key} />
      <Field
        label="Archivieren nach (Tage)"
        hint={`Tickets in Fertig wandern nach so vielen Tagen ins Archiv. Leer = globaler Wert (aktuell ${globalDays ?? '…'} Tage).`}
      >
        <Input
          name="archiveAfterDays"
          type="number"
          min={1}
          step={1}
          placeholder={String(globalDays ?? '')}
          defaultValue={settings.archiveAfterDays ?? ''}
        />
      </Field>
      <GlobalArchiveSetting />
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

/** HIVE-58: one-off backfill of the ticket docs; shows progress while it runs. */
function RebuildDocsCard({ project }: { project: string }) {
  const state = useRebuildState(project);
  const start = useStartRebuild(project);
  const s = state.data;
  const running = s?.status === 'running' || start.isPending;
  return (
    <section className="flex flex-col gap-3 rounded-lg border border-line bg-surface p-5" aria-labelledby="rebuild-docs-title">
      <h2 id="rebuild-docs-title" className="m-0 text-[15px] font-semibold text-ink">
        Doku
      </h2>
      <p className="m-0 text-[13px] text-ink-muted">
        Baut die Doku aus allen Tickets in „Fertig“ und im Archiv sowie aus der Repo-Doku neu auf. Die Repo-Doku liest der Rechner des Projekts.
      </p>
      {running && (
        <p role="status" className="m-0 text-[13px]">
          {s && s.total > 0 ? `${s.done} von ${s.total} Tickets verarbeitet` : 'Lauf startet'}
        </p>
      )}
      {s?.repo.status === 'waiting' && (
        <p role="status" className="m-0 text-[13px]">
          Wartet auf den Rechner: Er ist offline, die Repo-Doku folgt, sobald er online ist.
        </p>
      )}
      {s?.repo.status === 'running' && (
        <p role="status" className="m-0 text-[13px]">
          {s.repo.done} von {s.repo.total} Dateien der Repo-Doku verarbeitet
        </p>
      )}
      {s?.status === 'done' && (
        <p className="m-0 text-[13px]">
          Fertig: {s.done} Tickets{s.repo.status === 'done' ? `, ${s.repo.total} Dateien Repo-Doku` : ''} verarbeitet
        </p>
      )}
      {(s?.status === 'failed' || start.isError) && (
        <p role="alert" className="m-0 text-[13px] text-danger">
          Der Aufbau ist fehlgeschlagen. Prüfe die Neo4j-Verbindung.
        </p>
      )}
      <div>
        <Button type="button" disabled={running} onClick={() => start.mutate()}>
          Doku neu aufbauen
        </Button>
      </div>
    </section>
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
      <div>
        <div className="small text-ink-muted">Hivemind</div>
        <h1 className="display m-0">Projekteinstellungen</h1>
      </div>
      {settings.isPending ? (
        <div className="flex flex-col gap-3">
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-8 w-2/3" />
          <Skeleton className="h-40 w-full" />
        </div>
      ) : settings.isError ? (
        <ErrorState message={(settings.error as Error).message} onRetry={() => void settings.refetch()} />
      ) : (
        <>
          <SettingsForm settings={settings.data} />
          <AgentConfigCard view={settings.data.agentConfig} />
          <AgentSettingsCard projectKey={projectKey} />
          <ModelSettingsCard projectKey={projectKey} />
          <ServerTokenCard />
          <RebuildDocsCard project={projectKey} />
        </>
      )}
    </div>
  );
}
