import { useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, ImagePlus, Palette } from 'lucide-react';
import { useIsMobile } from '../board/MobileBoard';
import { ZoomPane } from './ZoomPane';
import type { DesignDraft, DesignStand } from '@ab/shared';
import { ApiError } from '../api/client';
import { useDesignList, useDesignSyncNow,useDesignTokens, useDraftHtml, useUploadScreenshot } from '../api/design';
import { Button, EmptyState, ErrorState, Skeleton } from '../ui/components';

const message = (e: unknown) => (e instanceof ApiError ? e.message : 'Server nicht erreichbar');

/** Logical size the draft is laid out at before it is scaled down into a thumbnail. */
const FRAME = { width: 1280, height: 800 };
const THUMB_SCALE = 0.2;

/**
 * Drafts are untrusted: `sandbox="allow-scripts"` WITHOUT `allow-same-origin` gives the frame an opaque
 * origin, so it can neither read our cookies/storage nor call the API as the user.
 */
function DraftFrame({ project, path, scale, title, gitRef, fixed }: { project: string; path: string; scale?: number; title: string; gitRef?: string | null; fixed?: boolean }) {
  const q = useDraftHtml(project, path, gitRef);
  if (q.isPending) return <Skeleton className="h-full w-full" />;
  if (q.isError) return <p className="small m-0 p-2 text-error">{message(q.error)}</p>;
  const frame = (
    <iframe
      title={title}
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
      srcDoc={q.data.html}
      tabIndex={scale || fixed ? -1 : 0}
      className="border-0 bg-white"
      style={
        fixed
          ? { width: FRAME.width, height: FRAME.height, pointerEvents: 'none' }
          : scale
            ? { width: FRAME.width, height: FRAME.height, transform: `scale(${scale})`, transformOrigin: 'top left', pointerEvents: 'none' }
            : { width: '100%', height: '100%' }
      }
    />
  );
  return frame;
}

/** HIVE-165: phone card, full width, with preview, name, ticket and date. */
function MobileCard({ project, draft, gitRef, onOpen }: { project: string; draft: DesignDraft; gitRef?: string | null; onOpen: () => void }) {
  const date = (draft as DesignDraft & { updatedAt?: string }).updatedAt;
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex w-full min-w-0 flex-col gap-2 rounded-lg border border-line bg-surface p-2 text-left"
    >
      <div className="relative aspect-[8/5] w-full overflow-hidden rounded-md border border-line bg-surface-sunken">
        {draft.previewUrl ? (
          <img src={draft.previewUrl} alt={`Vorschau ${draft.id}`} className="h-full w-full object-cover object-top" />
        ) : (
          <div className="pointer-events-none origin-top-left" style={{ width: FRAME.width, height: FRAME.height, transform: 'scale(var(--thumb, 0.28))' }}>
            <DraftFrame project={project} path={draft.path} fixed title={`Vorschau ${draft.id}`} gitRef={gitRef} />
          </div>
        )}
      </div>
      <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
        <span className="text-ink">{draft.name}</span>
        <span className="mono text-ink-muted">{draft.id}</span>
        {date && <span className="small ml-auto text-ink-muted">{new Date(date).toLocaleDateString('de-DE')}</span>}
      </span>
    </button>
  );
}

/** HIVE-165: full-screen viewer; fitted to width on open, pinch / pan / double-tap inside the pane only. */
function MobileViewer({ project, draft, gitRef, onBack }: { project: string; draft: DesignDraft; gitRef?: string | null; onBack: () => void }) {
  return (
    <div role="dialog" aria-label={`Entwurf ${draft.id}`} className="fixed inset-0 z-50 flex flex-col bg-canvas">
      <header className="flex shrink-0 items-center gap-2 border-b border-line bg-surface px-2 pb-2" style={{ paddingTop: 'max(0.5rem, env(safe-area-inset-top))' }}>
        <button type="button" aria-label="Zurück zur Liste" onClick={onBack} className="flex h-11 w-11 items-center justify-center rounded-md text-ink">
          <ArrowLeft size={20} />
        </button>
        <h2 className="heading m-0 min-w-0 flex-1 truncate">
          <span className="mono text-ink-muted">{draft.id}</span> {draft.name}
        </h2>
      </header>
      <ZoomPane width={FRAME.width} height={FRAME.height}>
        <DraftFrame project={project} path={draft.path} fixed title={`Entwurf ${draft.id}`} gitRef={gitRef} />
      </ZoomPane>
      <footer className="small shrink-0 border-t border-line bg-surface px-4 pt-2 text-ink-muted" style={{ paddingBottom: 'max(0.5rem, env(safe-area-inset-bottom))' }}>
        Zwei Finger zoomen, ein Finger verschiebt, Doppeltippen wechselt den Zoom.
      </footer>
    </div>
  );
}

