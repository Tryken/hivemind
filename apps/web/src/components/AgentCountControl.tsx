import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { agentCountLabel, type Project } from '@ab/shared';
import { boardApi, keys } from '../api/board';
import { ApiError } from '../api/client';
import { Button } from '../ui/components';
import { toast } from '../ui/toast';

/** HIVE-77: "3 von 1–8, gedrosselt: …" */
export function agentLabel(p: Project): string {
  return agentCountLabel({
    effective: p.effectiveAgents ?? p.maxParallelAgents,
    min: p.minParallelAgents ?? p.maxParallelAgents,
    max: p.maxParallelAgents,
    overridden: p.agentsOverridden ?? false,
    throttleReason: p.throttleReason ?? null,
  });
}

/** HIVE-77: shows the current agent count and lets you override it until the end of the day. */
export function AgentCountControl({ project }: { project: Project }) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const min = project.minParallelAgents ?? project.maxParallelAgents;
  const max = project.maxParallelAgents;
  const effective = project.effectiveAgents ?? max;

  const set = async (count: number | null) => {
    setBusy(true);
    try {
      await boardApi.setAgentOverride(project.key, count);
      await qc.invalidateQueries({ queryKey: keys.projects });
      await qc.invalidateQueries({ queryKey: keys.settings(project.key) });
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Server nicht erreichbar');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-2" aria-label={`Agentenzahl ${project.key}`}>
      <span className="small text-ink-muted">Agenten: {agentLabel(project)}</span>
      {min < max && (
        <>
          <Button size="sm" variant="ghost" disabled={busy || effective <= min} onClick={() => void set(effective - 1)}>
            Weniger
          </Button>
          <Button size="sm" variant="ghost" disabled={busy || effective >= max} onClick={() => void set(effective + 1)}>
            Mehr
          </Button>
          {project.agentsOverridden && (
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => void set(null)}>
              Übersteuerung aufheben
            </Button>
          )}
        </>
      )}
    </div>
  );
}
