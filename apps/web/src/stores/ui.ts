import { create } from 'zustand';

const SIDEBAR_KEY = 'hivemind.sidebarCollapsed';
/** Below this window width the sidebar starts collapsed and opens as an overlay. */
export const NARROW_QUERY = '(max-width: 767px)';

const isNarrow = () => typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia(NARROW_QUERY).matches;

function readCollapsed(): boolean {
  try {
    const stored = localStorage.getItem(SIDEBAR_KEY);
    if (stored === 'true' || stored === 'false') return stored === 'true';
  } catch {
    /* storage unavailable */
  }
  return isNarrow();
}

function writeCollapsed(v: boolean) {
  try {
    localStorage.setItem(SIDEBAR_KEY, String(v));
  } catch {
    /* storage unavailable */
  }
}

/** UI-only state (CLAUDE.md: Zustand for panels and overlays). Server data stays in TanStack Query. */
interface UiState {
  paletteOpen: boolean;
  bellOpen: boolean;
  sidebarCollapsed: boolean;
  setPalette: (open: boolean) => void;
  setBell: (open: boolean) => void;
  /** HIVE-30: board filter by ticket type */
  typeFilter: 'all' | 'story' | 'bug';
  setTypeFilter: (f: 'all' | 'story' | 'bug') => void;
  /** HIVE-22: board tag filter (AND), lower-case */
  tagFilter: string[];
  toggleTag: (tag: string) => void;
  clearTags: () => void;
  setSidebarCollapsed: (collapsed: boolean) => void;
  toggleSidebar: () => void;
}

export const useUi = create<UiState>((set, get) => ({
  paletteOpen: false,
  bellOpen: false,
  sidebarCollapsed: readCollapsed(),
  setPalette: (paletteOpen) => set({ paletteOpen, bellOpen: false }),
  setBell: (bellOpen) => set({ bellOpen }),
  typeFilter: 'all',
  setTypeFilter: (typeFilter) => set({ typeFilter }),
  tagFilter: [],
  toggleTag: (tag) =>
    set((s) => ({ tagFilter: s.tagFilter.includes(tag) ? s.tagFilter.filter((t) => t !== tag) : [...s.tagFilter, tag] })),
  clearTags: () => set({ tagFilter: [] }),
  setSidebarCollapsed: (sidebarCollapsed) => {
    writeCollapsed(sidebarCollapsed);
    set({ sidebarCollapsed });
  },
  toggleSidebar: () => get().setSidebarCollapsed(!get().sidebarCollapsed),
}));
