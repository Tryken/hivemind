import { Fragment, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { getLastBoard } from '../lib/lastBoard';
import {
  Archive,
  ListTodo,
  Bell,
  ChevronDown,
  Palette,
  Bot,
  BookOpen,
  FolderKanban,
  Gauge,
  Inbox,
  Layers,
  Library,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquare,
  Monitor,
  PanelLeftClose,
  PanelLeftOpen,
  Rocket,
  Server,
  Settings,
  ShieldCheck,
} from 'lucide-react';
import type { RateWindow } from '@ab/shared';
import { SETTINGS_SECTIONS } from '../pages/settings-sections';
import { useHealth } from '../api/health';
import { useInboxCount } from '../api/inbox';
import { useQueue } from '../api/runs';
import { AdminOnly } from '../auth/AdminOnly';
import { NARROW_QUERY, useUi } from '../stores/ui';
import { Skeleton } from '../ui/components';
import { ThemeToggle } from './ThemeToggle';

const SIDEBAR_ID = 'hauptnavigation';

/** True while the window is narrower than the overlay threshold. */
export function useNarrow(): boolean {
  const query = () => typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia(NARROW_QUERY).matches;
  const [narrow, setNarrow] = useState(query);
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia(NARROW_QUERY);
    const onChange = () => setNarrow(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return narrow;
}

const itemClass = (active: boolean, collapsed: boolean) =>
  [
    'flex h-8 items-center gap-2 rounded-md px-2 text-[14px] no-underline transition duration-fast ease-out',
    'focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus-ring motion-reduce:transition-none',
    active ? 'bg-surface-hover font-medium text-ink' : 'text-ink-muted hover:bg-surface-hover hover:text-ink',
    collapsed ? 'justify-center' : '',
  ].join(' ');

interface ItemProps {
  label: string;
  icon: ReactNode;
  collapsed: boolean;
}

function NavItem({ label, icon, collapsed, to, active, count }: ItemProps & { to: string; active: boolean; count?: number }) {
  const shown = count !== undefined && count > 0;
  const name = shown ? `${label}, ${count} offen` : label;
  return (
    <Link
      to={to}
      title={collapsed ? name : undefined}
      aria-label={collapsed || shown ? name : undefined}
      aria-current={active ? 'page' : undefined}
      className={`${itemClass(active, collapsed)} relative`}
    >
      <span className="relative inline-flex">
        {icon}
        {shown && collapsed && (
          <span
            aria-hidden
            className="caption absolute bottom-full left-full inline-flex min-w-[16px] items-center justify-center rounded-pill bg-accent px-1 font-semibold text-on-accent"
          >
            {count}
          </span>
        )}
      </span>
      {!collapsed && <span className="flex-1 truncate">{label}</span>}
      {shown && !collapsed && (
        <span
          aria-hidden
          className="caption inline-flex min-w-[16px] items-center justify-center rounded-pill bg-accent px-1 font-semibold text-on-accent"
        >
          {count}
        </span>
      )}
    </Link>
  );
}

interface NavDef {
  label: string;
  to: string;
  icon: (size: number) => ReactNode;
  isActive: (pathname: string, base: string, hasProject: boolean) => boolean;
  admin?: boolean;
  /** Unterpunkte (Bereiche derselben Seite, per Hash verlinkt). */
  sub?: { label: string; hash: string; /** eigene Unterseite statt Hash, relativ zur Projektbasis */ path?: string }[];
}

const docsSub = [
  { label: 'Inhalt', hash: 'docs-inhalt' },
  { label: 'Entscheidungen', hash: 'docs-entscheidungen' },
  { label: 'Tickets', hash: 'docs-tickets' },
];

const ic = (Icon: typeof Bot) => (size: number) => <Icon size={size} className="shrink-0" />;

/** Eine Sitemap für Desktop-Seitenleiste und Handy-„Mehr“-Blatt. */
const projectNav = (base: string): NavDef[] => [
  {
    label: 'Board',
    to: base,
    icon: ic(LayoutDashboard),
    isActive: (p, b, has) => has && (p === b || p.startsWith(`${b}/t/`)),
  },
  { label: 'Backlog', to: `${base}/backlog`, icon: ic(ListTodo), isActive: (p, b) => p === `${b}/backlog` },
  { label: 'Epics', to: `${base}/epics`, icon: ic(Layers), isActive: (p, b) => p === `${b}/epics` },
  { label: 'Chat', to: `${base}/chat`, icon: ic(MessageSquare), isActive: (p, b) => p === `${b}/chat` },
  { label: 'Docs', to: `${base}/docs`, icon: ic(BookOpen), isActive: (p, b) => p === `${b}/docs`, sub: docsSub },
  { label: 'Design', to: `${base}/design`, icon: ic(Palette), isActive: (p, b) => p === `${b}/design` },
  { label: 'Verbrauch (Projekt)', to: `${base}/usage`, icon: ic(Gauge), isActive: (p, b) => p === `${b}/usage` },
  { label: 'Archiv', to: `${base}/archive`, icon: ic(Archive), isActive: (p, b) => p === `${b}/archive` },
  {
    label: 'Einstellungen',
    to: `${base}/settings`,
    icon: ic(Settings),
    isActive: (p, b) => p === `${b}/settings` || p.startsWith(`${b}/settings/`),
    sub: SETTINGS_SECTIONS.map((s) => ({ label: s.label, hash: s.id, path: `settings/${s.id}` })),
  },
];

const workNav: NavDef[] = [
  // `/` redirects to the inbox on phones (HIVE-117), so the project list is linked as `/projekte` (HIVE-134).
  { label: 'Projekte', to: '/projekte', icon: ic(FolderKanban), isActive: (p) => p === '/' || p === '/projekte' },
  { label: 'Agenten', to: '/agents', icon: ic(Bot), isActive: (p) => p === '/agents' },
  { label: 'Bibliothek', to: '/agents/bibliothek', icon: ic(Library), isActive: (p) => p === '/agents/bibliothek' },
  { label: 'Verbrauch gesamt', to: '/usage', icon: ic(Gauge), isActive: (p) => p === '/usage' },
  { label: 'Rechner', to: '/machines', icon: ic(Monitor), isActive: (p) => p === '/machines' },
  { label: 'Server', to: '/settings/server', icon: ic(Server), isActive: (p) => p === '/settings/server', admin: true },
  { label: 'Releases', to: '/releases', icon: ic(Rocket), isActive: (p) => p === '/releases', admin: true },
];

function GroupHeading({
  id,
  label,
  compact,
  open,
  onToggle,
  static: isStatic,
}: {
  id: string;
  label: string;
  compact: boolean;
  open: boolean;
  onToggle: () => void;
  static?: boolean;
}) {
  if (compact) return <hr className="my-1 border-line" />;
  const cls = 'flex h-6 items-center gap-1 px-2 text-[12px] font-medium uppercase text-ink-muted';
  if (isStatic) return <span className={cls}>{label}</span>;  return (
    <button
      type="button"
      aria-expanded={open}
      aria-controls={`nav-gruppe-${id}`}
      onClick={onToggle}
      className={`${cls} w-full rounded-md hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus-ring`}
    >
      <ChevronDown size={12} aria-hidden className={open ? '' : '-rotate-90'} />
      {label}
    </button>
  );
}

const time = (iso: string) => new Date(iso).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });

