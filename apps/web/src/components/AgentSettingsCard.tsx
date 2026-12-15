import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { SETTINGS_ROLES, type AgentSettings, type SettingsRole, type UpdateAgentSettings } from '@ab/shared';
import { boardApi, useAgentSettings } from '../api/board';
import { ApiError } from '../api/client';
import { Button, ErrorState, Field, Input, Skeleton } from '../ui/components';
import { toast } from '../ui/toast';

const ROLE_LABEL: Record<SettingsRole, string> = {
  orchestrator: 'Orchestrator',
  consultant: 'Consultant',
  developer: 'Entwickler',
  reviewer: 'Reviewer',
  designer: 'Designer',
};
const selectClass = 'h-8 rounded-md border border-control-border bg-surface px-2 text-[14px] text-ink';

function AgentSettingsForm({ projectKey, initial }: { projectKey: string; initial: AgentSettings }) {
  const qc = useQueryClient();
  const [draft, setDraft] = useState<AgentSettings>(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const patch = (role: SettingsRole, next: Partial<AgentSettings['roles'][SettingsRole]>) =>
    setDraft((d) => ({ ...d, roles: { ...d.roles, [role]: { ...d.roles[role], ...next } } }));

  const save = async () => {
    setBusy(true);
    setError(undefined);
    // HIVE-143: the orchestrator has no trigger column, never send one
    const roles: UpdateAgentSettings['roles'] = { ...draft.roles };
    const { triggerColumn: _omit, ...orchestrator } = draft.roles.orchestrator;
    roles.orchestrator = orchestrator;
    const body: UpdateAgentSettings = { roles };
    try {
      const saved = await boardApi.updateAgentSettings(projectKey, body);
      qc.setQueryData(['agent-settings', projectKey], saved);
      setDraft(saved);
      toast.success('Agenten gespeichert');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Server nicht erreichbar');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      {SETTINGS_ROLES.map((role) => {
        const r = draft.roles[role];
        const label = ROLE_LABEL[role];
        return (
          <fieldset key={role} className="m-0 flex flex-col gap-3 rounded-md border border-line p-3">
            <legend className="px-1 text-[13px] font-medium text-ink">{label}</legend>
            <label className="flex items-center gap-[10px]">
              <input
                type="checkbox"
                aria-label={`${label} aktiv`}
                checked={r.enabled}
                onChange={(e) => patch(role, { enabled: e.target.checked })}
                className="h-4 w-4 accent-accent"
              />
              <span>
                Aktiv <span className="text-ink-muted">· ausgeschaltet startet die Rolle keine Läufe</span>
              </span>
            </label>
            <div className="grid grid-cols-2 gap-3">
              {role !== 'orchestrator' && (
                <Field label="Startet in Spalte">
                  <select
                    aria-label={`Startet in Spalte ${label}`}
                    value={r.triggerColumn ?? ''}
                    onChange={(e) => patch(role, { triggerColumn: e.target.value || null })}
                    className={selectClass}
                  >
                    <option value="">Keine Spalte</option>
                    {draft.columns.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </Field>
              )}
              {(role === 'orchestrator' || role === 'consultant') && (
                <Field label="Läuft auf">
                  <select
                    aria-label={`Läuft auf ${label}`}
                    value={r.runLocation}
                    onChange={(e) => patch(role, { runLocation: e.target.value === 'server' ? 'server' : 'local' })}
                    className={selectClass}
                  >
                    <option value="local">Rechner des Projekts</option>
                    <option value="server">Server</option>
                  </select>
                </Field>
              )}
              <Field label="Max. Schritte">
                <Input
                  aria-label={`Max. Schritte ${label}`}
                  type="number"
                  min={1}
                  max={500}
                  value={r.maxTurns}
                  onChange={(e) => patch(role, { maxTurns: Number(e.target.value) })}
                />
              </Field>
              <Field label="Token je Ticket" hint="0 = kein Limit">
                <Input
                  aria-label={`Token je Ticket ${label}`}
                  type="number"
                  min={0}
                  value={r.maxTokensPerTicket}
                  onChange={(e) => patch(role, { maxTokensPerTicket: Number(e.target.value) })}
                />
              </Field>
            </div>
          </fieldset>
        );
      })}
      {error && <p className="m-0 text-[12px] text-error">{error}</p>}
      <Button type="button" variant="primary" loading={busy} onClick={() => void save()} className="self-start">
        Agenten speichern
      </Button>
    </div>
  );
}

/** HIVE-91: switch, trigger column, location and limits per agent role. */
export function AgentSettingsCard({ projectKey }: { projectKey: string }) {
  const q = useAgentSettings(projectKey);
  return (
    <section className="flex flex-col gap-3 border-t border-line pt-6" aria-labelledby="agent-settings-title">
      <h2 id="agent-settings-title" className="m-0 text-[15px] font-semibold text-ink">
        Agenten
      </h2>
      <p className="m-0 text-[13px] text-ink-muted">
        Ausgeschaltete Rollen starten keine neuen Läufe. Die Spalte startet die Rolle, sobald ein Ticket sie betritt.
      </p>
      {q.isPending ? (
        <Skeleton className="h-32 w-full" />
      ) : q.isError ? (
        <ErrorState message={(q.error as Error).message} onRetry={() => void q.refetch()} />
      ) : (
        <AgentSettingsForm projectKey={projectKey} initial={q.data} />
      )}
    </section>
  );
}
