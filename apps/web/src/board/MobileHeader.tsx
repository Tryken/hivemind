import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ChevronDown, MoreHorizontal, X } from 'lucide-react';
import type { Project } from '@ab/shared';
import { AgentCountControl } from '../components/AgentCountControl';
import { PauseAllButton } from '../components/PauseAllButton';
import type { TypeFilter } from './logic';

const TYPES: { value: TypeFilter; label: string }[] = [
  { value: 'all', label: 'Alle' },
  { value: 'story', label: 'Story' },
  { value: 'bug', label: 'Bug' },
];

/** HIVE-173: phone header = project name (opens the project list) + one button for the actions sheet. */
export function MobileHeader({
  project,
  limitText,
  activeFilters,
  typeFilter,
  onTypeFilter,
  backlogCount,
  showBacklog,
  filters,
}: {
  project: Project;
  /** "5h-Limit erreicht …" or null */
  limitText: string | null;
  activeFilters: number;
  typeFilter: TypeFilter;
  onTypeFilter: (t: TypeFilter) => void;
  backlogCount: number;
  showBacklog: boolean;
  /** tag and epic filter bars */
  filters: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);
  const badge = activeFilters + (typeFilter !== 'all' ? 1 : 0);
  return (
    <div className="flex-none" data-testid="mobile-header">
      <div className="flex min-w-0 items-center gap-2 px-4 py-2">
        <h1 className="m-0 flex min-h-[44px] min-w-0 flex-1 items-center text-[18px] font-semibold">
          <Link
            to="/projekte"
            title="Projektauswahl öffnen"
            className="flex min-w-0 items-center gap-2 text-ink no-underline"
          >
            <span className="min-w-0 truncate">{project.name}</span>
            <ChevronDown size={14} className="flex-none text-ink-muted" aria-hidden />
            <span className="mono flex-none text-[12px] font-normal text-ink-muted">{project.key}</span>
          </Link>
        </h1>
        <button
          type="button"
          aria-label="Weitere Aktionen"
          aria-haspopup="dialog"
          onClick={() => setOpen(true)}
          className="relative inline-grid h-[44px] w-[44px] flex-none cursor-pointer place-items-center rounded-md border border-line bg-surface text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus-ring"
        >
          <MoreHorizontal size={20} />
          {badge > 0 && (
            <span className="absolute right-1 top-1 grid h-4 min-w-4 place-items-center rounded-full bg-accent px-1 text-[11px] font-semibold text-on-accent">
              {badge}
            </span>
          )}
        </button>
      </div>
      {(limitText || project.paused) && (
        <div
          role="status"
          className={`mx-4 mb-2 truncate rounded-sm px-3 py-1 text-[12px] ${
            limitText ? 'bg-wait-soft font-medium text-wait' : 'border border-line bg-surface text-ink-muted'
          }`}
        >
          {limitText ?? 'Alle Agenten angehalten'}
        </div>
      )}
      {open && (
        <div className="fixed inset-0 z-50">
          <button
            type="button"
            aria-label="Schließen"
            tabIndex={-1}
            className="absolute inset-0 cursor-default bg-black/50"
            onClick={() => setOpen(false)}
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Weitere Aktionen"
            className="absolute inset-x-0 bottom-0 flex max-h-[88%] flex-col rounded-t-lg border-t border-line bg-surface pb-8"
          >
            <div className="mx-auto mb-1 mt-2 h-1 w-10 flex-none rounded-sm bg-line" />
            <div className="flex min-h-[44px] flex-none items-center px-4 text-[16px] font-semibold">
              <span className="flex-1">Weitere Aktionen</span>
              <button
                type="button"
                aria-label="Schließen"
                onClick={() => setOpen(false)}
                className="inline-grid h-[44px] w-[44px] cursor-pointer place-items-center text-ink"
              >
                <X size={20} />
              </button>
            </div>
            <div className="flex flex-col gap-1 overflow-y-auto px-4 pb-4">
              <div className="mb-1 mt-3 text-[12px] font-semibold text-ink-muted">Steuerung</div>
              <div className="flex min-h-[48px] items-center">
                <PauseAllButton projectKey={project.key} paused={project.paused} pausedAt={project.pausedAt} />
              </div>
              <div className="flex min-h-[48px] items-center">
                <AgentCountControl project={project} />
              </div>
              <div className="mb-1 mt-3 text-[12px] font-semibold text-ink-muted">Filter</div>
              <div role="group" aria-label="Nach Typ filtern" className="flex gap-1">
                {TYPES.map((t) => (
                  <button
                    key={t.value}
                    type="button"
                    aria-pressed={typeFilter === t.value}
                    onClick={() => onTypeFilter(t.value)}
                    className={`h-[44px] flex-1 cursor-pointer rounded-md border text-[14px] ${
                      typeFilter === t.value
                        ? 'border-accent bg-accent-soft font-semibold text-accent-text'
                        : 'border-line text-ink-muted'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
              <div className="-mx-4 flex flex-col pb-2">{filters}</div>
              <div className="mb-1 mt-3 text-[12px] font-semibold text-ink-muted">Gehe zu</div>
              {showBacklog && (
                <Link
                  to={`/p/${project.key}/backlog`}
                  onClick={() => setOpen(false)}
                  className="flex min-h-[48px] items-center justify-between border-b border-line text-[15px] text-ink no-underline"
                >
                  <span>Backlog</span>
                  <span className="text-[13px] text-ink-muted">{backlogCount} ›</span>
                </Link>
              )}
              <Link
                to={`/p/${project.key}/chat`}
                onClick={() => setOpen(false)}
                className="flex min-h-[48px] items-center justify-between text-[15px] text-ink no-underline"
              >
                <span>Orchestrator</span>
                <span className="text-[13px] text-ink-muted">›</span>
              </Link>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