const WARN_AT = 80;
const dayTime = (ms: number, weekday: boolean) =>
  new Date(ms).toLocaleString('de-DE', { ...(weekday ? { weekday: 'short' as const } : {}), hour: '2-digit', minute: '2-digit' });

/** HIVE-65: "5h-Fenster 42 %, neu ab 14:30"; reached windows keep the old limit text. */
function windowLine(label: string, w: RateWindow, reached: boolean, until: string | null, weekday: boolean): string {
  if (reached && until) return `${label}: Limit erreicht, weiter ab ${dayTime(new Date(until).getTime(), weekday)}`;
  const pct = w.utilization === null ? '–' : `${Math.round(w.utilization)} %`;
  return w.resetsAt ? `${label} ${pct}, neu ab ${dayTime(w.resetsAt, weekday)}` : `${label} ${pct}`;
}

const barTone = (w: RateWindow, reached: boolean) => (reached ? 'bg-error' : (w.utilization ?? 0) >= WARN_AT ? 'bg-wait' : 'bg-accent');

function MiniBar({ w }: { w: RateWindow }) {
  return (
    <span aria-hidden className="h-1 w-5 overflow-hidden rounded-full bg-line">
      <span className={`block h-full ${barTone(w, false)}`} style={{ width: `${Math.min(100, w.utilization ?? 0)}%` }} />
    </span>
  );
}

