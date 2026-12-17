import type { Settings } from './settings';

/** Subset of Electron's login item API; on Windows it writes HKCU\...\Run (no admin rights). */
export interface LoginItems {
  getLoginItemSettings(): { openAtLogin: boolean };
  setLoginItemSettings(s: { openAtLogin: boolean; args?: string[] }): void;
}

/** Sets or removes the user's autostart entry. Only for installed builds. */
export function applyAutostart(items: LoginItems, enabled: boolean, packaged: boolean): void {
  if (!packaged) return;
  items.setLoginItemSettings({ openAtLogin: enabled, args: ['--hidden'] });
}

/** Settings as shown on open: the checkbox mirrors the real autostart entry. */
export function withActualAutostart(settings: Settings, items: LoginItems, packaged: boolean): Settings {
  if (!packaged) return settings;
  try {
    return { ...settings, autostart: items.getLoginItemSettings().openAtLogin };
  } catch {
    return settings;
  }
}
