/** HIVE-175: last opened board per device (localStorage, survives restarts). */
const KEY = 'ab.lastBoard';

export function getLastBoard(): string | null {
  try {
    const v = localStorage.getItem(KEY);
    return v && /^[A-Za-z0-9_-]+$/.test(v) ? v : null;
  } catch {
    return null;
  }
}

export function setLastBoard(projectKey: string): void {
  try {
    localStorage.setItem(KEY, projectKey);
  } catch {
    /* storage unavailable */
  }
}

export function clearLastBoard(projectKey?: string): void {
  try {
    if (!projectKey || localStorage.getItem(KEY) === projectKey) localStorage.removeItem(KEY);
  } catch {
    /* storage unavailable */
  }
}
