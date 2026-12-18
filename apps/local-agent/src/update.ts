/** F-52: the user decides when to update; running agents are never cut off. */
export interface UpdateInfo {
  version: string;
  releaseNotes?: string | { note: string | null }[] | null;
}

export type UpdateDecision = 'prompt' | 'install' | 'wait-for-agents' | 'ignore';

/** HIVE-49: with auto-update on, a downloaded version installs without asking, but never while agents run. */
export function decideUpdate(
  current: string,
  info: UpdateInfo,
  runningAgents: number,
  skippedVersion?: string,
  autoUpdate = false,
): UpdateDecision {
  if (!isNewer(info.version, current) || info.version === skippedVersion) return 'ignore';
  if (runningAgents > 0) return 'wait-for-agents';
  return autoUpdate ? 'install' : 'prompt';
}

/** How often the app looks for updates: every 5 minutes with auto-update (like the server), else every 6 hours. */
export const updateInterval = (autoUpdate: boolean): number => (autoUpdate ? 5 : 6 * 60) * 60 * 1000;

/** Semver compare incl. pre-releases: 0.1.0-dev.2 > 0.1.0-dev.1, 0.1.0 > 0.1.0-dev.9. */
export function isNewer(candidate: string, current: string): boolean {
  return compareVersions(candidate, current) > 0;
}

export function compareVersions(a: string, b: string): number {
  const [ma, pa] = split(a);
  const [mb, pb] = split(b);
  for (let i = 0; i < 3; i++) if (ma[i] !== mb[i]) return ma[i]! - mb[i]!;
  if (!pa.length || !pb.length) return pb.length - pa.length; // release beats pre-release
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i];
    const y = pb[i];
    if (x === undefined || y === undefined) return x === undefined ? -1 : 1;
    if (x === y) continue;
    const nx = /^\d+$/.test(x);
    const ny = /^\d+$/.test(y);
    if (nx && ny) return Number(x) - Number(y);
    if (nx !== ny) return nx ? -1 : 1; // numeric identifiers sort first
    return x < y ? -1 : 1;
  }
  return 0;
}

function split(v: string): [number[], string[]] {
  const [main = '', pre = ''] = v.replace(/^v/, '').split(/-(.*)/s);
  const nums = main
    .split('.')
    .slice(0, 3)
    .map((n) => Number.parseInt(n, 10) || 0);
  while (nums.length < 3) nums.push(0);
  return [nums, pre ? pre.split('.') : []];
}

/** Settings window: what the update area shows. */
export type UpdatePhase =
  | { phase: 'idle' }
  | { phase: 'checking' }
  | { phase: 'none' }
  | { phase: 'downloading'; version: string; percent: number }
  | { phase: 'ready'; version: string }
  | { phase: 'pending' }
  | { phase: 'error'; message: string }
  | { phase: 'dev' };

export function updateLabel(s: UpdatePhase): string {
  switch (s.phase) {
    case 'idle':
      return '';
    case 'checking':
      return 'Suche nach Updates …';
    case 'none':
      return 'Du hast die neueste Version.';
    case 'downloading':
      return `Version ${s.version} wird geladen … ${Math.round(s.percent)} %`;
    case 'ready':
      return `Version ${s.version} ist bereit.`;
    case 'pending':
      return 'Update wird noch gebaut.';
    case 'error':
      return `Update fehlgeschlagen: ${s.message}`;
    case 'dev':
      return 'Updates gibt es nur in der installierten App.';
  }
}

/** The release exists but latest.yml or an installer file is not uploaded yet (HTTP 404). */
export function isReleasePending(message: string): boolean {
  return /\b404\b/.test(message) && /latest[\w-]*\.yml|\.exe|\.blockmap|releases\/download|Not Found/i.test(message);
}

/** Text for the update dialog: version plus a short, plain changelog. */
export function updateMessage(info: UpdateInfo): { title: string; detail: string } {
  const notes =
    typeof info.releaseNotes === 'string'
      ? info.releaseNotes
      : (info.releaseNotes ?? []).map((n) => n.note ?? '').join('\n');
  const plain = notes
    .replace(/<[^>]+>/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return {
    title: `Hivemind ${info.version} ist verfügbar`,
    detail: plain ? plain.slice(0, 800) : 'Diese Version enthält Verbesserungen und Fehlerbehebungen.',
  };
}

/** HIVE-190: cleaning up agents must never keep the installer from starting (the app then stays down). */
export const REAP_TIMEOUT_MS = 20_000;

export interface RestartDeps {
  writeMarker: () => void;
  stopTunnel: () => void;
  reapAll: () => Promise<unknown>;
  /** silent install + start of the new version (`quitAndInstall(true, true)`) */
  quitAndInstall: () => void;
  note: (text: string) => void;
  timeoutMs?: number;
}

/** Restart path after an update: marker, stop tunnel, reap agents (bounded), then install and relaunch. */
export async function restartForUpdate(d: RestartDeps): Promise<void> {
  d.note('Update: wird installiert, App startet neu');
  d.writeMarker();
  d.stopTunnel();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((res) => {
    timer = setTimeout(() => {
      d.note('Update: Aufräumen dauert zu lange, Installation startet trotzdem');
      res();
    }, d.timeoutMs ?? REAP_TIMEOUT_MS);
  });
  try {
    await Promise.race([d.reapAll().catch(() => undefined), timeout]);
  } finally {
    clearTimeout(timer);
  }
  d.quitAndInstall();
}

/** HIVE-49: what a forced update (from the server / connector) needs from the app */
export interface ForceUpdateDeps {
  packaged: boolean;
  autoUpdate: boolean;
  /** connector calls need the auto-update switch; a person clicking in the server UI does not */
  requireAutoUpdate: boolean;
  runningAgents: number;
  /** HIVE-64: ticket keys of the runs counted in `runningAgents` */
  activeTickets?: string[];
  current: string;
  /** look for a newer version; `download` resolves once it is downloaded */
  check: () => Promise<{ version: string; download?: Promise<unknown> } | null>;
  /** quit and install silently (called after the answer went out) */
  install: () => void;
}

export type ForceUpdateResult = {
  result: 'installing' | 'current' | 'busy' | 'disabled' | 'dev' | 'building';
  version?: string;
  activeTickets?: string[];
};

/** Only with auto-update on and no agent running; installs silently, never with a window. */
export async function forceUpdate(d: ForceUpdateDeps): Promise<ForceUpdateResult> {
  if (!d.packaged) return { result: 'dev' };
  if (d.requireAutoUpdate && !d.autoUpdate) return { result: 'disabled' };
  if (d.runningAgents > 0) return { result: 'busy', activeTickets: d.activeTickets ?? [] };
  try {
    const found = await d.check();
    if (!found || !isNewer(found.version, d.current)) return { result: 'current', version: d.current };
    await found.download;
    d.install();
    return { result: 'installing', version: found.version };
  } catch (err) {
    // HIVE-218: release exists but files are still uploading (404): not an error
    if (isReleasePending(err instanceof Error ? err.message : String(err))) return { result: 'building' };
    throw err;
  }
}