function WindowRow({ label, w, reached, line }: { label: string; w: RateWindow; reached: boolean; line: string }) {
  const warn = reached || (w.utilization ?? 0) >= WARN_AT;
  return (
    <div className="flex flex-col gap-1" data-testid={`window-${label}`}>
      <span className={`truncate ${warn ? 'text-wait' : ''}`}>{line}</span>
      <span
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={w.utilization === null ? undefined : Math.min(100, Math.round(w.utilization))}
        className="h-1 overflow-hidden rounded-full bg-line"
      >
        <span className={`block h-full ${barTone(w, reached)}`} style={{ width: `${Math.min(100, w.utilization ?? 0)}%` }} />
      </span>
    </div>
  );
}

/** values older than this are marked as outdated */
const STALE_AFTER_MS = 30 * 60_000;

/** When the machine last reported the windows; the server keeps the last values across restarts. */
function UpdatedAt({ at }: { at: string }) {
  const ms = new Date(at).getTime();
  const stale = Date.now() - ms > STALE_AFTER_MS;
  const today = new Date(ms).toDateString() === new Date().toDateString();
  const label = `Stand ${dayTime(ms, !today)}${stale ? ', veraltet' : ''}`;
  return (
    <span className={stale ? 'text-wait' : ''} data-testid="windows-updated-at">
      {label}
    </span>
  );
}

/** 5h window and weekly budget: derived from the queue/limit state. */
export function TokenWindow({ collapsed }: { collapsed: boolean }) {
  const { data, isPending, isError } = useQueue();
  const icon = <Gauge size={16} aria-hidden className="shrink-0" />;
  let text: string;
  let tone = 'text-ink-muted';
  if (isPending) {
    return (
      <div className="px-2" aria-label="5h-Fenster lädt">
        <Skeleton className={collapsed ? 'w-4' : 'w-full'} />
      </div>
    );
  }
  if (isError) {
    text = 'Limit nicht ladbar';
    tone = 'text-error';
  } else if (data.pausedReason === 'update') {
    text = 'Pausiert für Update';
  } else if (data.pausedUntil && data.pausedReason !== 'budget') {
    text = `${data.pausedReason === 'weekly' ? 'Wochenlimit' : 'Limit'} erreicht, weiter ab ${time(data.pausedUntil)}`;
    tone = 'text-wait';
  } else if (data.running == null && data.queued == null) {
    text = '–';
  } else if ((data.running ?? 0) === 0 && (data.queued ?? 0) === 0) {
    text = 'Keine Läufe aktiv';
  } else {
    text = `${data.running ?? '–'} laufen, ${data.queued ?? '–'} wartend`;
  }
  if (!isError && data) {
    const five = data.windows?.five_hour;
    const week = data.windows?.seven_day;
    const daily = data.daily?.enabled ? data.daily : null;
    if (five || week || data.pausedReason === 'budget') {
      const rows: ReactNode[] = [];
      const lines: string[] = [];
      const fiveReached = data.pausedReason === 'limit';
      const weekReached = data.pausedReason === 'weekly';
      if (five) {
        const l = windowLine('5h-Fenster', five, fiveReached, data.pausedUntil, false);
        lines.push(l);
        rows.push(<WindowRow key="5h" label="5h-Fenster" w={five} reached={fiveReached} line={l} />);
      }
      if (week) {
        const l = windowLine('Woche', week, weekReached, data.pausedUntil, true);
        lines.push(l);
        rows.push(<WindowRow key="week" label="Woche" w={week} reached={weekReached} line={l} />);
      }
      if (daily) {
        const dailyReached = data.pausedReason === 'daily';
        const allowance = daily.allowance + (daily.override === 'raise' ? (daily.raisedBy ?? 0) : 0);
        const fmt = (n: number) => n.toLocaleString('de-DE', { maximumFractionDigits: 1 });
        const l =
          daily.override === 'off'
            ? 'Tagesbudget heute aus'
            : dailyReached
              ? 'Tagesbudget erreicht, weiter ab 00:00'
              : `Tagesbudget ${fmt(daily.used)} von ${fmt(allowance)} %`;
        const pseudo: RateWindow = { utilization: allowance > 0 ? (daily.used / allowance) * 100 : 100, resetsAt: null };
        lines.push(l);
        rows.push(<WindowRow key="daily" label="Tagesbudget" w={pseudo} reached={dailyReached} line={l} />);
      }
      const budget = data.pausedReason === 'budget' ? `Wochenbudget erreicht (${data.weeklyBudget ?? '?'} %), Agenten pausiert` : null;
      if (budget) lines.push(budget);
      const all = lines.join(', ');
      if (collapsed) {
        return (
          <div role="status" title={all} className="flex flex-col items-center gap-1 px-2 text-[12px] text-ink-muted">
            {icon}
            <span className="sr-only">{all}</span>
            {five && <MiniBar w={five} />}
            {week && <MiniBar w={week} />}
            {daily && <MiniBar w={{ utilization: daily.allowance > 0 ? (daily.used / daily.allowance) * 100 : 100, resetsAt: null }} />}
          </div>
        );
      }
      return (
        <div role="status" className="flex flex-col gap-1 px-2 text-[12px] text-ink-muted">
          {rows}
          {data.windowsUpdatedAt && <UpdatedAt at={data.windowsUpdatedAt} />}
          {budget && <span className="text-wait">{budget}</span>}
          {data.usageNote && <span className="text-wait">{data.usageNote}</span>}
          {!budget && tone === 'text-wait' && !five && !week && <span className={tone}>{text}</span>}
        </div>
      );
    }
  }
  if (!isError && data?.usageNote && !collapsed) {
    return (
      <div role="status" className="flex flex-col gap-1 px-2 text-[12px] text-wait">
        <span>{data.usageNote}</span>
      </div>
    );
  }
  return (
    <div
      role="status"
      title={collapsed ? `5h-Fenster: ${text}` : undefined}
      className={`flex items-center gap-2 px-2 text-[12px] ${tone} ${collapsed ? 'justify-center' : ''}`}
    >
      {icon}
      {collapsed ? (
        <span className="sr-only">{`5h-Fenster: ${text}`}</span>
      ) : (
        <span className="flex min-w-0 flex-col">
          <span className="font-medium text-ink">5h-Fenster</span>
          <span className="truncate">{text}</span>
        </span>
      )}
    </div>
  );
}

