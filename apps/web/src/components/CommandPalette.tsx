import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowRight,
  BookOpen,
  FolderKanban,
  MessageSquare,
  Monitor,
  Plus,
  Search,
  Settings,
  ShieldCheck,
  SquareKanban,
} from 'lucide-react';
import type { Board } from '@ab/shared';
import { useProjects } from '../api/board';
import { useUi } from '../stores/ui';

interface Item {
  group: string;
  label: string;
  hint?: string;
  icon: typeof Search;
  run: () => void;
}

/** F-43: Ctrl/Cmd+K from anywhere. Searches projects, cached tickets and actions. */
export function CommandPalette() {
  const open = useUi((s) => s.paletteOpen);
  const setOpen = useUi((s) => s.setPalette);
  const navigate = useNavigate();
  const qc = useQueryClient();
  const projects = useProjects();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen(!useUi.getState().paletteOpen);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [setOpen]);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActive(0);
    }
  }, [open]);

  const items = useMemo<Item[]>(() => {
    const go = (to: string) => () => navigate(to);
    const list: Item[] = [
      { group: 'Aktionen', label: 'Neues Ticket', icon: Plus, run: () => useUi.getState().openNewTicket() },
      { group: 'Aktionen', label: 'Projekt anlegen', icon: Plus, run: go('/?neu=1') },
      { group: 'Aktionen', label: 'Sicherheit und Zwei-Faktor', icon: ShieldCheck, run: go('/settings/security') },
      { group: 'Aktionen', label: 'Rechner verwalten', icon: Monitor, run: go('/machines') },
    ];
    for (const p of projects.data ?? []) {
      list.push({ group: 'Projekte', label: p.name, hint: p.key, icon: FolderKanban, run: go(`/p/${p.key}`) });
      list.push({
        group: 'Projekte',
        label: `${p.name}: Orchestrator`,
        hint: p.key,
        icon: MessageSquare,
        run: go(`/p/${p.key}/chat`),
      });
      list.push({
        group: 'Projekte',
        label: `${p.name}: Docs`,
        hint: p.key,
        icon: BookOpen,
        run: go(`/p/${p.key}/docs`),
      });
      list.push({
        group: 'Projekte',
        label: `${p.name}: Einstellungen`,
        hint: p.key,
        icon: Settings,
        run: go(`/p/${p.key}/settings`),
      });
    }
    for (const [, board] of qc.getQueriesData<Board>({ queryKey: ['board'] })) {
      for (const t of board?.tickets ?? []) {
        list.push({
          group: 'Tickets',
          label: t.title,
          hint: t.key,
          icon: SquareKanban,
          run: go(`/p/${board!.project.key}/t/${t.key}`),
        });
      }
    }
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, projects.data, navigate, qc]);

  const q = query.trim().toLowerCase();
  const filtered = items.filter((i) => !q || `${i.label} ${i.hint ?? ''}`.toLowerCase().includes(q)).slice(0, 50);
  const groups = [...new Set(filtered.map((i) => i.group))];

  const run = (item: Item | undefined) => {
    if (!item) return;
    setOpen(false);
    item.run();
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') setActive((a) => Math.min(filtered.length - 1, a + 1));
    else if (e.key === 'ArrowUp') setActive((a) => Math.max(0, a - 1));
    else if (e.key === 'Enter') run(filtered[active]);
    else if (e.key === 'Escape') setOpen(false);
    else return;
    e.preventDefault();
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-50 flex items-start justify-center bg-scrim pt-[12vh]"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onMouseDown={(e) => e.target === e.currentTarget && setOpen(false)}
        >
          <motion.div
            role="dialog"
            aria-label="Befehlspalette"
            initial={{ scale: 0.97, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0.98, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 420, damping: 32 }}
            className="w-[560px] max-w-[calc(100vw-32px)] overflow-hidden rounded-xl border border-line bg-surface-raised shadow-pop"
          >
            <div className="flex items-center gap-[10px] border-b border-line px-4 py-3 text-ink-muted">
              <Search size={16} />
              <input
                autoFocus
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setActive(0);
                }}
                onKeyDown={onKeyDown}
                placeholder="Suchen oder Befehl eingeben …"
                aria-label="Suche"
                className="flex-1 border-0 bg-transparent text-[15px] text-ink outline-none placeholder:text-ink-faint focus-visible:outline-none"
              />
              <kbd className="mono rounded-sm border border-line bg-surface-sunken px-[5px] text-[11px]">Esc</kbd>
            </div>
            <div role="listbox" className="max-h-[320px] overflow-y-auto p-[6px]">
              {filtered.length === 0 && (
                <div className="p-6 text-center text-[13px] text-ink-muted">Nichts gefunden für „{query}“</div>
              )}
              {groups.map((g) => (
                <div key={g}>
                  <div className="px-[10px] pb-1 pt-2 text-[12px] font-medium text-ink-muted">{g}</div>
                  {filtered
                    .map((item, index) => ({ item, index }))
                    .filter(({ item }) => item.group === g)
                    .map(({ item, index }) => (
                      <div
                        key={`${item.group}-${item.label}-${item.hint}`}
                        role="option"
                        aria-selected={index === active}
                        onMouseEnter={() => setActive(index)}
                        onClick={() => run(item)}
                        className={`flex h-9 cursor-pointer items-center gap-[10px] rounded-md px-[10px] ${index === active ? 'bg-surface-hover text-ink' : 'text-ink-muted'}`}
                      >
                        <item.icon size={16} />
                        <span className="flex-1 truncate text-[14px] text-ink">{item.label}</span>
                        {item.hint && <span className="mono text-[12px]">{item.hint}</span>}
                        {index === active && <ArrowRight size={14} />}
                      </div>
                    ))}
                </div>
              ))}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
