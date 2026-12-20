import { useState, type ReactNode } from 'react';
import { PageContainer } from '../components/PageContainer';
import { Link, useParams } from 'react-router-dom';
import { Gauge } from 'lucide-react';
import { USAGE_MIN_SAMPLE, USAGE_RANGES, type UsageReport } from '@ab/shared';
import { useUsage } from '../api/usage';
import { EmptyState, ErrorState, Skeleton } from '../ui/components';

const fmt = (n: number): string => new Intl.NumberFormat('de-DE').format(n);
const ROLE_NAMES: Record<string, string> = {
  consultant: 'Consultant',
  designer: 'Designer',
  developer: 'Entwickler',
  reviewer: 'Reviewer',
  orchestrator: 'Orchestrator',
  human: 'Mensch',
};

const SERIES = [
  { key: 'input', label: 'Eingabe', cls: 'fill-accent', dash: undefined },
  { key: 'output', label: 'Ausgabe', cls: 'fill-wait', dash: undefined },
  { key: 'cache', label: 'Cache', cls: 'fill-ink-muted', dash: undefined },
] as const;

function Section({ title, hint, chart, table }: { title: string; hint: string; chart: ReactNode; table: ReactNode }) {
  const [asTable, setAsTable] = useState(false);
  return (
    <section className="flex min-w-0 flex-col gap-2 rounded-lg border border-line p-4" aria-label={title}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="heading m-0">{title}</h2>
        <button
          type="button"
          aria-pressed={asTable}
          onClick={() => setAsTable((v) => !v)}
          className="small min-h-[32px] rounded-md border border-line px-2 text-ink-muted hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus-ring"
        >
          {asTable ? 'Diagramm zeigen' : 'Als Tabelle zeigen'}
        </button>
      </div>
      <p className="caption m-0 text-ink-muted">{hint}</p>
      {asTable ? <div className="overflow-x-auto">{table}</div> : chart}
    </section>
  );
}

const Th = ({ children }: { children: ReactNode }) => (
  <th scope="col" className="caption whitespace-nowrap px-2 py-1 text-left font-medium text-ink-muted">
    {children}
  </th>
);
const Td = ({ children }: { children: ReactNode }) => <td className="small whitespace-nowrap px-2 py-1">{children}</td>;

function DayChart({ r }: { r: UsageReport }) {
  const W = 600;
  const H = 180;
  const days = r.perDay;
  const max = Math.max(1, r.budget.dailyTokens ?? 0, ...days.map((d) => d.input + d.output + d.cache));
  const bw = W / Math.max(days.length, 1);
  const y = (v: number) => H - (v / max) * H;
  return (
    <div className="flex flex-col gap-2">
      <span className="small text-ink-muted">Tokens pro Tag</span>
      <div className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-1">
        <div className="caption mono flex flex-col justify-between text-right text-ink-muted" data-testid="axis-y">
          <span>{fmt(max)}</span>
          <span>{fmt(Math.round(max / 2))}</span>
          <span>0</span>
        </div>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Tokens pro Tag, gestapelt nach Eingabe, Ausgabe und Cache" className="h-auto w-full">
        {days.map((d, i) => {
          let top = H;
          return SERIES.map((s) => {
            const h = (d[s.key] / max) * H;
            top -= h;
            return <rect key={`${d.day}${s.key}`} x={i * bw + bw * 0.15} y={top} width={bw * 0.7} height={h} className={s.cls} />;
          });
        })}
        {r.budget.dailyTokens !== null && (
          <line x1={0} x2={W} y1={y(r.budget.dailyTokens)} y2={y(r.budget.dailyTokens)} strokeDasharray="6 4" strokeWidth={2} className="stroke-error" />
        )}
      </svg>
        <div className="caption col-start-2 flex justify-between text-ink-muted" data-testid="axis-x">
          <span>{days[0]?.day ?? ''}</span>
          <span>Tag</span>
          <span>{days[days.length - 1]?.day ?? ''}</span>
        </div>
      </div>
      <ul className="small m-0 flex list-none flex-wrap gap-x-4 gap-y-1 p-0 text-ink">
        {SERIES.map((s) => (
          <li key={s.key} className="flex items-center gap-2">
            <svg width="12" height="12" aria-hidden>
              <rect width="12" height="12" rx="2" className={s.cls} />
            </svg>
            {s.label}
          </li>
        ))}
        {r.budget.dailyTokens !== null && (
          <li className="flex items-center gap-2">
            <svg width="16" height="4" aria-hidden>
              <line x1="0" x2="16" y1="2" y2="2" strokeDasharray="4 2" strokeWidth={2} className="stroke-error" />
            </svg>
            Tagesbudget ({fmt(r.budget.dailyTokens)})
          </li>
        )}
        {r.budget.weeklyTokens !== null && <li>Wochenbudget: {fmt(r.budget.weeklyTokens)}</li>}
      </ul>
    </div>
  );
}

