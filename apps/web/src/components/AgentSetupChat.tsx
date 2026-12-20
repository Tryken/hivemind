import { useState } from 'react';
import { Check, MessageSquare, RotateCcw } from 'lucide-react';
import type { AgentPromptVersion, LibraryAgent, SetupMessage } from '@ab/shared';
import {
  useAgentVersions,
  useApplyProposal,
  useDiscardProposal,
  useRestoreVersion,
  useSendSetup,
  useSetupAgent,
  useSetupChat,
} from '../api/agentSetup';
import { applyPatch, diffConfigs, diffLines, diffStats, type FieldDiff } from '../lib/agentDiff';
import { Button, EmptyState, ErrorState, Skeleton } from '../ui/components';

const LINE = {
  same: '',
  add: 'bg-done-soft',
  del: 'bg-error-soft',
};
const MARK = { same: ' ', add: '+', del: '−' };

export function DiffView({ diff }: { diff: FieldDiff[] }) {
  return (
    <div className="mono small max-w-full overflow-x-auto" aria-label="Diff">
      {diff.map((f) => (
        <div key={f.field}>
          <div className="bg-surface-sunken px-3 py-1 font-semibold text-ink-muted">{f.field}</div>
          {f.lines.map((l, i) => (
            <div
              key={i}
              data-kind={l.kind}
              className={`flex whitespace-pre px-3 ${LINE[l.kind]} ${l.kind === 'add' ? 'text-done' : l.kind === 'del' ? 'text-error' : ''}`}
            >
              <span aria-hidden className="w-4 shrink-0">
                {MARK[l.kind]}
              </span>
              {l.text}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

function Proposal({ agent, msg }: { agent: LibraryAgent; msg: SetupMessage }) {
  const p = msg.proposal!;
  const apply = useApplyProposal(agent.id);
  const discard = useDiscardProposal(agent.id);
  const diff = diffConfigs(agent, applyPatch(agent, p.patch));
  const st = diffStats(diff);
  const open = p.status === 'open';
  return (
    <div role="group" aria-label={`Vorschlag für Fassung ${p.version}`} className="min-w-0 max-w-full overflow-hidden rounded-lg border border-line bg-surface-raised">
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2">
        <b>Vorschlag für Fassung {p.version}</b>
        <span className="small rounded-full bg-surface-sunken px-2 text-ink-muted">
          {p.status === 'open' ? 'Vorschlag, noch nicht übernommen' : p.status === 'applied' ? 'Übernommen' : 'Verworfen'}
        </span>
        <span className="flex-1" />
        {open && (
          <span className="small text-ink-muted">
            {st.fields} Felder · +{st.add} −{st.del}
          </span>
        )}
      </div>
      {open && <DiffView diff={diff} />}
      {open && (
        <div className="flex flex-wrap items-center gap-2 border-t border-line p-3">
          <span className="small min-w-[140px] flex-1 text-ink-muted">Es ändert sich nichts, bis du übernimmst.</span>
          {apply.isError && (
            <div role="alert" className="small basis-full rounded-md bg-error-soft px-3 py-2 text-error">
              Übernehmen fehlgeschlagen. Die Fassung bleibt unverändert.
            </div>
          )}
          <Button loading={discard.isPending} onClick={() => discard.mutate(p.id)}>
            Verwerfen
          </Button>
          <Button variant="primary" icon={<Check size={14} />} loading={apply.isPending} onClick={() => apply.mutate(p.id)}>
            {apply.isError ? 'Erneut versuchen' : 'Übernehmen'}
          </Button>
        </div>
      )}
    </div>
  );
}

function Chat({ agent }: { agent: LibraryAgent }) {
  const chat = useSetupChat(agent.id);
  const send = useSendSetup(agent.id);
  const [text, setText] = useState('');
  const [failed, setFailed] = useState<string | null>(null);
  const submit = (body: string) => {
    if (!body.trim()) return;
    setFailed(null);
    send.mutate(body, { onSuccess: () => setText(''), onError: () => setFailed(body) });
  };
  if (chat.isPending)
    return (
      <div className="flex flex-col gap-3 p-4" aria-busy aria-label="Chat lädt">
        <Skeleton className="h-11 w-2/3 self-end" />
        <Skeleton className="h-16 w-5/6" />
        <Skeleton className="h-28 w-full" />
      </div>
    );
  if (chat.isError)
    return <ErrorState message="Der Chat lässt sich nicht laden. Prüfe deine Verbindung." onRetry={() => void chat.refetch()} />;
  const { messages, busy } = chat.data;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-1 flex-col gap-4 p-4">
        {messages.length === 0 ? (
          <EmptyState
            icon={<MessageSquare size={18} />}
            title="Noch keine Unterhaltung"
            description="Sag dem Orchestrator, wie sich der Agent ändern soll. Änderungen siehst du erst als Vorschlag."
            action={
              <div className="flex flex-wrap justify-center gap-2">
                {['Strenger prüfen', 'Anderes Modell', 'Pfade einschränken'].map((s) => (
                  <Button key={s} size="sm" onClick={() => setText(s)}>
                    {s}
                  </Button>
                ))}
              </div>
            }
          />
        ) : (
          messages.map((m) => (
            <div key={m.id} className={`flex min-w-0 max-w-[94%] flex-col gap-1${m.author === 'user' ? 'self-end items-end' : ''}`}>
              <span className="small text-ink-muted">{m.author === 'user' ? 'Du' : 'Orchestrator'}</span>
              <div className={`rounded-lg border px-3 py-2 ${m.author === 'user' ? 'border-transparent bg-accent-soft' : 'border-line bg-surface'}`}>
                {m.body}
              </div>
              {m.proposal && (
                <div className="w-full">
                  <Proposal agent={agent} msg={m} />
                </div>
              )}
            </div>
          ))
        )}
        {busy && <span className="small text-ink-muted" aria-label="Orchestrator schreibt">Orchestrator schreibt …</span>}
        {failed !== null && (
          <div role="alert" className="flex flex-wrap items-center gap-3 rounded-md bg-error-soft px-3 py-2 text-error">
            <span className="flex-1">Die Nachricht wurde nicht gesendet.</span>
            <Button size="sm" onClick={() => submit(failed)}>
              Erneut senden
            </Button>
          </div>
        )}
      </div>
      <form
        className="flex items-end gap-2 border-t border-line bg-surface px-4 py-3"
        onSubmit={(e) => {
          e.preventDefault();
          submit(text);
        }}
      >
        <input
          aria-label="Nachricht an den Orchestrator"
          placeholder="Nachricht an den Orchestrator"
          className="min-h-9 flex-1 rounded-md border border-line bg-surface-sunken px-3 py-2 text-ink"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <Button type="submit" variant="primary" loading={send.isPending}>
          Senden
        </Button>
      </form>
    </div>
  );
}

function Versions({ agent }: { agent: LibraryAgent }) {
  const versions = useAgentVersions(agent.id);
  const restore = useRestoreVersion(agent.id);
  const [sel, setSel] = useState<number | null>(null);
  const [confirm, setConfirm] = useState<AgentPromptVersion | null>(null);
  if (versions.isPending) return <Skeleton className="m-4 h-24 w-full" />;
  if (versions.isError) return <ErrorState message="Fassungen nicht ladbar" onRetry={() => void versions.refetch()} />;
  const list = versions.data;
  const current = list[0]?.version;
  const promptDiff = (v: AgentPromptVersion): FieldDiff[] => {
    const lines = diffLines(agent.basePrompt === '' ? [] : agent.basePrompt.split('\n'), v.prompt === '' ? [] : v.prompt.split('\n'));
    return lines.some((l) => l.kind !== 'same') ? [{ field: 'Prompt', lines }] : [];
  };
  return (
    <aside aria-label="Fassungen" className="flex flex-col gap-3 p-4">
      <h3 className="m-0 flex items-center justify-between font-semibold">
        Fassungen <span className="small rounded-full bg-surface-sunken px-2 text-ink-muted">{list.length}</span>
      </h3>
      {list.map((v) => {
        const isCur = v.version === current;
        const selected = sel === v.version;
        return (
          <div key={v.id} className={`flex flex-col gap-2 rounded-md border p-3 ${selected ? 'border-accent bg-accent-soft' : 'border-line bg-surface-raised'}`}>
            <div className="flex flex-wrap items-center gap-2">
              <b>Fassung {v.version}</b>
              {isCur && <span className="small rounded-full bg-done-soft px-2 text-done">Aktuell</span>}
            </div>
            <div className="small text-ink-muted">{new Date(v.createdAt).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })}</div>
            {selected && !isCur && <DiffView diff={promptDiff(v)} />}
            {!isCur && (
              <div className="flex flex-wrap gap-2">
                {!selected && (
                  <Button size="sm" onClick={() => setSel(v.version)}>
                    Auswählen
                  </Button>
                )}
                {selected && (
                  <Button size="sm" icon={<RotateCcw size={14} />} onClick={() => setConfirm(v)}>
                    Wiederherstellen
                  </Button>
                )}
              </div>
            )}
          </div>
        );
      })}
      {confirm && (
        <div role="dialog" aria-label="Fassung wiederherstellen" className="flex flex-col gap-3 rounded-lg border border-line bg-surface-raised p-4">
          <b>Fassung {confirm.version} wiederherstellen?</b>
          <p className="m-0 text-ink-muted">
            Es entsteht eine neue Fassung {(current ?? 0) + 1} mit dem Inhalt von Fassung {confirm.version}. Fassung {current} bleibt im Verlauf erhalten.
          </p>
          <div className="flex justify-end gap-2">
            <Button onClick={() => setConfirm(null)}>Abbrechen</Button>
            <Button
              variant="primary"
              loading={restore.isPending}
              onClick={() => restore.mutate(confirm.version, { onSuccess: () => {
                  setConfirm(null);
                  setSel(null);
                },
              })
            }
            >
              Wiederherstellen
            </Button>
          </div>
        </div>
      )}
    </aside>
  );
}

/** HIVE-215: setup chat per agent: proposal as diff, confirm, and earlier versions. */
export function AgentSetupChat({ agentId }: { agentId: string }) {
  const agent = useSetupAgent(agentId);
  const versions = useAgentVersions(agentId);
  const [tab, setTab] = useState<'chat' | 'versions'>('chat');
  if (agent.isPending) return <Skeleton className="m-4 h-40 w-full" />;
  if (agent.isError) return <ErrorState message="Agent nicht ladbar" onRetry={() => void agent.refetch()} />;
  const a = agent.data;
  return (
    <div className="flex flex-col overflow-hidden rounded-lg border border-line bg-bg">
      <div className="flex items-center gap-3 border-b border-line bg-surface px-4 py-3">
        <span className="font-semibold">Agent „{a.name}“ einrichten</span>
        <span className="small text-ink-muted">mit dem Orchestrator</span>
        <span className="flex-1" />
        {versions.data?.[0] && <span className="small rounded-full border border-line bg-surface-sunken px-2 text-ink-muted">Fassung {versions.data[0].version} · aktuell</span>}
      </div>
      <div role="tablist" className="flex gap-1 border-b border-line bg-surface p-2 md:hidden">
        {(['chat', 'versions'] as const).map((t) => (
          <button
            key={t}
            role="tab"
            type="button"
            aria-selected={tab === t}
            onClick={() => setTab(t)}
            className={`min-h-11 flex-1 rounded-md ${tab === t ? 'bg-surface-hover text-ink' : 'text-ink-muted'}`}
          >
            {t === 'chat' ? 'Chat' : 'Fassungen'}
          </button>
        ))}
      </div>
      <div className="grid md:grid-cols-[minmax(0,1fr)_300px]">
        <div className={`${tab === 'chat' ? 'flex' : 'hidden'} min-h-[420px] flex-col md:flex`}>
          <Chat agent={a} />
        </div>
        <div className={`${tab === 'versions' ? 'block' : 'hidden'} border-line bg-surface md:block md:border-l`}>
          <Versions agent={a} />
        </div>
      </div>
    </div>
  );
}