export function ServerStatus({ collapsed = false }: { collapsed?: boolean }) {
  const { data, isPending, isError, refetch } = useHealth();
  if (isPending) return <Skeleton className="w-24" />;
  const text = isError ? 'Server nicht erreichbar' : `Server verbunden · v${data.version}`;
  return (
    <span
      role="status"
      title={collapsed ? text : undefined}
      className={`inline-flex flex-wrap items-center gap-2 px-2 text-[12px] font-medium ${isError ? 'text-error' : 'text-done'} ${collapsed ? 'justify-center' : ''}`}
    >
      <span aria-hidden className="h-2 w-2 shrink-0 rounded-pill bg-current" />
      <span className={collapsed ? 'sr-only' : ''}>{text}</span>
      {isError && (
        <button
          type="button"
          onClick={() => void refetch()}
          title={collapsed ? 'Erneut versuchen' : undefined}
          className="rounded-md px-1 text-ink underline hover:bg-surface-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus-ring"
        >
          {collapsed ? <span className="sr-only">Erneut versuchen</span> : 'Erneut versuchen'}
          {collapsed && <span aria-hidden>↻</span>}
        </button>
      )}
    </span>
  );
}

const tabClass = (active: boolean) =>
  [
    'flex min-w-0 flex-1 flex-col items-center justify-center gap-1 text-[12px] no-underline transition duration-fast ease-out',
    'focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus-ring motion-reduce:transition-none',
    active ? 'font-medium text-accent' : 'text-ink-muted hover:text-ink',
  ].join(' ');

function MoreItem({ label, icon, to, active, onClick }: { label: string; icon: ReactNode; to: string; active: boolean; onClick: () => void }) {
  return (
    <Link to={to} onClick={onClick} aria-current={active ? 'page' : undefined} className={`${itemClass(active, false)} h-12`}>
      {icon}
      <span className="truncate">{label}</span>
    </Link>
  );
}