function Thumb({ project, draft, gitRef }: { project: string; draft: DesignDraft; gitRef?: string | null }) {
  return (
    <div
      className="relative overflow-hidden rounded-md border border-line bg-surface-sunken"
      style={{ width: FRAME.width * THUMB_SCALE, height: FRAME.height * THUMB_SCALE }}
    >
      {draft.previewUrl ? (
        <img src={draft.previewUrl} alt={`Vorschau ${draft.id}`} className="h-full w-full object-cover object-top" />
      ) : (
        <DraftFrame project={project} path={draft.path} scale={THUMB_SCALE} title={`Vorschau ${draft.id}`} gitRef={gitRef} />
      )}
    </div>
  );
}

function Screenshots({ project, draft }: { project: string; draft: DesignDraft }) {
  const upload = useUploadScreenshot(project, draft.id);
  const input = useRef<HTMLInputElement>(null);
  return (
    <section aria-label="Umsetzung" className="flex min-w-0 flex-col gap-2">
      <div className="flex items-center gap-2">
        <h3 className="heading m-0">Umsetzung</h3>
        <span className="flex-1" />
        <input
          ref={input}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          hidden
          aria-label="Screenshot auswählen"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) upload.mutate(f);
            e.target.value = '';
          }}
        />
        <Button onClick={() => input.current?.click()} disabled={upload.isPending}>
          <ImagePlus size={14} /> Screenshot anhängen
        </Button>
      </div>
      {upload.isError && (
        <p role="alert" className="small m-0 text-error">
          {message(upload.error)}
        </p>
      )}
      {draft.screenshots.length === 0 ? (
        <p className="small m-0 text-ink-muted">Noch keine Screenshots der Umsetzung.</p>
      ) : (
        <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
          {draft.screenshots.map((s) => (
            <li key={s.url}>
              <a href={s.url} target="_blank" rel="noreferrer noopener">
                <img src={s.url} alt={s.name} className="max-h-48 rounded-md border border-line" />
              </a>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Tokens({ project }: { project: string }) {
  const q = useDesignTokens(project, true);
  if (q.isPending) return <Skeleton className="w-1/2" />;
  if (q.isError) return <p className="small m-0 text-error">{message(q.error)}</p>;
  if (!q.data.json && !q.data.css) return <p className="small m-0 text-ink-muted">Keine Tokens synchronisiert.</p>;
  return (
    <div className="flex flex-col gap-2">
      {q.data.json && (
        <pre aria-label="tokens.json" className="mono m-0 max-h-64 overflow-auto rounded-md border border-line bg-surface-sunken p-3 text-[12px]">
          {q.data.json}
        </pre>
      )}
      {q.data.css && (
        <pre aria-label="tokens.css" className="mono m-0 max-h-64 overflow-auto rounded-md border border-line bg-surface-sunken p-3 text-[12px]">
          {q.data.css}
        </pre>
      )}
    </div>
  );
}

/** HIVE-165: colour leaves of tokens.json as `path → value` (nested objects are flattened). */
function colorLeaves(json: string | null): [string, string][] {
  if (!json) return [];
  const out: [string, string][] = [];
  const walk = (v: unknown, path: string) => {
    if (typeof v === 'string') {
      if (/^(#|rgb|hsl|oklch)/i.test(v)) out.push([path, v]);
    } else if (v && typeof v === 'object') {
      for (const [k, x] of Object.entries(v)) walk(x, path ? `${path}.${k}` : k);
    }
  };
  try {
    walk(JSON.parse(json), '');
  } catch {
    return [];
  }
  return out;
}

/** HIVE-165: phone view of the design system, stacked: colours, type, components, tokens. */
function DesignSystemStack({ project }: { project: string }) {
  const q = useDesignTokens(project, true);
  const colors = q.data ? colorLeaves(q.data.json) : [];
  return (
    <>
      <section aria-label="Farben" className="flex flex-col gap-2">
        <h3 className="heading m-0">Farben</h3>
        {q.isPending ? (
          <Skeleton className="h-12 w-full" />
        ) : colors.length === 0 ? (
          <p className="small m-0 text-ink-muted">Keine Farben synchronisiert.</p>
        ) : (
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {colors.map(([name, value]) => (
              <li key={name} className="flex min-w-0 items-center gap-3">
                <span className="h-8 w-8 shrink-0 rounded-md border border-line" style={{ background: value }} />
                <span className="mono min-w-0 flex-1 truncate">{name}</span>
                <span className="small mono text-ink-muted">{value}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section aria-label="Schrift" className="flex flex-col gap-2">
        <h3 className="heading m-0">Schrift</h3>
        <p className="heading m-0">Überschrift</p>
        <p className="m-0 text-ink">Fließtext für Beschreibungen und Karten</p>
        <p className="small m-0 text-ink-muted">Kleintext für Hinweise</p>
        <p className="mono m-0 text-ink-muted">Monospace HIVE-165</p>
      </section>
      <section aria-label="Komponenten" className="flex flex-col gap-2">
        <h3 className="heading m-0">Komponenten</h3>
        <Button>Button</Button>
        <Skeleton className="h-6 w-1/2" />
        <p className="small m-0 text-error">Fehlertext</p>
      </section>
    </>
  );
}

/** HIVE-105: how many files the server holds, when it was last compared, or why that failed; plus a manual trigger. */
function ago(iso: string): string {
  const min = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000));
  if (min < 1) return 'gerade eben';
  if (min < 60) return `vor ${min} Min`;
  return min < 1440 ? `vor ${Math.round(min / 60)} Std` : `vor ${Math.round(min / 1440)} Tg`;
}

/** HIVE-133: „Stand: dev · a1b2c3d · vor 3 Min · Quelle GitHub“; the machine fallback is flagged with its reason. */
function SyncStatus(p: { project: string; syncedAt: string | null; fileCount: number; syncError: string | null; stand: DesignStand | null; ticketRef: boolean }) {
  const sync = useDesignSyncNow(p.project);
  const error = sync.isError ? message(sync.error) : p.syncError;
  const stand = p.stand;
  const fallback = stand?.source === 'machine';
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line px-4 py-2">
      <p className="small m-0 flex flex-wrap items-center gap-2 text-ink-muted" aria-label="Stand">
        {stand?.ref || p.syncedAt ? (
          <>
            <span>
              Stand: {stand?.ref ?? 'unbekannt'}
              {stand?.commit ? ` · ${stand.commit.slice(0, 7)}` : ''}
              {p.syncedAt ? ` · ${ago(p.syncedAt)}` : ''}
            </span>
            <span className={`rounded-sm border px-2 ${fallback ? 'border-warning text-warning' : 'border-line'}`}>
              Quelle {fallback ? 'Rechner' : 'GitHub'}
            </span>
          </>
        ) : (
          <span>Noch nicht abgeglichen</span>
        )}
        <span>
          · {p.fileCount} {p.fileCount === 1 ? 'Datei' : 'Dateien'}
        </span>
      </p>
      {p.ticketRef && stand?.ref && (
        <p className="small m-0 text-ink-muted">Entwurf liegt auf dem Ticket-Branch, noch nicht in der Basis.</p>
      )}
      {!fallback && !p.ticketRef && !!stand?.machineDiffers && (
        <p role="status" className="small m-0 text-warning">
          Der Rechner hat in {stand.machineDiffers} {stand.machineDiffers === 1 ? 'Datei' : 'Dateien'} einen anderen Stand als GitHub. Angezeigt wird GitHub.
        </p>
      )}
      {fallback && stand?.fallbackReason && <p className="small m-0 text-warning">{stand.fallbackReason}, der Rechner liefert den Stand.</p>}
      {error && (
        <p role="alert" className="small m-0 text-error">
          {error}
        </p>
      )}
      <Button className="w-full sm:ml-auto sm:w-auto" disabled={sync.isPending} onClick={() => sync.mutate()}>
        {sync.isPending ? 'Gleiche ab…' : 'Jetzt abgleichen'}
      </Button>
    </div>
  );
}

export function DesignPage() {
  const { projectKey = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const gitRef = params.get('ref');
  const list = useDesignList(projectKey, gitRef);
  const mobile = useIsMobile();
  const navigate = useNavigate();
  const [tab, setTab] = useState<'entwuerfe' | 'system'>('entwuerfe');

  if (list.isPending)
    return (
      <div role="status" aria-label="Entwürfe laden" className="flex gap-4 p-4">
        <Skeleton className="h-40 w-64" />
        <Skeleton className="h-40 w-64" />
      </div>
    );
  if (list.isError) return <ErrorState message={message(list.error)} onRetry={() => void list.refetch()} />;
  const { drafts, syncedAt, fileCount, syncError, stand } = list.data;
  const status = (
    <SyncStatus
      project={projectKey}
      syncedAt={syncedAt}
      fileCount={fileCount ?? 0}
      syncError={syncError ?? null}
      stand={stand ?? null}
      ticketRef={!!gitRef}
    />
  );
  if (drafts.length === 0)
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        {status}
        <EmptyState
          icon={<Palette size={18} />}
          title="Noch keine Entwürfe"
          description="Sobald der Ordner design/ deines Repos von GitHub (oder vom Rechner) abgeglichen ist, erscheinen die Entwürfe hier."
        />
      </div>
    );
  const selected = drafts.find((d) => d.id === params.get('d')) ?? drafts[0]!;

  if (mobile) {
    const opened = drafts.find((d) => d.id === params.get('d'));
    const base: Record<string, string> = gitRef ? { ref: gitRef } : {};
    const back = () => {
      // Opening pushed a history entry, so going back returns to the list; a deep link just clears it.
      if ((window.history.state as { idx?: number } | null)?.idx) navigate(-1);
      else setParams(base, { replace: true });
    };
    return (
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden">
        {status}
        <div role="tablist" aria-label="Bereich" className="flex shrink-0 gap-2 border-b border-line px-4 py-2">
          {(['entwuerfe', 'system'] as const).map((t) => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={tab === t}
              onClick={() => setTab(t)}
              className={`h-11 flex-1 rounded-md border px-3 ${tab === t ? 'border-accent text-ink' : 'border-line text-ink-muted'}`}
            >
              {t === 'entwuerfe' ? 'Entwürfe' : 'Design-System'}
            </button>
          ))}
        </div>
        {tab === 'entwuerfe' ? (
          <nav aria-label="Entwürfe" className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
            {drafts.map((d) => (
              <MobileCard key={d.path} project={projectKey} draft={d} gitRef={gitRef} onOpen={() => setParams({ ...base, d: d.id })} />
            ))}
          </nav>
        ) : (
          <section aria-label="Design-System" className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
            <DesignSystemStack project={projectKey} />
            <h3 className="heading m-0">Design-Tokens (nur lesbar)</h3>
            <Tokens project={projectKey} />
          </section>
        )}
        {opened && <MobileViewer project={projectKey} draft={opened} gitRef={gitRef} onBack={back} />}
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
    {status}
    <div className="flex min-h-0 flex-1 gap-4 p-4">
      <nav aria-label="Entwürfe" className="flex w-[280px] shrink-0 flex-col gap-3 overflow-auto">
        {drafts.map((d) => (
          <button
            key={d.path}
            type="button"
            aria-current={d.id === selected.id}
            onClick={() => setParams(gitRef ? { d: d.id, ref: gitRef } : { d: d.id })}
            className={`flex flex-col gap-2 rounded-lg border bg-surface p-2 text-left transition duration-fast hover:bg-surface-hover ${
              d.id === selected.id ? 'border-accent' : 'border-line'
            }`}
          >
            <Thumb project={projectKey} draft={d} gitRef={gitRef} />
            <span className="flex items-baseline gap-2">
              <span className="mono text-ink-muted">{d.id}</span>
              <span className="text-ink">{d.name}</span>
            </span>
          </button>
        ))}
      </nav>
      <div className="flex min-w-0 flex-1 flex-col gap-4 overflow-auto">
        <h2 className="heading m-0">
          <span className="mono text-ink-muted">{selected.id}</span> {selected.name}
        </h2>
        <div className="h-[560px] overflow-hidden rounded-lg border border-line">
          <DraftFrame project={projectKey} path={selected.path} title={`Entwurf ${selected.id}`} gitRef={gitRef} />
        </div>
        <Screenshots project={projectKey} draft={selected} />
        <details>
          <summary className="heading cursor-pointer">Design-Tokens (nur lesbar)</summary>
          <div className="pt-2">
            <Tokens project={projectKey} />
          </div>
        </details>
      </div>
    </div>
    </div>
  );
}
