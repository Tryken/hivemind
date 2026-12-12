import { create } from 'zustand';

/** UI-only state (CLAUDE.md: Zustand for panels and overlays). Server data stays in TanStack Query. */
interface UiState {
  paletteOpen: boolean;
  bellOpen: boolean;
  setPalette: (open: boolean) => void;
  setBell: (open: boolean) => void;
  /** HIVE-22: board tag filter (AND), lower-case */
  tagFilter: string[];
  toggleTag: (tag: string) => void;
  clearTags: () => void;
}

export const useUi = create<UiState>((set) => ({
  paletteOpen: false,
  bellOpen: false,
  setPalette: (paletteOpen) => set({ paletteOpen, bellOpen: false }),
  setBell: (bellOpen) => set({ bellOpen }),
  tagFilter: [],
  toggleTag: (tag) =>
    set((s) => ({ tagFilter: s.tagFilter.includes(tag) ? s.tagFilter.filter((t) => t !== tag) : [...s.tagFilter, tag] })),
  clearTags: () => set({ tagFilter: [] }),
}));
