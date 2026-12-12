import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Plus, X } from 'lucide-react';
import { ModelSettingsSchema, STORY_POINTS, type ModelSettings } from '@ab/shared';
import { boardApi, useModelSettings } from '../api/board';
import { Button, ErrorState, Field, Input, Skeleton } from '../ui/components';
import { toast } from '../ui/toast';

type Role = keyof ModelSettings;
const ROLES: { role: Role; label: string }[] = [
  { role: 'consultant', label: 'Consultant' },
  { role: 'developer', label: 'Entwickler' },
  { role: 'reviewer', label: 'Reviewer' },
  { role: 'designer', label: 'Designer' },
];

function ModelForm({ projectKey, initial }: { projectKey: string; initial: ModelSettings }) {
  const qc = useQueryClient();
  const [draft, setDraft] = useState<ModelSettings>(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const patch = (role: Role, next: Partial<ModelSettings[Role]>) =>
    setDraft((d) => ({ ...d, [role]: { ...d[role], ...next } }));

  const addTier = (role: Role) => {
    const used = new Set(draft[role].modelTiers.map((t) => t.minPoints));
    const free = STORY_POINTS.find((p) => !used.has(p));
    if (free === undefined) return;
    patch(role, { modelTiers: [...draft[role].modelTiers, { minPoints: free, model: draft[role].model }] });
  };

  const save = async () => {
    const parsed = ModelSettingsSchema.safeParse(draft);
    if (!parsed.success) return setError(parsed.error.issues[0]?.message ?? 'Ungültige Eingabe');
    setBusy(true);
    setError(undefined);
    try {
      const saved = await boardApi.updateModelSettings(projectKey, parsed.data);
      qc.setQueryData(['model-settings', projectKey], saved);
      toast.success('Modelle gespeichert');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Server nicht erreichbar');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      {ROLES.map(({ role, label }) => {
        const tiers = draft[role].modelTiers;
        return (
          <fieldset key={role} className="m-0 flex flex-col gap-2 rounded-md border border-line p-3">
            <legend className="px-1 text-[13px] font-medium text-ink">{label}</legend>
            <Field label="Standardmodell">
              <Input
                aria-label={`Standardmodell ${label}`}
                value={draft[role].model}
                onChange={(e) => patch(role, { model: e.target.value })}
                className="mono"
              />
            </Field>
            {tiers.length === 0 ? (
              <p className="small m-0 text-ink-muted">Keine Stufen: immer das Standardmodell.</p>
            ) : (
              <ul className="m-0 flex list-none flex-col gap-2 p-0">
                {tiers.map((t, i) => (
                  <li key={i} className="flex items-center gap-2">
                    <span className="text-[13px] text-ink-muted">ab</span>
                    <select
                      aria-label={`Schwelle ${label} ${i + 1}`}
                      value={t.minPoints}
                      onChange={(e) =>
                        patch(role, {
                          modelTiers: tiers.map((x, j) => (j === i ? { ...x, minPoints: Number(e.target.value) } : x)),
                        })
                      }
                      className="h-8 rounded-md border border-control-border bg-surface px-2 text-[14px] text-ink"
                    >
                      {STORY_POINTS.map((p) => (
                        <option key={p} value={p}>
                          {p}
                        </option>
                      ))}
                    </select>
                    <span className="text-[13px] text-ink-muted">Punkten</span>
                    <Input
                      aria-label={`Modell Stufe ${label} ${i + 1}`}
                      value={t.model}
                      onChange={(e) =>
                        patch(role, {
                          modelTiers: tiers.map((x, j) => (j === i ? { ...x, model: e.target.value } : x)),
                        })
                      }
                      className="mono"
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      aria-label={`Stufe ${i + 1} von ${label} entfernen`}
                      icon={<X size={13} />}
                      onClick={() => patch(role, { modelTiers: tiers.filter((_, j) => j !== i) })}
                    />
                  </li>
                ))}
              </ul>
            )}
            <div>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                icon={<Plus size={13} />}
                disabled={tiers.length >= STORY_POINTS.length}
                onClick={() => addTier(role)}
              >
                Stufe hinzufügen
              </Button>
            </div>
          </fieldset>
        );
      })}
      {error && (
        <p role="alert" className="m-0 text-[12px] text-error">
          {error}
        </p>
      )}
      <Button type="button" variant="primary" loading={busy} className="self-start" onClick={() => void save()}>
        Modelle speichern
      </Button>
    </div>
  );
}

/** HIVE-29: default model and story point tiers per role. Tickets without points use the default. */
export function ModelSettingsCard({ projectKey }: { projectKey: string }) {
  const q = useModelSettings(projectKey);
  return (
    <section className="flex flex-col gap-3 border-t border-line pt-6" aria-labelledby="model-settings-title">
      <h2 id="model-settings-title" className="m-0 text-[15px] font-semibold text-ink">
        Modelle nach Storypunkten
      </h2>
      <p className="m-0 text-[13px] text-ink-muted">
        Ab der Schwelle nimmt der Lauf das stärkere Modell. Tickets ohne Storypunkte nutzen das Standardmodell. Die
        Wahl gilt beim Einreihen; ein wartender Lauf behält sein Modell.
      </p>
      {q.isPending ? (
        <Skeleton className="h-32 w-full" />
      ) : q.isError ? (
        <ErrorState message={(q.error as Error).message} onRetry={() => void q.refetch()} />
      ) : (
        <ModelForm projectKey={projectKey} initial={q.data} />
      )}
    </section>
  );
}
