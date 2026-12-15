/** F-40: theme mode chosen by the user; `system` follows the OS. */
export type ThemeMode = 'dark' | 'light' | 'system';
const KEY = 'ab-theme';

export function resolveTheme(mode: ThemeMode, prefersLight: boolean): 'dark' | 'light' {
  if (mode === 'system') return prefersLight ? 'light' : 'dark';
  return mode;
}

export function readStoredMode(storage: Pick<Storage, 'getItem'> | undefined): ThemeMode {
  try {
    const v = storage?.getItem(KEY);
    return v === 'light' || v === 'system' || v === 'dark' ? v : 'dark';
  } catch {
    return 'dark';
  }
}

export function applyTheme(mode: ThemeMode, root: HTMLElement = document.documentElement): void {
  const prefersLight = typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: light)').matches;
  root.classList.add('ab-theme-switching');
  const theme = resolveTheme(mode, prefersLight);
  root.dataset.theme = theme;
  root.style.colorScheme = theme;
  setTimeout(() => root.classList.remove('ab-theme-switching'), 320);
  try {
    localStorage.setItem(KEY, mode);
  } catch {
    /* storage may be unavailable (private mode) */
  }
}