/** Handy (unter 768 px): Leiste unten statt Seitenleiste, „Mehr“ öffnet ein Blatt. */
function MobileNav({ onLogout }: { onLogout: () => void }) {
  const { projectKey } = useParams();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const moreRef = useRef<HTMLButtonElement>(null);
  const base = projectKey ? `/p/${projectKey}` : '';
  const lastBoard = getLastBoard();
  const isBoard = !!projectKey && (pathname === base || pathname.startsWith(`${base}/t/`));
  const at = (path: string) => pathname === path;
  const close = () => {
    setOpen(false);
    moreRef.current?.focus();
  };

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        moreRef.current?.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  // scroll lock for the content area while the sheet is open
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const mains = Array.from(document.querySelectorAll<HTMLElement>('main'));
    const prevMains = mains.map((m) => m.style.overflow);
    mains.forEach((m) => (m.style.overflow = 'hidden'));
    return () => {
      document.body.style.overflow = prev;
      mains.forEach((m, i) => (m.style.overflow = prevMains[i] ?? ''));
    };
  }, [open]);

  /** Without a project Board and Chat stay dimmed but lead to the project list instead of being dead ends (HIVE-134). */
  const tab = (label: string, icon: ReactNode, to: string, active: boolean, dim = false) => (
    <Link
      to={to}
      aria-current={active ? 'page' : undefined}
      title={dim ? 'Projekt wählen' : undefined}
      className={`${tabClass(active)}${dim ? ' opacity-60' : ''}`}
      onClick={() => setOpen(false)}
    >
      {icon}
      {label}
    </Link>
  );
  const item = (label: string, icon: ReactNode, to: string, active: boolean) => (
    <MoreItem label={label} icon={icon} to={to} active={active} onClick={() => setOpen(false)} />
  );

  return (
    <>
      {open && <div aria-hidden data-testid="more-backdrop" className="fixed inset-0 z-[var(--z-backdrop)] touch-none bg-scrim" onClick={close} />}
      {open && (
        <div
          role="dialog"
          aria-label="Mehr"
          className="fixed inset-x-0 bottom-[calc(var(--nav-height)+var(--safe-bottom))] z-[var(--z-sheet)] flex max-h-[70vh] flex-col gap-1 overflow-y-auto overscroll-contain rounded-t-lg border-t border-line bg-surface p-3 shadow-panel"
        >
          {projectKey && <span className="px-2 pt-1 text-[12px] font-medium uppercase text-ink-muted">Projekt {projectKey}</span>}
          {projectKey &&
            projectNav(base)
              .filter((it) => it.label !== 'Board' && it.label !== 'Chat')
              .map((it) => (
                <Fragment key={it.label}>{item(it.label, it.icon(18), it.to, it.isActive(pathname, base, true))}</Fragment>
              ))}
          <span className="px-2 pt-1 text-[12px] font-medium uppercase text-ink-muted">Arbeitsplatz</span>
          {workNav.map((it) => {
            const el = item(it.label, it.icon(18), it.to, it.isActive(pathname, base, !!projectKey));
            return it.admin ? <AdminOnly key={it.label}>{el}</AdminOnly> : <Fragment key={it.label}>{el}</Fragment>;
          })}
          <span className="px-2 pt-1 text-[12px] font-medium uppercase text-ink-muted">Konto</span>
          {item('Benachrichtigungen', <Bell size={18} className="shrink-0" />, '/settings/notifications', at('/settings/notifications'))}
          {item('Sicherheit', <ShieldCheck size={18} className="shrink-0" />, '/settings/security', at('/settings/security'))}
          <button type="button" onClick={onLogout} className={`${itemClass(false, false)} h-12 w-full`}>
            <LogOut size={18} className="shrink-0" />
            <span className="truncate">Abmelden</span>
          </button>
          {/* HIVE-264: unter 400 px sitzt der Umschalter hier statt in der Kopfzeile */}
          <div data-testid="more-theme" className="hidden items-center justify-between gap-2 px-2 py-1 max-[399px]:flex">
            <span className="text-[13px] text-ink-muted">Darstellung</span>
            <ThemeToggle />
          </div>
          <hr className="my-1 border-line" />
          <div className="flex items-center justify-between px-2 py-1">
            <span className="text-[12px] font-medium text-ink">Design</span>
            <ThemeToggle />
          </div>
          <div aria-label="Token-Verbrauch" className="flex flex-col gap-2 py-1">
            <span className="px-2 text-[12px] font-medium text-ink">Token-Verbrauch</span>
            <TokenWindow collapsed={false} />
            <ServerStatus />
          </div>
        </div>
      )}
      <nav
        id={SIDEBAR_ID}
        aria-label="Hauptnavigation"
        className="relative z-[var(--z-nav)] flex h-[calc(var(--nav-height)+var(--safe-bottom))] shrink-0 items-stretch pb-[var(--safe-bottom)] border-t border-line bg-surface"
      >
        {tab('Posteingang', <Inbox size={20} aria-hidden />, '/posteingang', at('/posteingang'))}
        {tab(
          'Board',
          <LayoutDashboard size={20} aria-hidden />,
          projectKey ? base : lastBoard ? `/p/${lastBoard}` : '/projekte',
          isBoard,
          !projectKey && !lastBoard,
        )}
        {tab(
          'Chat',
          <MessageSquare size={20} aria-hidden />,
          projectKey ? `${base}/chat` : '/projekte',
          !!projectKey && at(`${base}/chat`),
          !projectKey,
        )}
        <button
          ref={moreRef}
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          aria-haspopup="dialog"
          className={tabClass(open)}
        >
          <Menu size={20} aria-hidden />
          Mehr
        </button>
      </nav>
    </>
  );
}