function Scatter({ r }: { r: UsageReport }) {
  if (r.scatter.length < USAGE_MIN_SAMPLE)
    return (
      <div className="flex flex-col items-center gap-1 rounded-lg border border-dashed border-line p-6 text-center text-ink-muted">
        <b className="text-ink">Zu wenige abgeschlossene Tickets</b>
        <span className="small">
          Ab {USAGE_MIN_SAMPLE} Tickets mit Punkten zeigt das Diagramm, wie viele Tokens ein Punkt kostet. Aktuell:{' '}
          {r.scatter.length === 1 ? '1 Ticket' : `${r.scatter.length} Tickets`}.
        </span>
      </div>
    );
  const W = 600;
  const H = 200;
  const max = Math.max(1, ...r.scatter.map((p) => p.tokens));
  const xs = [1, 2, 3, 5, 8, 13];
  const x = (p: number) => 30 + (xs.indexOf(p) / (xs.length - 1)) * (W - 60);
  return (
    <svg viewBox={`0 0 ${W} ${H + 20}`} role="img" aria-label="Streudiagramm: Tokens je Ticket nach Punkten" className="h-auto w-full">
      {xs.map((p) => (
        <text key={p} x={x(p)} y={H + 14} textAnchor="middle" className="fill-ink-muted text-[11px]">
          {p}
        </text>
      ))}
      {r.scatter.map((p) => (
        <circle key={p.key} cx={x(p.points)} cy={H - (p.tokens / max) * H} r={4} className="fill-accent" fillOpacity={0.7}>
          <title>{`${p.key}: ${fmt(p.tokens)} Tokens, ${p.points} Punkte`}</title>
        </circle>
      ))}
      {r.pointStats.map(
        (s) =>
          s.median !== null && (
            <line key={s.points} x1={x(s.points) - 14} x2={x(s.points) + 14} y1={H - (s.median / max) * H} y2={H - (s.median / max) * H} strokeWidth={3} className="stroke-wait" />
          ),
      )}
    </svg>
  );
}

function Bars({ items }: { items: { name: string; tokens: number }[] }) {
  const max = Math.max(1, ...items.map((i) => i.tokens));
  return (
    <ul className="m-0 flex list-none flex-col gap-2 p-0">
      {items.map((i) => (
        <li key={i.name} className="flex flex-col gap-1">
          <span className="small flex justify-between gap-2">
            <span className="truncate">{i.name}</span>
            <span className="mono">{fmt(i.tokens)}</span>
          </span>
          <span className="h-1.5 overflow-hidden rounded-full bg-line">
            <span className="block h-full bg-accent" style={{ width: `${(i.tokens / max) * 100}%` }} />
          </span>
        </li>
      ))}
    </ul>
  );
}

