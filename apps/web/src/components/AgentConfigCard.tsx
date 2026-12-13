import { CONFIG_ROLES, ROLE_CONFIG_FIELDS, type AgentConfigView, type ConfigSource } from '@ab/shared';

const SOURCE_LABEL: Record<ConfigSource, string> = {
  default: 'Standard',
  file: 'agents.yaml',
  project: 'Projekteinstellungen',
};
const SOURCE_STYLE: Record<ConfigSource, string> = {
  default: 'bg-surface-hover text-ink-muted',
  file: 'bg-accent-soft text-accent',
  project: 'border border-line text-ink',
};
const ROLE_LABEL: Record<(typeof CONFIG_ROLES)[number], string> = {
  orchestrator: 'Orchestrator',
  consultant: 'Consultant',
  developer: 'Entwickler',
  reviewer: 'Reviewer',
  designer: 'Designer',
};
const FIELD_LABEL: Record<(typeof ROLE_CONFIG_FIELDS)[number], string> = {
  model: 'Modell',
  prompt: 'Prompt',
  tools: 'Werkzeuge',
  maxTurns: 'Max. Schritte',
  maxTokensPerTicket: 'Token je Ticket',
  commands: 'Befehle',
};

export function SourceBadge({ source }: { source: ConfigSource }) {
  return (
    <span className={`rounded-sm px-1.5 py-0.5 text-[11px] ${SOURCE_STYLE[source]}`} data-source={source}>
      {SOURCE_LABEL[source]}
    </span>
  );
}

const show = (v: unknown): string => {
  if (Array.isArray(v)) return v.length ? `${v.length} Einträge` : 'keine';
  if (typeof v === 'string') return v ? (v.length > 40 ? `${v.slice(0, 40)}…` : v) : 'leer';
  return String(v);
};

/** HIVE-38: effective agent config; every value shows whether it comes from the default, agents.yaml or the project. */
export function AgentConfigCard({ view }: { view: AgentConfigView }) {
  const { file, effective, sources } = view;
  return (
    <section className="flex flex-col gap-4 rounded-lg bg-surface-sunken p-5" aria-labelledby="agent-config-title">
      <h2 id="agent-config-title" className="heading m-0 text-ink">
        Agenten-Konfiguration
      </h2>
      <p className="m-0 text-[13px] text-ink-muted">
        Reihenfolge: Standard, dann agents.yaml im Repo, dann diese Projekteinstellungen. Der spätere Wert gewinnt.
      </p>
      {file?.status === 'invalid' && (
        <p role="alert" className="m-0 whitespace-pre-line text-[13px] text-error">
          {file.error}
        </p>
      )}
      {(!file || file.status === 'missing') && (
        <p className="m-0 text-[13px] text-ink-muted">
          Keine agents.yaml gefunden. {file ? '' : 'Sie wird vor dem nächsten Lauf gelesen.'}
        </p>
      )}
      {file?.status === 'ok' && <p className="m-0 text-[13px] text-ink-muted">agents.yaml wurde beim letzten Lauf gelesen.</p>}
      <dl className="m-0 flex items-center justify-between gap-3 text-[13px]">
        <dt className="text-ink-muted">Basis-Branch</dt>
        <dd className="m-0 flex items-center gap-2">
          <span className="mono">{effective.baseBranch}</span>
          <SourceBadge source={sources.baseBranch ?? 'default'} />
        </dd>
      </dl>
      {CONFIG_ROLES.map((role) => (
        <div
          key={role}
          data-role={role}
          className="flex flex-col gap-3 rounded-lg border border-line bg-surface p-5"
        >
          <h3 className="heading m-0 text-ink">{ROLE_LABEL[role]}</h3>
          <dl className="m-0 flex flex-col gap-2 text-[13px]">
            {ROLE_CONFIG_FIELDS.map((field) => (
              <div key={`${role}.${field}`} className="flex items-center justify-between gap-3">
                <dt className="text-ink-muted">
                  {ROLE_LABEL[role]}: {FIELD_LABEL[field]}
                </dt>
                <dd className="m-0 flex items-center gap-2">
                  <span className="mono">{show(effective[role][field])}</span>
                  <SourceBadge source={sources[`${role}.${field}`] ?? 'default'} />
                </dd>
              </div>
            ))}
          </dl>
        </div>
      ))}
    </section>
  );
}
