import { create } from 'zustand';

/** UI-only state (CLAUDE.md: Zustand for panels and overlays). Server data stays in TanStack Query. */
interface UiState {
  paletteOpen: boolean;
  bellOpen: boolean;
  setPalette: (open: boolean) => void;
  setBell: (open: boolean) => void;
  /** HIVE-30: board filter by ticket type */
  typeFilter: 'all' | 'story' | 'bug';
  setTypeFilter: (f: 'all' | 'story' | 'bug') => void;
}

export const useUi = create<UiState>((set) => ({
  paletteOpen: false,
  bellOpen: false,
  setPalette: (paletteOpen) => set({ paletteOpen, bellOpen: false }),
  setBell: (bellOpen) => set({ bellOpen }),
  typeFilter: 'all',
  setTypeFilter: (typeFilter) => set({ typeFilter }),
}));
