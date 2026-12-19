import { useEffect, useState } from 'react';
import { PageContainer } from '../components/PageContainer';
import { Link, useParams } from 'react-router-dom';
import { Bot, ChevronDown, ChevronRight } from 'lucide-react';
import { LOCAL_ONLY_BUILTIN_ROLES, type AgentColumnPrompt, type AgentPromptVersion, type AgentRunLocation, type LibraryAgent } from '@ab/shared';
import { useAgentColumnPrompts, useAgentVersions, useLibraryAgent, useSaveColumnPrompt, useResetAgentPrompt, useUpdateLibraryAgent } from '../api/agent-library';
import { ApiError } from '../api/client';
import { AREAS, LEVEL_LABEL, TEMPLATES, levelsOf, templateOf, toolsOf, type Level } from '../components/agent-permissions';
import { Button, EmptyState, ErrorState, Field, Input, Skeleton, Textarea } from '../ui/components';

const errText = (e: unknown) => (e instanceof ApiError ? e.message : 'Speichern fehlgeschlagen');

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex min-w-0 flex-col gap-3 rounded-lg border border-line bg-surface p-4">
      <h2 className="text-[15px] font-semibold">{title}</h2>
      {children}
    </section>
  );
}

/** Prompt editor with version list; "Zurücksetzen" restores an old version (stored as a new one). */
export function PromptEditor({ agent, versions }: { agent: LibraryAgent; versions: AgentPromptVersion[] }) {
  const update = useUpdateLibraryAgent(agent.id);
  const reset = useResetAgentPrompt(agent.id);
  const [text, setText] = useState(agent.basePrompt);
  const [picked, setPicked] = useState<AgentPromptVersion | null>(null);
  const [confirm, setConfirm] = useState(false);
  useEffect(() => setText(agent.basePrompt), [agent.basePrompt]);
  const dirty = text !== agent.basePrompt;
  const error = update.error ?? reset.error;
  return (
    <Section title="Prompt">
      <div className="grid gap-4 md:grid-cols-[1fr_220px]">
        <div className="flex flex-col gap-2">
          <Field label="Basis-Prompt">
            <Textarea rows={12} value={text} onChange={(e) => setText(e.target.value)} />
          </Field>
          <div className="flex items-center gap-2">
            <Button variant="primary" disabled={!dirty} loading={update.isPending} onClick={() => update.mutate({ basePrompt: text })}>
              Prompt speichern
            </Button>
            {dirty && (
              <Button variant="ghost" onClick={() => setText(agent.basePrompt)}>
                Änderungen verwerfen
              </Button>
            )}
          </div>
        </div>
        <div className="flex min-w-0 flex-col gap-2">
          <h3 className="text-[13px] font-medium">Versionen</h3>
          {versions.length === 0 ? (
            <p className="small text-ink-muted">Noch keine Versionen</p>
          ) : (
            <ul className="flex max-h-[260px] flex-col gap-1 overflow-auto">
              {versions.map((v) => (
                <li key={v.id}>
                  <button
                    type="button"
                    aria-pressed={picked?.id === v.id}
                    onClick={() => {
                      setPicked(v);
                      setConfirm(false);
                    }}
                    className={`w-full rounded-md border px-2 py-1 text-left text-[13px] ${picked?.id === v.id ? 'border-accent bg-accent-soft' : 'border-line hover:bg-surface-hover'}`}
                  >
                    <span className="mono">v{v.version}</span>{' '}
                    <span className="text-ink-muted">{new Date(v.createdAt).toLocaleDateString('de-DE')}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {picked && !confirm && (
            <Button variant="secondary" onClick={() => setConfirm(true)}>
              Zurücksetzen auf v{picked.version}
            </Button>
          )}
          {picked && confirm && (
            <div role="alertdialog" aria-label="Zurücksetzen bestätigen" className="flex flex-col gap-2 rounded-md border border-line p-2">
              <p className="small">
                Der Prompt von v{picked.version} wird als neue Version gespeichert. Die Historie bleibt erhalten.
              </p>
              <div className="flex gap-2">
                <Button
                  variant="primary"
                  size="sm"
                  loading={reset.isPending}
                  onClick={() =>
                    reset.mutate(picked.version, {
                      onSuccess: () => {
                        setConfirm(false);
                        setPicked(null);
                      },
                    })
                  }
                >
                  Jetzt zurücksetzen
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setConfirm(false)}>
                  Abbrechen
                </Button>
              </div>
            </div>
          )}
        </div>
      </div>
      {error && <p role="alert" className="small text-error">{errText(error)}</p>}
    </Section>
  );
}

function ColumnPromptRow({ agentId, c }: { agentId: string; c: AgentColumnPrompt }) {
  const save = useSaveColumnPrompt(agentId);
  const [text, setText] = useState(c.prompt);
  useEffect(() => setText(c.prompt), [c.prompt]);
  return (
    <li className="flex flex-col gap-2 rounded-md border border-line p-2">
      <Field label={`${c.projectKey} · ${c.columnName}`}>
        <Textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} />
      </Field>
      <div className="flex items-center gap-2">
        <Button size="sm" variant="secondary" disabled={text === c.prompt} loading={save.isPending} onClick={() => save.mutate({ columnId: c.columnId, prompt: text })}>
          Speichern
        </Button>
        {save.error && <span role="alert" className="small text-error">{errText(save.error)}</span>}
      </div>
    </li>
  );
}

/** Extra prompt per board column; loads separately so an error does not block the other sections. */
export function ColumnPrompts({ agentId }: { agentId: string }) {
  const q = useAgentColumnPrompts(agentId);
  return (
    <Section title="Spalten-Prompts">
      <p className="small text-ink-muted">Zusatz je Spalte, wenn der Agent dort startet.</p>
      {q.isPending ? (
        <Skeleton aria-label="Lädt" className="h-24 w-full" />
      ) : q.isError ? (
        <ErrorState message="Die Spalten-Prompts konnten nicht geladen werden" onRetry={() => void q.refetch()} />
      ) : q.data.length === 0 ? (
        <p className="small text-ink-muted">Noch keine Spalten-Prompts. Ohne Zusatz nutzt der Agent nur den Haupt-Prompt.</p>
      ) : (
        <ul className="flex max-h-[420px] flex-col gap-2 overflow-auto">
          {q.data.map((c) => (
            <ColumnPromptRow key={c.columnId} agentId={agentId} c={c} />
          ))}
        </ul>
      )}
    </Section>
  );
}

const lines = (s: string) => s.split('\n').map((l) => l.trim()).filter(Boolean);

/** Levels per area with template picker; "Erweitert" holds raw tools, commands and limits. */
export function PermissionsEditor({ agent }: { agent: LibraryAgent }) {
  const update = useUpdateLibraryAgent(agent.id);
  const p = agent.permissions;
  const [tools, setTools] = useState(p.tools);
  const [commands, setCommands] = useState(p.commands.join('\n'));
  const [maxTurns, setMaxTurns] = useState(String(p.maxTurns));
  const [maxTokens, setMaxTokens] = useState(String(p.maxTokensPerTicket));
  const [adv, setAdv] = useState(false);
  useEffect(() => {
    setTools(p.tools);
    setCommands(p.commands.join('\n'));
    setMaxTurns(String(p.maxTurns));
    setMaxTokens(String(p.maxTokensPerTicket));
  }, [p.tools, p.commands, p.maxTurns, p.maxTokensPerTicket]);
  const levels = levelsOf(tools);
  const template = templateOf(tools);
  const setLevel = (area: string, l: Level) => setTools(toolsOf({ ...levels, [area]: l }));
  const save = () =>
    update.mutate({
      permissions: { tools, commands: lines(commands), maxTurns: Number(maxTurns) || 1, maxTokensPerTicket: Number(maxTokens) || 0 },
    });
  return (
    <Section title="Berechtigungen">
      <Field label="Vorlage">
        <select
          className="min-h-[34px] rounded-md border border-control-border bg-surface px-3 text-ink"
          value={template}
          onChange={(e) => {
            const t = TEMPLATES.find((x) => x.id === e.target.value);
            if (t) setTools(toolsOf(t.levels));
          }}
        >
          {template === 'custom' && <option value="custom">Angepasst</option>}
          {TEMPLATES.map((t) => (
            <option key={t.id} value={t.id}>
              {t.label}
            </option>
          ))}
        </select>
      </Field>
      <ul className="flex flex-col gap-2">
        {AREAS.map((a) => (
          <li key={a.id} className="flex flex-wrap items-center gap-3">
            <span className="w-24 text-[14px]">{a.label}</span>
            <div role="radiogroup" aria-label={a.label} className="flex gap-1">
              {(Object.keys(a.levels) as Level[]).map((l) => (
                <button
                  key={l}
                  type="button"
                  role="radio"
                  aria-checked={levels[a.id] === l}
                  onClick={() => setLevel(a.id, l)}
                  className={`rounded-md border px-3 py-1 text-[13px] ${levels[a.id] === l ? 'border-accent bg-accent-soft' : 'border-line hover:bg-surface-hover'}`}
                >
                  {LEVEL_LABEL[l]}
                </button>
              ))}
            </div>
          </li>
        ))}
      </ul>
      <button
        type="button"
        aria-expanded={adv}
        onClick={() => setAdv(!adv)}
        className="flex items-center gap-1 self-start text-[13px] text-ink-muted hover:text-ink"
      >
        {adv ? <ChevronDown size={14} /> : <ChevronRight size={14} />} Erweitert
      </button>
      {adv && (
        <div className="flex flex-col gap-3">
          <Field label="Werkzeuge" hint="Ein Werkzeug pro Zeile">
            <Textarea rows={4} value={tools.join('\n')} onChange={(e) => setTools(lines(e.target.value))} />
          </Field>
          <Field label="Erlaubte Befehle" hint="Ein Befehl pro Zeile">
            <Textarea rows={3} value={commands} onChange={(e) => setCommands(e.target.value)} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Höchstens Schritte">
              <Input type="number" min={1} max={500} value={maxTurns} onChange={(e) => setMaxTurns(e.target.value)} />
            </Field>
            <Field label="Token je Ticket (0 = ohne Grenze)">
              <Input type="number" min={0} value={maxTokens} onChange={(e) => setMaxTokens(e.target.value)} />
            </Field>
          </div>
        </div>
      )}
      <div className="flex items-center gap-2">
        <Button variant="primary" loading={update.isPending} onClick={save}>
          Berechtigungen speichern
        </Button>
        {update.error && <span role="alert" className="small text-error">{errText(update.error)}</span>}
      </div>
    </Section>
  );
}

/** Reserved/maximum slots and run location (server/machine). */
export function SlotsEditor({ agent }: { agent: LibraryAgent }) {
  const update = useUpdateLibraryAgent(agent.id);
  const [reserve, setReserve] = useState(String(agent.slotReserve));
  const [max, setMax] = useState(agent.slotMax === null ? '' : String(agent.slotMax));
  const [loc, setLoc] = useState<AgentRunLocation>(agent.runLocation);
  useEffect(() => {
    setReserve(String(agent.slotReserve));
    setMax(agent.slotMax === null ? '' : String(agent.slotMax));
    setLoc(agent.runLocation);
  }, [agent.slotReserve, agent.slotMax, agent.runLocation]);
  const locked = !!agent.builtinRole && (LOCAL_ONLY_BUILTIN_ROLES as readonly string[]).includes(agent.builtinRole);
  const r = Number(reserve);
  const m = max === '' ? null : Number(max);
  const slotError = m !== null && r > m ? 'Reservierte Plätze dürfen das Maximum nicht übersteigen' : undefined;
  return (
    <Section title="Slots und Laufort">
      <div className="grid gap-3 md:grid-cols-3">
        <Field label="Reservierte Plätze" error={slotError}>
          <Input type="number" min={0} max={50} value={reserve} onChange={(e) => setReserve(e.target.value)} />
        </Field>
        <Field label="Höchstens" hint="Leer = ohne Grenze">
          <Input type="number" min={1} max={50} value={max} onChange={(e) => setMax(e.target.value)} />
        </Field>
        <Field label="Laufort" hint={locked ? 'Dieser Agent arbeitet im Repo und läuft nur auf dem Rechner' : undefined}>
          <select
            className="min-h-[34px] rounded-md border border-control-border bg-surface px-3 text-ink disabled:opacity-50"
            value={loc}
            disabled={locked}
            onChange={(e) => setLoc(e.target.value as AgentRunLocation)}
          >
            <option value="local">Rechner</option>
            <option value="server">Server</option>
          </select>
        </Field>
      </div>
      <div className="flex items-center gap-2">
        <Button
          variant="primary"
          disabled={!!slotError}
          loading={update.isPending}
          onClick={() => update.mutate({ slotReserve: r, slotMax: m, runLocation: loc })}
        >
          Slots speichern
        </Button>
        {update.error && <span role="alert" className="small text-error">{errText(update.error)}</span>}
      </div>
    </Section>
  );
}

export function AgentDetailPage() {
  const { agentId = '' } = useParams();
  const agent = useLibraryAgent(agentId);
  const versions = useAgentVersions(agentId);
  return (
    <PageContainer width="wide">
      <Link to="/agents/bibliothek" className="small text-ink-muted">
        Zurück zu Agenten
      </Link>
      {agent.isPending ? (
        <div aria-label="Lädt" className="flex flex-col gap-3">
          <Skeleton className="h-8 w-48" />
          <Skeleton className="h-64 w-full" />
        </div>
      ) : agent.isError ? (
        agent.error instanceof ApiError && agent.error.status === 404 ? (
          <EmptyState icon={<Bot size={20} />} title="Agent nicht gefunden" description="Der Agent existiert nicht mehr." />
        ) : (
          <ErrorState message="Der Agent konnte nicht geladen werden" onRetry={() => void agent.refetch()} />
        )
      ) : (
        <>
          <h1 className="text-[20px] font-semibold">{agent.data.name}</h1>
          <div className="grid gap-4 md:grid-cols-2">
            <PromptEditor agent={agent.data} versions={versions.data ?? []} />
            <ColumnPrompts agentId={agent.data.id} />
          </div>
          <PermissionsEditor agent={agent.data} />
          <SlotsEditor agent={agent.data} />
        </>
      )}
    </PageContainer>
  );
}
