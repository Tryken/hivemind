import { useEffect, useRef, useState, type FormEvent, type MutableRefObject, type ReactNode } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import {
  ArchiveAfterDaysSchema,
  SetClaudeTokenInputSchema,
  UpdateProjectInputSchema,
  type ClaudeTokenStatus,
  type ProjectSettings,
  type UpdateProjectInput,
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
import { AgentColumnsCard } from '../components/AgentColumnsCard';
import { serverTokenApi, useServerToken, useSetTokenStatus } from '../api/server-token';
import { GithubSection } from './GithubSection';
import { SETTINGS_SECTIONS, isSettingsSection, type SettingsSectionId } from './settings-sections';

const selectClass = 'h-8 rounded-md border border-control-border bg-surface px-2 text-[14px] text-ink';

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
  if (board.isPending) return <Skeleton className="h-16 w-full" />;
  if (board.isError) return <ErrorState message={(board.error as Error).message} onRetry={() => void board.refetch()} />;
  if (!cols.length)
    return <p className="m-0 text-[13px] text-ink-muted">Noch keine Spalte mit Agent-Rolle. Priorität und Limit gibt es erst dann.</p>;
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
      hint="Höhere Zahl startet zuerst. Standard: je weiter rechts, desto wichtiger (Review vor Bereit vor Neu). Wird beim Verlassen des Felds gespeichert."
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

/** Dirty state of the open section plus the save handler of its form (for "Speichern und wechseln"). */
export interface SectionGuard {
  dirty: boolean;
  setDirty: (v: boolean) => void;
  saveRef: MutableRefObject<(() => Promise<boolean>) | null>;
}

const Warning = ({ children }: { children: ReactNode }) => (
  <p role="status" className="m-0 rounded-md border border-line bg-surface px-3 py-2 text-[13px] text-warning">
    {children}
  </p>
);

/** One form per section: only its own fields are sent (the API takes partial updates). Fixed bar at the bottom. */
function SectionForm({
  settings,
  pick,
  guard,
  children,
}: {
  settings: ProjectSettings;
  pick: (f: FormData) => UpdateProjectInput;
  guard: SectionGuard;
  children: ReactNode;
}) {
  const qc = useQueryClient();
  const formRef = useRef<HTMLFormElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const save = async (): Promise<boolean> => {
    if (!formRef.current) return false;
    const parsed = UpdateProjectInputSchema.safeParse(pick(new FormData(formRef.current)));
    if (!parsed.success) {
      setError(parsed.error.issues.map((i) => `${String(i.path[0])}: ${i.message}`).join(', '));
      return false;
    }
    setBusy(true);
    setError(undefined);
    try {
      await boardApi.updateProject(settings.key, parsed.data);
      await qc.invalidateQueries({ queryKey: keys.settings(settings.key) });
      guard.setDirty(false);
      toast.success('Einstellungen gespeichert');
      return true;
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Server nicht erreichbar');
      return false;
    } finally {
      setBusy(false);
    }
  };
  guard.saveRef.current = save;

  return (
    <form
      ref={formRef}
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
      onChange={() => guard.setDirty(true)}
      onReset={() => {
        guard.setDirty(false);
        setError(undefined);
      }}
      className="flex flex-col gap-5"
      noValidate
    >
      {children}
      <div
        className="sticky bottom-0 -mx-1 flex flex-wrap items-center gap-3 border-t border-line bg-surface px-1 py-3"
        role="group"
        aria-label="Änderungen dieses Abschnitts"
      >
        <Button type="submit" variant="primary" loading={busy}>
          Speichern
        </Button>
        <Button type="reset" disabled={!guard.dirty || busy}>
          Verwerfen
        </Button>
        {guard.dirty && (
          <span role="status" className="text-[13px] text-ink-muted">
            Ungespeicherte Änderungen
          </span>
        )}
        {error && (
          <span role="alert" className="text-[12px] text-error">
            {error}
          </span>
        )}
      </div>
    </form>
  );
}

function AllgemeinSection({ settings, guard }: { settings: ProjectSettings; guard: SectionGuard }) {
  const globalDays = useGlobalSettings().data?.archiveAfterDays;
  return (
    <>
      <SectionForm
        settings={settings}
        guard={guard}
        pick={(f) => ({
          name: String(f.get('name')),
          paused: f.get('paused') === 'on',
          projectDoc: String(f.get('projectDoc')),
          archiveAfterDays: String(f.get('archiveAfterDays')).trim() ? Number(f.get('archiveAfterDays')) : null,
        })}
      >
        <Field label="Projektname" hint="So heißt das Projekt in der Seitenleiste und auf dem Board.">
          <Input name="name" defaultValue={settings.name} />
        </Field>
        <label className="flex items-center gap-[10px]">
          <input name="paused" type="checkbox" defaultChecked={settings.paused} className="h-4 w-4 accent-accent" />
          <span>
            Projekt pausieren <span className="text-ink-muted">· Agenten starten keine neuen Tickets</span>
          </span>
        </label>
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
        <Field
          label="Projektdokument (Markdown)"
          hint="Ziel, Architektur, wichtige Entscheidungen. Jeder Agent bekommt es mit, also kurz halten."
        >
          <Textarea name="projectDoc" rows={14} defaultValue={settings.projectDoc} className="mono" />
        </Field>
      </SectionForm>
      <GlobalArchiveSetting />
    </>
  );
}

function OrdnerSection({ settings, guard }: { settings: ProjectSettings; guard: SectionGuard }) {
  const machines = useMachines();
  const choices = (machines.data ?? []).filter((m) => !m.revokedAt || m.id === settings.machineId);
  const hasToken = useServerToken().data?.present === true;
  return (
    <>
      <SectionForm
        settings={settings}
        guard={guard}
        pick={(f) => ({
          machineId: String(f.get('machineId') ?? '') || null,
          repoPath: String(f.get('repoPath')).trim() || null,
          runLocation: String(f.get('runLocation') ?? 'local') as 'local' | 'server',
        })}
      >
        <Field label="Rechner" hint="Hier laufen die Entwickler-Agenten dieses Projekts.">
          <select
            key={machines.data ? 'loaded' : 'loading'}
            name="machineId"
            defaultValue={settings.machineId ?? ''}
            className={selectClass}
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
          <select name="runLocation" defaultValue={settings.runLocation} className={selectClass}>
            <option value="local">Rechner des Projekts</option>
            <option value="server" disabled={!hasToken}>
              Server
            </option>
          </select>
        </Field>
      </SectionForm>
      <ServerTokenCard />
    </>
  );
}

function AgentenSection({ settings, guard }: { settings: ProjectSettings; guard: SectionGuard }) {
  const [vals, setVals] = useState({ min: '', max: '' });
  const zero = vals.min.trim() === '0' || vals.max.trim() === '0';
  return (
    <>
      <div>
        <SectionForm
          settings={settings}
          guard={guard}
          pick={(f) => ({
            minParallelAgents: Number(f.get('minParallelAgents')),
            maxParallelAgents: Number(f.get('maxParallelAgents')),
          })}
        >
          <div className="grid grid-cols-2 gap-4">
            <Field label="Min" hint="1 bis Max">
              <Input
                name="minParallelAgents"
                type="number"
                min={1}
                max={8}
                defaultValue={settings.minParallelAgents ?? settings.maxParallelAgents}
                onChange={(e) => setVals((v) => ({ ...v, min: e.target.value }))}
              />
            </Field>
            <Field label="Max" hint="bis 8">
              <Input
                name="maxParallelAgents"
                type="number"
                min={1}
                max={8}
                defaultValue={settings.maxParallelAgents}
                onChange={(e) => setVals((v) => ({ ...v, max: e.target.value }))}
              />
            </Field>
          </div>
          {zero && <Warning>Mit 0 Agenten startet nichts. Zum Anhalten nutze lieber „Projekt pausieren“ unter Allgemein.</Warning>}
        </SectionForm>
      </div>
      <AgentCountControl project={settings} />
      <AgentConfigCard view={settings.agentConfig} />
      <AgentSettingsCard projectKey={settings.key} />
      <AgentColumnsCard projectKey={settings.key} />
      <ModelSettingsCard projectKey={settings.key} />
    </>
  );
}

function BudgetSection({ settings, guard }: { settings: ProjectSettings; guard: SectionGuard }) {
  const [zero, setZero] = useState(false);
  return (
    <>
      <SectionForm
        settings={settings}
        guard={guard}
        pick={(f) => ({
          dailyTokenBudget: String(f.get('dailyTokenBudget')).trim() ? Number(f.get('dailyTokenBudget')) : null,
          reserveReviewSlot: f.get('reserveReviewSlot') === 'on',
          orchestratorApproval: f.get('orchestratorApproval') === 'on',
        })}
      >
        <Field
          label="Tagesbudget (Tokens)"
          hint="Optional. Mit Budget und Min unter Max passt sich die Agentenzahl dem Verbrauch an; leer = immer Max."
        >
          <Input
            name="dailyTokenBudget"
            type="number"
            min={10000}
            defaultValue={settings.dailyTokenBudget ?? ''}
            onChange={(e) => setZero(e.target.value.trim() !== '' && Number(e.target.value) === 0)}
          />
        </Field>
        {zero && <Warning>Ein Budget von 0 ist nicht erlaubt (mindestens 10.000). Lass das Feld leer, wenn es kein Budget geben soll.</Warning>}
        <label className="flex items-center gap-[10px]">
          <input
            name="reserveReviewSlot"
            type="checkbox"
            defaultChecked={settings.reserveReviewSlot ?? false}
            className="h-4 w-4 accent-accent"
          />
          <span>
            Platz für Reviews freihalten{' '}
            <span className="text-ink-muted">· ab 2 Agenten, andere Rollen nutzen höchstens einen Platz weniger</span>
          </span>
        </label>
        <label className="flex items-center gap-[10px]">
          <input
            name="orchestratorApproval"
            type="checkbox"
            defaultChecked={settings.orchestratorApproval ?? true}
            className="h-4 w-4 accent-accent"
          />
          <span>
            Orchestrator-Freigabe{' '}
            <span className="text-ink-muted">
              · harmlose Befehle gibt der Orchestrator „Nur dieses Mal“ selbst frei, riskante fragen dich weiter
            </span>
          </span>
        </label>
      </SectionForm>
      <QueuePriorityFields projectKey={settings.key} />
    </>
  );
}

/** Rebuild of the docs graph from finished tickets and repo docs. */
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
      {s?.repo.source && (
        <p aria-label="Stand der Repo-Doku" className={`m-0 text-[13px] ${s.repo.source === 'machine' ? 'text-warning' : 'text-ink-muted'}`}>
          Stand: {s.repo.ref ?? 'Basis'}
          {s.repo.commit ? ` · ${s.repo.commit.slice(0, 7)}` : ''} · Quelle {s.repo.source === 'github' ? 'GitHub' : 'Rechner'}
          {s.repo.source === 'machine' && s.repo.fallbackReason ? ` (${s.repo.fallbackReason})` : ''}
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

/** Sections that need the project settings load them separately; "design" works without them. */
function SectionBody({ id, projectKey, guard }: { id: SettingsSectionId; projectKey: string; guard: SectionGuard }) {
  const settings = useProjectSettings(projectKey);
  if (id === 'design') return <RebuildDocsCard project={projectKey} />;
  if (settings.isPending)
    return (
      <div className="flex flex-col gap-3" aria-busy="true">
        <Skeleton className="h-8 w-full" />
        <Skeleton className="h-8 w-2/3" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  if (settings.isError)
    return <ErrorState message={(settings.error as Error).message} onRetry={() => void settings.refetch()} />;
  const props = { settings: settings.data, guard };
  if (id === 'allgemein') return <AllgemeinSection {...props} />;
  if (id === 'ordner') return <OrdnerSection {...props} />;
  if (id === 'github') return <GithubSection {...props} />;
  if (id === 'agenten') return <AgentenSection {...props} />;
  return <BudgetSection {...props} />;
}

/** Dialog when leaving a section with unsaved changes. Esc keeps editing. */
function LeaveDialog({
  busy,
  onStay,
  onDiscard,
  onSave,
}: {
  busy: boolean;
  onStay: () => void;
  onDiscard: () => void;
  onSave: () => void;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="leave-title"
        onKeyDown={(e) => e.key === 'Escape' && onStay()}
        className="flex w-full max-w-[420px] flex-col gap-4 rounded-lg border border-line bg-surface p-5"
      >
        <h2 id="leave-title" className="m-0 text-[15px] font-semibold text-ink">
          Ungespeicherte Änderungen
        </h2>
        <p className="m-0 text-[13px] text-ink-muted">Dieser Abschnitt hat Änderungen, die noch nicht gespeichert sind.</p>
        <div className="flex flex-wrap gap-2">
          <Button autoFocus onClick={onStay}>
            Weiter bearbeiten
          </Button>
          <Button variant="danger" onClick={onDiscard} disabled={busy}>
            Verwerfen
          </Button>
          <Button variant="primary" onClick={onSave} loading={busy}>
            Speichern und wechseln
          </Button>
        </div>
      </div>
    </div>
  );
}

export function ProjectSettingsPage() {
  const { projectKey = '', section } = useParams();
  const navigate = useNavigate();
  const [dirty, setDirty] = useState(false);
  const [pending, setPending] = useState<string>();
  const [leaving, setLeaving] = useState(false);
  const saveRef = useRef<(() => Promise<boolean>) | null>(null);
  const base = `/p/${projectKey}/settings`;

  useEffect(() => setDirty(false), [section]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  if (!isSettingsSection(section)) return <Navigate to={`${base}/allgemein`} replace />;

  const go = (to: string) => {
    setDirty(false);
    setPending(undefined);
    navigate(to);
  };
  const guard: SectionGuard = { dirty, setDirty, saveRef };

  return (
    <div className="mx-auto flex w-full min-w-0 max-w-[960px] flex-col gap-6 px-4 py-8 sm:px-6">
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
      <div className="flex flex-col gap-6 md:flex-row md:items-start">
        <nav aria-label="Abschnitte der Einstellungen" className="min-w-0 md:w-[200px] md:shrink-0">
          {/* HIVE-264: auf dem Handy scrollt die Leiste seitlich, der Verlauf am rechten Rand zeigt das an */}
          <ul
            data-testid="settings-tabs"
            className="m-0 flex list-none gap-1 overflow-x-auto p-0 pr-8 [mask-image:linear-gradient(to_right,black_calc(100%-2rem),transparent)] md:flex-col md:pr-0 md:[mask-image:none]"
          >
            {SETTINGS_SECTIONS.map((s) => {
              const to = `${base}/${s.id}`;
              const active = s.id === section;
              return (
                <li key={s.id}>
                  <Link
                    to={to}
                    aria-current={active ? 'page' : undefined}
                    onClick={(e) => {
                      if (active || !dirty) return;
                      e.preventDefault();
                      setPending(to);
                    }}
                    className={`flex h-8 items-center whitespace-nowrap rounded-md px-3 text-[14px] no-underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent ${
                      active ? 'bg-surface-sunken font-semibold text-ink' : 'text-ink-muted hover:text-ink'
                    }`}
                  >
                    {s.label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
        <div className="flex min-w-0 max-w-[720px] flex-1 flex-col gap-5">
          <h2 className="m-0 text-[17px] font-semibold text-ink">{SETTINGS_SECTIONS.find((s) => s.id === section)!.label}</h2>
          <SectionBody key={section} id={section} projectKey={projectKey} guard={guard} />
        </div>
      </div>
      {pending && (
        <LeaveDialog
          busy={leaving}
          onStay={() => setPending(undefined)}
          onDiscard={() => go(pending)}
          onSave={() => {
            setLeaving(true);
            void (saveRef.current?.() ?? Promise.resolve(false)).then((ok) => {
              setLeaving(false);
              if (ok) go(pending);
              else setPending(undefined);
            });
          }}
        />
      )}
    </div>
  );
}
