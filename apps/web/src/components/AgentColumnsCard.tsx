import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { COLUMN_PROMPT_MAX, mayMoveTo, resolveGrant, type AgentColumn, type Column, type ProjectAgent } from '@ab/shared';
import { boardApi, useBoard, useProjectAgents } from '../api/board';
import { ApiError } from '../api/client';
import { Button, ErrorState, Skeleton, Textarea } from '../ui/components';
import { toast } from '../ui/toast';

type Draft = Record<string, AgentColumn[]>;

/** HIVE-214: whether the agent may move tickets into the column (shown only, comes from the agent rights). */
const mayMove = (agent: ProjectAgent['agent'], column: Column) =>
  mayMoveTo(resolveGrant(agent.builtinRole ?? ''), column.name);

function ColumnPicker({ agent, columns, value, onChange }: { agent: ProjectAgent['agent']; columns: Column[]; value: AgentColumn[]; onChange: (v: AgentColumn[]) => void }) {
  const [open, setOpen] = useState(false);
  const chosen = new Set(value.map((c) => c.columnId));
  const toggle = (c: Column) =>
    onChange(chosen.has(c.id) ? value.filter((v) => v.columnId !== c.id) : [...value, { columnId: c.id, prompt: '' }]);
  return (
    <div className="flex flex-col gap-1">
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`Spalten für ${agent.name}`}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}
        className="flex min-h-8 flex-wrap items-center gap-2 rounded-md border border-control-border bg-surface-sunken px-3 py-2 text-left text-[14px] text-ink"
      >
        {value.length === 0 && <span className="text-ink-muted">Keine Spalte gewählt</span>}
        {columns
          .filter((c) => chosen.has(c.id))
          .map((c) => (
            <span key={c.id} className="rounded-md bg-accent-soft px-2 text-[12px] font-semibold text-accent-text">
              {c.name}
              {mayMove(agent, c) ? ' ↗' : ''}
            </span>
          ))}
        <span className="ml-auto text-[12px] text-ink-muted">{value.length} gewählt {open ? '▴' : '▾'}</span>
      </button>
      <span className="text-[12px] text-ink-muted">↗ = darf Tickets in diese Spalte verschieben.</span>
      {value.length === 0 && (
        <p className="m-0 rounded-md bg-accent-soft px-3 py-2 text-[12px] text-accent-text">Ohne Spalte startet dieser Agent nie von selbst.</p>
      )}
      {open && (
        <div role="listbox" aria-multiselectable="true" aria-label="Spalten" className="flex flex-col gap-1 rounded-lg border border-line bg-surface-raised p-2">
          {columns.map((c) => {
            const on = chosen.has(c.id);
            const move = mayMove(agent, c);
            return (
              <div
                key={c.id}
                role="option"
                aria-selected={on}
                tabIndex={0}
                onClick={() => toggle(c)}
                onKeyDown={(e) => {
                  if (e.key === ' ' || e.key === 'Enter') {
                    e.preventDefault();
                    toggle(c);
                  }
                  if (e.key === 'Escape') setOpen(false);
                }}
                className="grid min-h-[44px] cursor-pointer grid-cols-[20px_1fr_auto] items-center gap-3 rounded-md px-3 py-2 text-[14px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent md:min-h-10"
              >
                <span aria-hidden className={`flex h-4 w-4 items-center justify-center rounded-sm border text-[11px] ${on ? 'border-accent bg-accent text-on-accent' : 'border-control-border'}`}>
                  {on ? '✓' : ''}
                </span>
                <span>{c.name}</span>
                <span className={`rounded-sm border px-2 text-[11px] ${move ? 'border-accent text-accent-text' : 'border-line text-ink-muted'}`}>
                  {move ? 'darf verschieben' : 'nur lesen'}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function AgentColumnsForm({ projectKey, agents, columns }: { projectKey: string; agents: ProjectAgent[]; columns: Column[] }) {
  const qc = useQueryClient();
  const initial = (list: ProjectAgent[]): Draft => Object.fromEntries(list.map((a) => [a.agent.id, a.columns]));
  const [saved, setSaved] = useState<Draft>(() => initial(agents));
  const [draft, setDraft] = useState<Draft>(saved);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);

  const setPrompt = (agentId: string, columnId: string, prompt: string) =>
    setDraft((d) => ({ ...d, [agentId]: d[agentId]!.map((c) => (c.columnId === columnId ? { ...c, prompt } : c)) }));

  const save = async () => {
    setBusy(true);
    setError(undefined);
    try {
      const changed = agents.filter((a) => JSON.stringify(draft[a.agent.id]) !== JSON.stringify(saved[a.agent.id]));
      const results = await Promise.all(changed.map((a) => boardApi.setAgentColumns(projectKey, a.agent.id, draft[a.agent.id]!)));
      const next = { ...draft };
      results.forEach((r) => (next[r.agent.id] = r.columns));
      setSaved(next);
      setDraft(next);
      void qc.invalidateQueries({ queryKey: ['project-agents', projectKey] });
      toast.success('Spalten gespeichert');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Speichern fehlgeschlagen. Deine Eingaben bleiben erhalten.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      {agents.map(({ agent }) => {
        const value = draft[agent.id] ?? [];
        return (
          <fieldset key={agent.id} disabled={busy} className="m-0 flex flex-col gap-4 rounded-lg border border-line bg-surface p-5">
            <legend className="px-1 text-[13px] font-semibold text-ink">{agent.name}</legend>
            <div className="flex flex-col gap-1">
              <span className="text-[13px] font-semibold">Arbeitet in Spalten</span>
              <ColumnPicker agent={agent} columns={columns} value={value} onChange={(v) => setDraft((d) => ({ ...d, [agent.id]: v }))} />
            </div>
            {columns
              .filter((c) => value.some((v) => v.columnId === c.id))
              .map((c) => {
                const prompt = value.find((v) => v.columnId === c.id)!.prompt;
                const label = `Spaltenprompt ${agent.name} · ${c.name}`;
                return (
                  <div key={c.id} className="flex flex-col gap-2 border-t border-line pt-4">
                    <div className="flex items-center justify-between gap-3">
                      <label htmlFor={`cp-${agent.id}-${c.id}`} className="text-[13px] font-semibold">
                        Spaltenprompt · {c.name}
                      </label>
                      <span className={`text-[12px] ${prompt.length > COLUMN_PROMPT_MAX ? 'text-error' : 'text-ink-muted'}`}>
                        {prompt.length} / {COLUMN_PROMPT_MAX}
                      </span>
                    </div>
                    <Textarea
                      id={`cp-${agent.id}-${c.id}`}
                      aria-label={label}
                      rows={4}
                      className="mono"
                      value={prompt}
                      placeholder="Leer: es gilt nur der Agentenprompt."
                      onChange={(e) => setPrompt(agent.id, c.id, e.target.value)}
                    />
                    {prompt.length > COLUMN_PROMPT_MAX && (
                      <span className="text-[12px] text-error">
                        Zu lang: {prompt.length} / {COLUMN_PROMPT_MAX} Zeichen.
                      </span>
                    )}
                  </div>
                );
              })}
            {(saved[agent.id] ?? []).some((s) => !value.some((v) => v.columnId === s.columnId) && s.prompt !== '') && (
              <p className="m-0 text-[12px] text-ink-muted">Der Text entfernter Spalten bleibt bis zum Speichern erhalten.</p>
            )}
          </fieldset>
        );
      })}
      {error && <p className="m-0 rounded-md bg-error-soft px-3 py-2 text-[12px] text-error">{error}</p>}
      <div className="flex items-center gap-3">
        <Button type="button" variant="primary" loading={busy} disabled={!dirty} onClick={() => void save()}>
          Spalten speichern
        </Button>
        <Button type="button" disabled={!dirty || busy} onClick={() => setDraft(saved)}>
          Verwerfen
        </Button>
        {dirty && <span className="text-[13px] text-accent-text">Ungespeicherte Änderungen</span>}
      </div>
    </div>
  );
}

/** HIVE-214: assign agents to board columns and keep a column prompt per column. */
export function AgentColumnsCard({ projectKey }: { projectKey: string }) {
  const agents = useProjectAgents(projectKey);
  const board = useBoard(projectKey);
  const err = agents.isError ? agents : board.isError ? board : null;
  const columns = (board.data?.columns ?? []).filter((c) => c.kind !== 'backlog');
  return (
    <section className="flex flex-col gap-3 border-t border-line pt-6" aria-labelledby="agent-columns-title">
      <h2 id="agent-columns-title" className="m-0 text-[15px] font-semibold text-ink">
        Agenten und Spalten
      </h2>
      <p className="m-0 text-[13px] text-ink-muted">Wähle, in welchen Spalten ein Agent arbeitet, und gib je Spalte einen eigenen Prompt mit.</p>
      {!agents.data || !board.data ? (
        err ? (
          <ErrorState
            message={`Agenten konnten nicht geladen werden: ${(err.error as Error).message}`}
            onRetry={() => void err.refetch()}
          />
        ) : (
          <Skeleton className="h-32 w-full" />
        )
      ) : columns.length === 0 ? (
        <p className="m-0 text-[13px] text-ink-muted">Dieses Projekt hat noch keine Spalten. Lege Spalten am Board an, dann kannst du Agenten zuordnen.</p>
      ) : agents.data.length === 0 ? (
        <p className="m-0 text-[13px] text-ink-muted">Diesem Projekt ist noch kein Agent zugeordnet.</p>
      ) : (
        <AgentColumnsForm projectKey={projectKey} agents={agents.data} columns={columns} />
      )}
    </section>
  );
}