function SplitTable({ items, label }: { items: { name: string; tokens: number; runs: number }[]; label: string }) {
  return (
    <table className="w-full">
      <caption className="sr-only">{label}</caption>
      <thead>
        <tr>
          <Th>Name</Th>
          <Th>Tokens</Th>
          <Th>Läufe</Th>
        </tr>
      </thead>
      <tbody>
        {items.map((i) => (
          <tr key={i.name}>
            <Td>{i.name}</Td>
            <Td>{fmt(i.tokens)}</Td>
            <Td>{i.runs}</Td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Report({ r, base }: { r: UsageReport; base: string }) {
  const roles = r.roles.map((x) => ({ ...x, name: ROLE_NAMES[x.role] ?? x.role }));
  const total = r.totals.input + r.totals.output;
  return (
    <div className="flex flex-col gap-4">
      <dl className="m-0 grid grid-cols-2 gap-3 md:grid-cols-4">
        {[
          ['Eingabe + Ausgabe', fmt(total)],
          ['Cache', fmt(r.totals.cache)],
          ['Läufe', fmt(r.totals.runs)],
          ['Tickets', fmt(r.tickets.length)],
        ].map(([k, v]) => (
          <div key={k} className="rounded-lg border border-line p-3">
            <dt className="caption text-ink-muted">{k}</dt>
            <dd className="heading m-0 mono">{v}</dd>
          </div>
        ))}
      </dl>
      <Section
        title="Verlauf pro Tag"
        hint="Eingabe, Ausgabe und Cache je Tag, mit Tagesbudget als gestrichelte Linie."
        chart={<DayChart r={r} />}
        table={
          <table className="w-full">
            <caption className="sr-only">Tokens pro Tag</caption>
            <thead>
              <tr>
                <Th>Tag</Th>
                <Th>Eingabe</Th>
                <Th>Ausgabe</Th>
                <Th>Cache</Th>
              </tr>
            </thead>
            <tbody>
              {r.perDay.map((d) => (
                <tr key={d.day}>
                  <Td>{d.day}</Td>
                  <Td>{fmt(d.input)}</Td>
                  <Td>{fmt(d.output)}</Td>
                  <Td>{fmt(d.cache)}</Td>
                </tr>
              ))}
            </tbody>
          </table>
        }
      />
      <Section
        title="Punkte gegen Tokens"
        hint={`Jeder Punkt ist ein Ticket. Die Linie zeigt den Median ab ${USAGE_MIN_SAMPLE} abgeschlossenen Tickets je Punktwert.`}
        chart={<Scatter r={r} />}
        table={
          <table className="w-full">
            <caption className="sr-only">Median der Tokens pro Punktwert</caption>
            <thead>
              <tr>
                <Th>Punkte</Th>
                <Th>Abgeschlossen</Th>
                <Th>Median Tokens</Th>
              </tr>
            </thead>
            <tbody>
              {r.pointStats.map((s) => (
                <tr key={s.points}>
                  <Td>{s.points}</Td>
                  <Td>{s.count}</Td>
                  <Td>{s.median === null ? `Zu wenig Daten (ab ${USAGE_MIN_SAMPLE})` : fmt(s.median)}</Td>
                </tr>
              ))}
            </tbody>
          </table>
        }
      />
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Section title="Nach Rolle" hint="Eingabe + Ausgabe je Rolle." chart={<Bars items={roles} />} table={<SplitTable items={roles} label="Tokens nach Rolle" />} />
        <Section title="Nach Modell" hint="Eingabe + Ausgabe je Modell." chart={<Bars items={r.models} />} table={<SplitTable items={r.models} label="Tokens nach Modell" />} />
      </div>
      <section className="flex min-w-0 flex-col gap-2 rounded-lg border border-line p-4" aria-label="Teuerste Tickets">
        <h2 className="heading m-0">Teuerste Tickets</h2>
        <div className="overflow-x-auto">
          <table className="w-full">
            <caption className="sr-only">Teuerste Tickets nach Tokens</caption>
            <thead>
              <tr>
                <Th>Ticket</Th>
                <Th>Neue Tokens</Th>
                <Th>Cache-Tokens</Th>
                <Th>Punkte</Th>
                <Th>Läufe</Th>
                <Th>Rückgaben</Th>
              </tr>
            </thead>
            <tbody>
              {r.tickets.map((t) => (
                <tr key={t.key}>
                  <Td>
                    <Link to={`${base || `/p/${t.key.split('-')[0]}`}/t/${t.key}`} className="mono">
                      {t.key}
                    </Link>{' '}
                    <span className="inline-block max-w-[18ch] truncate align-bottom">{t.title}</span>
                  </Td>
                  <Td>{fmt(t.tokens)}</Td>
                  <Td>{fmt(t.cache)}</Td>
                  <Td>{t.points ?? '–'}</Td>
                  <Td>{t.runs}</Td>
                  <Td>{t.returns}</Td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

export function UsagePage() {
  const { projectKey } = useParams();
  const [days, setDays] = useState<number>(30);
  const q = useUsage(projectKey, days);
  const base = projectKey ? `/p/${projectKey}` : '';
  const tab = (to: string, label: string, active: boolean) => (
    <Link
      to={to}
      aria-current={active ? 'page' : undefined}
      className={`small inline-flex min-h-[32px] items-center rounded-md px-3 no-underline ${active ? 'bg-surface-hover font-medium text-ink' : 'text-ink-muted'}`}
    >
      {label}
    </Link>
  );
  return (
    <PageContainer width="wide">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="title m-0 flex-1">Verbrauch</h1>
        {projectKey && (
          <nav aria-label="Umfang" className="flex gap-1">
            {tab(`/p/${projectKey}/usage`, 'Dieses Projekt', true)}
            {tab('/usage', 'Alle Projekte', false)}
          </nav>
        )}
        <div role="group" aria-label="Zeitraum" className="flex gap-1">
          {USAGE_RANGES.map((n) => (
            <button
              key={n}
              type="button"
              aria-pressed={days === n}
              onClick={() => setDays(n)}
              className={`small min-h-[32px] rounded-md px-3 ${days === n ? 'bg-surface-hover font-medium text-ink' : 'text-ink-muted'}`}
            >
              {n} Tage
            </button>
          ))}
        </div>
      </div>
      {q.isPending ? (
        <div aria-label="Lädt" className="flex flex-col gap-3">
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-48 w-full" />
          <Skeleton className="h-32 w-full" />
        </div>
      ) : q.isError ? (
        <ErrorState message="Der Verbrauch konnte nicht geladen werden." onRetry={() => void q.refetch()} />
      ) : q.data.totals.runs === 0 ? (
        <EmptyState
          icon={<Gauge size={24} aria-hidden />}
          title="Noch kein Verbrauch"
          description={`In den letzten ${days} Tagen gab es keine Agentenläufe.`}
        />
      ) : (
        <Report r={q.data} base={base} />
      )}
    </PageContainer>
  );
}