/** Pfeil hoch/runter springt zwischen den sichtbaren Einträgen der Leiste. */
function onArrowKeys(e: ReactKeyboardEvent<HTMLElement>) {
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
  const all = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('a[href], button:not([disabled])')).filter(
    (el) => !el.closest('[hidden]'),
  );
  const i = all.indexOf(document.activeElement as HTMLElement);
  if (i < 0) return;
  e.preventDefault();
  all[(i + (e.key === 'ArrowDown' ? 1 : all.length - 1)) % all.length]?.focus();
}

export function Sidebar({ onLogout }: { onLogout: () => void }) {
  const narrow = useNarrow();
  return narrow ? <MobileNav onLogout={onLogout} /> : <DesktopSidebar onLogout={onLogout} />;
}

function DesktopSidebar({ onLogout }: { onLogout: () => void }) {
  const { projectKey } = useParams();
  const { pathname, hash } = useLocation();
  const storedCollapsed = useUi((s) => s.sidebarCollapsed);
  const toggle = useUi((s) => s.toggleSidebar);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const collapsed = storedCollapsed;
  const compact = collapsed;

  const inboxCount = useInboxCount();
  const [closed, setClosed] = useState<Record<string, boolean>>({});
  const toggleGroup = (id: string) => setClosed((c) => ({ ...c, [id]: !c[id] }));
  const base = projectKey ? `/p/${projectKey}` : '';
  const at = (path: string) => pathname === path;

  const lastBoard = getLastBoard();
  const p = (label: string, icon: ReactNode, to: string, active: boolean) => (
    <NavItem label={label} icon={icon} collapsed={compact} to={to} active={active} />
  );

  return (
    <>
      <div className="relative shrink-0">
        <nav
          id={SIDEBAR_ID}
          aria-label="Hauptnavigation"
          onKeyDown={onArrowKeys}
          className={[
            'flex h-full min-h-0 flex-col gap-1 overflow-hidden border-r border-line bg-surface p-2',
            'transition-[width] duration-base ease-out motion-reduce:transition-none',
            compact ? 'w-sidebar-collapsed' : 'w-sidebar',
          ].join(' ')}
        >
          <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto" data-testid="sidebar-scroll">
          <div className={`flex items-center gap-2 ${compact ? 'flex-col' : 'justify-between'} px-1 pb-2`}>
            <Link to="/" className="flex items-center gap-2 text-ink no-underline" aria-label="Hivemind">
              <img src="/icon.svg" alt="" width={22} height={22} />
              {!compact && <span className="heading">Hivemind</span>}
            </Link>
            <button
              ref={toggleRef}
              type="button"
              onClick={toggle}
              aria-expanded={!storedCollapsed}
              aria-controls={SIDEBAR_ID}
              aria-label={storedCollapsed ? 'Seitenleiste ausklappen' : 'Seitenleiste einklappen'}
              title={storedCollapsed ? 'Seitenleiste ausklappen' : 'Seitenleiste einklappen'}
              className="inline-grid h-[30px] w-[30px] place-items-center rounded-md text-ink-muted transition duration-fast ease-out hover:bg-surface-hover hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus-ring motion-reduce:transition-none"
            >
              {storedCollapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
            </button>
          </div>
          <GroupHeading
            id="projekt"
            label={projectKey ? `Projekt ${projectKey}` : 'Projekt'}
            compact={compact}
            open={!closed.projekt}
            onToggle={() => toggleGroup('projekt')}
          />
          <div id="nav-gruppe-projekt" hidden={!compact && !!closed.projekt} className="flex flex-col gap-1">
            {!projectKey && !compact && <span className="px-2 text-[13px] text-ink-muted">Kein Projekt gewählt</span>}
            {projectNav(base)
              .filter((it) => projectKey || (it.label === 'Board' && lastBoard))
              .map((it) => {
              const active = it.isActive(pathname, base, !!projectKey);
              return (
                <Fragment key={it.label}>
                  {p(it.label, it.icon(16), it.label === 'Board' && !projectKey && lastBoard ? `/p/${lastBoard}` : it.to, active)}
                  {it.sub && projectKey && active && !compact && (
                    <ul aria-label={`${it.label}: Bereiche`} className="m-0 ml-4 flex list-none flex-col gap-1 border-l border-line p-0 pl-2">
                      {it.sub.map((s) => {
                        const target = s.path ? `${base}/${s.path}` : `${it.to}#${s.hash}`;
                        const current = s.path ? pathname === target : hash === `#${s.hash}`;
                        return (
                          <li key={s.hash}>
                            <Link
                              to={target}
                              aria-current={current ? (s.path ? 'page' : 'location') : undefined}
                              className={`${itemClass(current, false)} h-7 text-[13px]`}
                            >
                              {s.label}
                            </Link>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </Fragment>
              );
            })}
          </div>
          <GroupHeading
            id="arbeitsplatz"
            label="Arbeitsplatz"
            compact={compact}
            open={!closed.arbeitsplatz}
            onToggle={() => toggleGroup('arbeitsplatz')}
          />
          <div id="nav-gruppe-arbeitsplatz" hidden={!compact && !!closed.arbeitsplatz} className="flex flex-col gap-1">
            <>
              <NavItem
                label="Posteingang"
                icon={<Inbox size={16} className="shrink-0" />}
                collapsed={compact}
                to="/posteingang"
                active={at('/posteingang')}
                count={inboxCount}
              />
              {workNav.map((it) => {
                const item = (
                  <NavItem
                    key={it.label}
                    label={it.label}
                    icon={it.icon(16)}
                    collapsed={compact}
                    to={it.to}
                    active={it.isActive(pathname, base, !!projectKey)}
                  />
                );
                return it.admin ? <AdminOnly key={it.label}>{item}</AdminOnly> : item;
              })}
            </>
          </div>
          <span className="flex-1" />
          <GroupHeading id="konto" label="Konto" compact={compact} open={!closed.konto} onToggle={() => toggleGroup('konto')} />
          <div id="nav-gruppe-konto" hidden={!compact && !!closed.konto} className="flex flex-col gap-1">
            <NavItem label="Benachrichtigungen" icon={<Bell size={16} className="shrink-0" />} collapsed={compact} to="/settings/notifications" active={at('/settings/notifications')} />
            <NavItem label="Sicherheit" icon={<ShieldCheck size={16} className="shrink-0" />} collapsed={compact} to="/settings/security" active={at('/settings/security')} />
          </div>
          </div>
          <div className="flex shrink-0 flex-col gap-1 border-t border-line pt-1" data-testid="sidebar-footer">
            <button
              type="button"
              onClick={onLogout}
              title={compact ? 'Abmelden' : undefined}
              aria-label={compact ? 'Abmelden' : undefined}
              className={`${itemClass(false, compact)} w-full`}
            >
              <LogOut size={16} className="shrink-0" />
              {!compact && <span className="truncate">Abmelden</span>}
            </button>
            <TokenWindow collapsed={compact} />
            <ServerStatus collapsed={compact} />
          </div>
        </nav>
      </div>
    </>
  );
}
