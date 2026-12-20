import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeImage, net, Notification, safeStorage, shell, Tray } from 'electron';
import { execFile } from 'node:child_process';
import { createTrayNotifier } from '../tray-notify';
import { ConnectionMonitor } from '../connection';
import { agentActions } from '../agent-list';
import { AppLog } from '../app-log';
import { copyEntries, openFolderCommand, VIEW_LINES } from '../log-view';
import { applyAutostart as applyAutostartTo, withActualAutostart } from '../autostart';
import { acquireInstanceLock, writeUpdateMarker } from '../instance-lock';
import {
  decideWatchdog,
  emptyState,
  loadWatchdogState,
  MAX_RESTARTS,
  RESTART_WINDOW_MS,
  saveWatchdogState,
  taskArgs,
} from '../watchdog';
import { autoUpdater } from 'electron-updater';
import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { syncDesign } from '../design-sync';
import { hostname, platform } from 'node:os';
import WebSocket from 'ws';
import { dirname, join } from 'node:path';
import { parseStored, tunnelUrl, validateSettings, type Settings } from '../settings';
import { ensureToken, generateMachineToken, maskToken } from '../token';
import { TunnelClient, type TunnelSocket } from '../tunnel';
import { RunManager, type SdkLike } from '../runner';
import { osKill, osProcessList, ProcessReaper, spawnTracked } from '../reaper';
import { checkpoint, headSha, cleanupMergedWorktree, ensureBaseWorktree, ensureWorktree, git, mergeBaseIntoBranch, queuedGit } from '../git';
import { collectRepoDocs, syncRepoDocs, type HashStore } from '../repo-docs';
import { runHousekeeping } from '../housekeeping';
import { prewarm,runAgentInstall, setupDeps, type SetupOptions } from '../deps-cache';
import { claudeExecutable } from '../claude-path';
import { clearClaudeToken, setClaudeToken, withClaudeToken } from '../claude-token';
import { readFile } from 'node:fs/promises';
import { FILTER_SCRIPT } from '@ab/shared/runner';
import { statusLabel, type ConnectionState } from '../status';
import { checkPrerequisites, trayTooltip, unmetCount } from '../prerequisites';
import type { CleanupResult, MachineCleanupResponse, MachineHealth, PrerequisiteResult } from '@ab/shared';
import { createCleanupGate, measureHealth } from '../health';
import {
  decideUpdate,
  forceUpdate,
  isReleasePending,
  updateInterval,
  updateMessage,
  restartForUpdate,
  type UpdateInfo,
  type UpdatePhase,
} from '../update';

// Tray app: settings window, autostart, update prompt, tunnel (M3). Runner follows in M4.
const settingsFile = () => join(app.getPath('userData'), 'settings.json');
const tokenFile = () => join(app.getPath('userData'), 'machine-token.bin');
let token = '';
let tunnel: TunnelClient | null = null;
let settings: Settings;
let tray: Tray | null = null;
let win: BrowserWindow | null = null;
let state: ConnectionState = 'unconfigured';
let runningAgents = 0;
let pendingUpdate: UpdateInfo | null = null;

/**
 * HIVE-257: Testmodus für die Screenshot-Tests (apps/local-agent/e2e). HM_E2E = JSON {state, update?}.
 * Kein Server, kein Tray, kein Schlüsselbund, feste Voraussetzungs-Prüfung, fester Zeitstempel; nur Platzhalterdaten.
 */
const e2e = process.env.HM_E2E ? (JSON.parse(process.env.HM_E2E) as { state: ConnectionState; update?: UpdatePhase }) : null;
const E2E_TOKEN = 'PLATZHALTER-0000000000000000';
const E2E_PREREQS: PrerequisiteResult[] = [
  { id: 'git', label: 'Git', status: 'ok', version: '2.45.0' },
  { id: 'node', label: 'Node.js', status: 'ok', version: '22.12.0' },
  { id: 'pnpm', label: 'pnpm', status: 'ok', version: '9.15.0' },
  { id: 'gh', label: 'GitHub CLI', status: 'missing', hint: 'Installiere die GitHub CLI.', installCommand: 'winget install GitHub.cli' },
];

/** HIVE-155: app log in <userData>/logs, max 10 MB; the run flag shows whether the last exit was clean */
const applog = new AppLog(join(app.getPath('userData'), 'logs'));
const runFlag = join(app.getPath('userData'), 'running.flag');
const watchdogFile = join(app.getPath('userData'), 'watchdog.json');
const watchdogStart = process.argv.includes('--watchdog');
/** HIVE-232: run flag and start line are handled once the single instance lock is ours (a second start must not touch them) */
function markStarted(): boolean {
  let crashed = false;
  try {
    crashed = existsSync(runFlag);
    if (watchdogStart) {
      const r = decideWatchdog(crashed, loadWatchdogState(watchdogFile));
      saveWatchdogState(watchdogFile, r.state);
      if (r.action === 'stop') {
        applog.error(`Neustart-Wächter gestoppt: ${MAX_RESTARTS} Neustarts in ${RESTART_WINDOW_MS / 60_000} Minuten, die App stürzt dauerhaft ab`);
        new Notification({ title: 'Hivemind', body: 'Hivemind stürzt immer wieder ab und startet nicht mehr von selbst. Bitte starte die App von Hand und prüfe das Protokoll.' }).show();
      }
      if (r.action !== 'restart') return false;
      applog.warn(`Neustart-Wächter: App war abgestürzt, Neustart ${r.state.restarts.length} von ${MAX_RESTARTS} in ${RESTART_WINDOW_MS / 60_000} Minuten`);
    } else {
      saveWatchdogState(watchdogFile, emptyState()); // started by hand or autostart: loop protection is lifted
    }
    if (crashed) applog.warn('Letzter Lauf der App wurde nicht sauber beendet (Absturz, Abschuss oder Stromausfall)');
    writeFileSync(runFlag, new Date().toISOString());
  } catch {
    /* flag is best effort */
  }
  applog.info(`App gestartet · Version ${app.getVersion()} · ${platform()} · ${app.isPackaged ? 'installiert' : 'Entwicklung'}${watchdogStart ? ' · durch Wächter' : ''}`);
  return true;
}
process.on('uncaughtException', (e) => applog.error('Unbehandelte Ausnahme', e));
process.on('unhandledRejection', (e) => applog.error('Unbehandelte Ablehnung', e));
app.on('render-process-gone', (_e, _wc, d) => applog.error(`Renderer-Absturz: ${d.reason} (Code ${d.exitCode})`));
app.on('child-process-gone', (_e, d) => applog.error(`Prozess ${d.type} beendet: ${d.reason} (Code ${d.exitCode})`));
/** a second start that quits at once must not touch the log or run flag of the running app */
let secondInstance = false;
app.on('will-quit', () => {
  if (secondInstance) return;
  applog.info('App beendet (sauber)');
  try {
    unlinkSync(runFlag);
  } catch {
    /* already gone */
  }
});

/** after an update the new app waits for the old one to exit instead of quitting at once */
const updateMarker = join(app.getPath('userData'), 'update.marker');
const instanceLock = acquireInstanceLock({ request: (data) => app.requestSingleInstanceLock(data), marker: updateMarker });

function loadSettings(): Settings {
  const raw = existsSync(settingsFile()) ? readFileSync(settingsFile(), 'utf8') : null;
  return parseStored(raw, hostname());
}

/** Token lives encrypted with the OS key store (DPAPI on Windows), never in settings.json or logs. */
function loadToken(): string {
  if (e2e) return E2E_TOKEN;
  let stored: string | null = null;
  try {
    if (existsSync(tokenFile())) stored = safeStorage.decryptString(readFileSync(tokenFile()));
  } catch {
    stored = null;
  }
  const t = ensureToken(stored);
  if (t !== stored) saveToken(t);
  return t;
}

function saveToken(t: string) {
  writeFileSync(tokenFile(), safeStorage.encryptString(t), { mode: 0o600 });
}

/** HIVE-33: design/ of every known repo goes to the server (delta, over the tunnel) on change and on connect. */
const designStore: HashStore = {
  load: async (key) => readAllHashes()[key] ?? {},
  save: async (key, hashes) => writeFileSync(docHashFile(), JSON.stringify({ ...readAllHashes(), [key]: hashes })),
};

/** HIVE-94: base branch per repo (seen in run.start / docs.collect); design/ is read from origin/<base>. */
const basesFile = () => join(app.getPath('userData'), 'known-bases.json');
let knownBases: Record<string, string> = {};
function rememberBase(repo: string, base: unknown) {
  if (typeof base !== 'string' || !base || knownBases[repo] === base) return;
  knownBases = { ...knownBases, [repo]: base };
  try {
    writeFileSync(basesFile(), JSON.stringify(knownBases));
  } catch (e) {
    console.warn('Basis-Branch nicht gespeichert:', e);
  }
}

function syncDesignNow(repo: string, force = false) {
  if (!tunnel || state !== 'online') return Promise.resolve({ sent: 0, skipped: 0 });
  return syncDesign({
    repoPath: repo,
    store: designStore,
    force,
    base: knownBases[repo],
    baseWorktree: (r, b) => ensureBaseWorktree(r, b),
    request: (method, params) => (tunnel ? tunnel.request(method, params, 60_000) : Promise.reject(new Error('Keine Verbindung'))),
  });
}

/** HIVE-105: no watcher on the user's checkout; the source is always origin/<base> (`_base`), compared on connect, after merges and hourly. */
async function syncAllDesigns() {
  // the server knows every project of this machine; that also covers repos the app has not seen in a run yet
  let fromServer: string[] = [];
  try {
    const r = (await tunnel?.request('design.repos', {}, 30_000)) as { repos?: { repoPath: string; baseBranch?: string }[] } | undefined;
    for (const x of r?.repos ?? []) {
      if (typeof x.repoPath !== 'string' || !x.repoPath) continue;
      fromServer.push(x.repoPath);
      rememberRepo({ repoPath: x.repoPath, baseBranch: x.baseBranch }); // remembers and syncs
    }
  } catch (e) {
    console.warn('Projektliste vom Server nicht erhalten:', e);
    fromServer = [];
  }
  for (const repo of knownRepos) {
    if (fromServer.includes(repo)) continue;
    void syncDesignNow(repo).catch((e) => console.warn('Design-Sync fehlgeschlagen:', e));
  }
}
const DESIGN_SYNC_INTERVAL_MS = 60 * 60_000;
setInterval(() => void syncAllDesigns(), DESIGN_SYNC_INTERVAL_MS).unref();

/** HIVE-204: tray notices (questions, approvals, lost connection), switchable in the settings */
const trayNotify = createTrayNotifier({
  prefs: () => settings,
  show: (title, body) => {
    if (Notification.isSupported()) new Notification({ title, body }).show();
  },
});

function setState(next: ConnectionState) {
  const wasOnline = state === 'online';
  if (wasOnline && next !== 'online' && next !== 'unconfigured') trayNotify('disconnected');
  if (next !== state) applog.info(`Server: ${next === 'online' ? 'verbunden' : `getrennt (${next})`}`);
  state = next;
  if (next !== 'online') clearClaudeToken(); // HIVE-36: no tunnel, no central token (e.g. revoked machine)
  if (next === 'online' && !wasOnline) {
    setTimeout(() => void syncAllDesigns(), 500);
    setTimeout(reportHealth, 2_000);
    setTimeout(() => void syncLog(), 3_000);
    // the server keeps the rate windows in memory only: after its restart (or ours) report them right away
    setTimeout(() => void runner.pollUsage(true), 5_000);
    reconcileRuns();
  }
  refreshTray();
  monitor.setState(next);
  win?.webContents.send('tunnel:state', state);
  win?.webContents.send('connection:info', monitor.snapshot());
}

/** HIVE-199: offline reason, last-connected stamp and reconnect */
const lastConnectedFile = () => join(app.getPath('userData'), 'last-connected.txt');
const monitor = new ConnectionMonitor({
  load: () => {
    try {
      return existsSync(lastConnectedFile()) ? readFileSync(lastConnectedFile(), 'utf8').trim() || null : null;
    } catch {
      return null;
    }
  },
  save: (iso) => {
    try {
      writeFileSync(lastConnectedFile(), iso);
    } catch (e) {
      console.warn('Zeitpunkt der letzten Verbindung nicht gespeichert:', e);
    }
  },
  networkOnline: () => (e2e ? true : net.isOnline()),
  now: e2e ? () => new Date('2026-01-15T10:00:00Z') : undefined,
  // source of "Update läuft": the app's own update download/install (the server sends no such signal)
  updating: () => updatePhase.phase === 'downloading',
  reconnect: () => startTunnel(),
});

/** HIVE-40: output filter for noisy commands, written next to the settings (a real file outside app.asar). */
let filterPath: string | undefined;
function outputFilter(): string | undefined {
  if (filterPath) return filterPath;
  try {
    const p = join(app.getPath('userData'), 'hm-output-filter.cjs');
    writeFileSync(p, FILTER_SCRIPT);
    filterPath = p;
  } catch (e) {
    console.warn('Ausgabe-Filter nicht geschrieben:', e);
  }
  return filterPath;
}

/** HIVE-58: SHA-256 of the repo docs already sent, per repo folder (one JSON file next to the settings). */
const docHashFile = () => join(app.getPath('userData'), 'doc-hashes.json');
const readAllHashes = (): Record<string, Record<string, string>> => {
  try {
    return existsSync(docHashFile()) ? (JSON.parse(readFileSync(docHashFile(), 'utf8')) as never) : {};
  } catch {
    return {};
  }
};
const docHashStore: HashStore = {
  load: async (repo) => readAllHashes()[repo] ?? {},
  save: async (repo, hashes) => writeFileSync(docHashFile(), JSON.stringify({ ...readAllHashes(), [repo]: hashes })),
};

/** HIVE-82: inputs for the dependency cache (pnpm version from package.json "packageManager") */
async function depsOptions(
  dir: string,
  repo: string,
  base: string,
  note?: (text: string) => void,
  signal?: AbortSignal,
): Promise<SetupOptions> {
  let pnpmVersion = '';
  try {
    pnpmVersion = String(JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).packageManager ?? '');
  } catch {
    // unknown pnpm version: key still depends on lockfile and Node major
  }
  const baseLock = await git(repo, ['show', `origin/${base}:pnpm-lock.yaml`]).catch(() => null);
  return { dir, git, baseLock, pnpmVersion, nodeMajor: process.versions.node.split('.')[0]!, note, signal };
}

/** F-11 runner: Agent SDK loaded on first use (ESM, shipped unbundled). */
// HIVE-54: tracks each run's process tree and kills what is left when it ends
const reaper = new ProcessReaper({ list: osProcessList(), kill: osKill() });

const runner = new RunManager({
  sdk: () => import('@anthropic-ai/claude-agent-sdk') as unknown as Promise<SdkLike>,
  spawnProcess: (options, runId) => spawnTracked(reaper, { ...options, env: withClaudeToken(options.env) }, runId),
  cleanupProcesses: async (runId) => void (await reaper.reap(runId)),
  request: (method, params, timeoutMs) =>
    tunnel ? tunnel.request(method, params, timeoutMs) : Promise.reject(new Error('Keine Verbindung')),
  checkpoint: (dir, key, branch, base, step) => checkpoint(dir, key, branch, base, step),
  headSha: (dir) => headSha(dir),
  cleanupWorktree: (repo, branch, base) => cleanupMergedWorktree(repo, branch, base),
  syncDocs: async (p) => {
    rememberBase(p.repoPath, p.baseBranch);
    // after a merge the new design files go up as well
    void syncDesignNow(p.repoPath).catch((e) => console.warn('Design-Sync fehlgeschlagen:', e));
    return syncRepoDocs({
      repoPath: p.repoPath,
      base: p.baseBranch,
      runId: p.runId,
      run: git,
      store: docHashStore,
      request: (method, params) =>
        tunnel ? tunnel.request(method, params) : Promise.reject(new Error('Keine Verbindung')),
    });
  },
  // fresh worktrees get their dependencies before the agent starts (HIVE: Worktree sofort startklar)
  ensureWorktree: async (repo, branch, base, note, signal) => {
    // HIVE-155: setup notes (cache hit, install, timeout, removed locks) go to the app log
    const logged = (text: string) => {
      applog.info(`Arbeitsordner ${branch}: ${text}`);
      note?.(text);
    };
    const dir = await ensureWorktree(repo, branch, base, undefined, undefined, logged, signal);
    const problem = await setupDeps(await depsOptions(dir, repo, base, logged, signal));
    if (problem) {
      applog.warn(`Arbeitsordner ${branch}: ${problem}`);
      console.warn(problem);
      note?.(problem);
    }
    return dir;
  },
  mergeBase: (dir, branch, base, signal, note) => mergeBaseIntoBranch(dir, branch, base, git, signal, note),
  baseWorktree: async (repo, base, note, signal) => {
    const dir = await ensureBaseWorktree(repo, base, undefined, undefined, note, signal);
    // HIVE-82: warm the install cache for the fresh origin/<base> in the background
    void depsOptions(dir, repo, base, undefined, undefined).then(prewarm, () => undefined);
    return dir;
  },
  // HIVE-82: agent installs go through the install lock
  agentInstall: (dir, command, note, signal) => runAgentInstall({ dir, git, command, note, signal }),
  readFile: (p) => readFile(p),
  filterScript: outputFilter,
  claudePath: () => claudeExecutable((id) => require.resolve(id)),
  log: (m) => console.warn(m),
  event: (m, level) => applog.write(level ?? 'INFO', m),
  onChange: (n) => {
    const wasBusy = runningAgents > 0;
    runningAgents = n;
    refreshTray();
    if (wasBusy && n === 0) onAgentsIdle();
  },
});

// HIVE-65/79: at start and every 15 minutes ask the SDK for the rate windows (experimental; failures are logged)
setTimeout(() => void runner.pollUsage(), 10_000).unref();
setInterval(() => void runner.pollUsage(), 15 * 60_000).unref();

/** HIVE-64: ends runs the server no longer knows as running here (on connect and every 60 s). */
function reconcileRuns() {
  if (state !== 'online') return;
  runner.reconcile().catch(() => undefined);
}
setInterval(reconcileRuns, 60_000).unref();

function startTunnel() {
  tunnel?.stop();
  tunnel = null;
  if (e2e) {
    state = e2e.state;
    monitor.setState(e2e.state);
    return;
  }
  if (!settings.serverUrl) return setState('unconfigured');
  tunnel = new TunnelClient({
    url: tunnelUrl(settings.serverUrl),
    token,
    appVersion: app.getVersion(),
    connect: (url, headers) => new WebSocket(url, { headers }) as unknown as TunnelSocket,
    handlers: {
      ping: () => ({ pong: true }),
      'machine.info': () => ({
        appVersion: app.getVersion(),
        platform: platform(),
        hostname: settings.machineName,
        settings: {
          serverUrl: settings.serverUrl,
          machineName: settings.machineName,
          autostart: settings.autostart,
          autoUpdate: settings.autoUpdate,
          logToServer: settings.logToServer,
        },
        machineTokenSet: token.length > 0,
        // HIVE-155: last log lines and errors, masked, so a crash can be looked at without access to the PC
        log: { tail: applog.tail(40), errors: applog.tail(20, true) },
      }),
      'claude.token': (params) => {
        setClaudeToken((params as { token?: unknown } | undefined)?.token);
        return { ok: true };
      },
      'app.update': (params) =>
        forceUpdate({
          packaged: app.isPackaged,
          autoUpdate: settings.autoUpdate,
          requireAutoUpdate: (params as { requireAutoUpdate?: boolean } | undefined)?.requireAutoUpdate !== false,
          runningAgents,
          activeTickets: runner.activeTickets,
          current: app.getVersion(),
          check: async () => {
            const r = await autoUpdater.checkForUpdates();
            return r ? { version: r.updateInfo.version, download: r.downloadPromise ?? undefined } : null;
          },
          // give the answer a moment to reach the server before the app quits
          install: () => setTimeout(() => installSilently(), 1500),
        }),
      'docs.collect': (params) => {
        const p = params as { repoPath: string; baseBranch: string; force?: boolean };
        rememberBase(p.repoPath, p.baseBranch);
        return collectRepoDocs({
          repoPath: p.repoPath,
          base: p.baseBranch,
          run: queuedGit(git),
          store: docHashStore,
          force: p.force === true,
        });
      },
      'design.collect': (params) => {
        const p = params as { repoPath?: unknown; baseBranch?: unknown; force?: boolean };
        if (typeof p?.repoPath !== 'string') throw new Error('repoPath fehlt');
        rememberBase(p.repoPath, p.baseBranch);
        return syncDesignNow(p.repoPath, p.force === true);
      },
      'machine.cleanup': () => cleanupNow(),
      // HIVE-249: connector sets "Protokoll an den Server senden" / autostart on this machine
      'machine.settings': (params) => {
        const p = params as { logToServer?: unknown; autostart?: unknown } | undefined;
        const next = { ...settings };
        if (typeof p?.logToServer === 'boolean') next.logToServer = p.logToServer;
        if (typeof p?.autostart === 'boolean') next.autostart = p.autostart;
        const result = validateSettings(next);
        if (!result.ok) throw new Error('Einstellungen ungültig');
        settings = result.settings;
        writeFileSync(settingsFile(), JSON.stringify(settings, null, 2));
        applyAutostart();
        return { logToServer: settings.logToServer, autostart: settings.autostart };
      },
      'run.start': (params) => {
        rememberRepo(params);
        return runner.start(params);
      },
      'run.stop': (params) => runner.stop(params),
      'notify': (params) => {
        const kind = (params as { kind?: unknown } | null)?.kind;
        if (kind === 'question' || kind === 'permission') trayNotify(kind);
        return { ok: true };
      },
    },
    onState: setState,
  });
  tunnel.start();
}

function applyAutostart() {
  applyAutostartTo(app, settings.autostart, app.isPackaged);
  // HIVE-232: the watchdog task follows the autostart setting (Windows only, no admin rights needed)
  if (app.isPackaged && platform() === 'win32') {
    execFile('schtasks', taskArgs(settings.autostart, app.getPath('exe')), { windowsHide: true }, (err) => {
      if (err && settings.autostart) applog.warn(`Neustart-Wächter konnte nicht eingerichtet werden: ${err.message.split('\n')[0]}`);
    });
  }
}

/** Repo paths seen in run.start (the app has no project list of its own); only paths, no secrets. */
const reposFile = () => join(app.getPath('userData'), 'known-repos.json');
function loadRepos(): string[] {
  try {
    const v: unknown = JSON.parse(readFileSync(reposFile(), 'utf8'));
    return Array.isArray(v) ? v.filter((p): p is string => typeof p === 'string') : [];
  } catch {
    return [];
  }
}
function rememberRepo(params: unknown) {
  const p = (params as { repoPath?: unknown } | null)?.repoPath;
  if (typeof p !== 'string' || !p) return;
  rememberBase(p, (params as { baseBranch?: unknown }).baseBranch);
  if (!knownRepos.includes(p)) {
    knownRepos = [...knownRepos, p].slice(-20);
    writeFileSync(reposFile(), JSON.stringify(knownRepos));
  }
  void syncDesignNow(p).catch((e) => console.warn('Design-Sync fehlgeschlagen:', e));
}

let knownRepos: string[] = [];

/** HIVE-129: result of the last tidy-up survives restarts (paths and counts only). */
const cleanupFile = () => join(app.getPath('userData'), 'last-cleanup.json');
let lastCleanup: CleanupResult | null | undefined;
function getLastCleanup(): CleanupResult | null {
  if (lastCleanup !== undefined) return lastCleanup;
  try {
    lastCleanup = JSON.parse(readFileSync(cleanupFile(), 'utf8')) as CleanupResult;
  } catch {
    lastCleanup = null;
  }
  return lastCleanup;
}
function setLastCleanup(r: CleanupResult) {
  lastCleanup = r;
  try {
    writeFileSync(cleanupFile(), JSON.stringify(r));
  } catch (e) {
    console.warn('Aufräum-Ergebnis nicht gespeichert:', e);
  }
}

const collectHealth = async (): Promise<MachineHealth> =>
  measureHealth(knownRepos, getLastCleanup(), await runPrereqCheck());

/** Pushes the current health to the server (connect, every 15 min, after a tidy-up). Failures are ignored. */
function reportHealth() {
  if (state !== 'online' || !tunnel) return;
  void collectHealth()
    .then((h) => tunnel?.request('machine.health.report', h))
    .catch(() => undefined);
}
setInterval(reportHealth, 15 * 60_000).unref();

/**
 * HIVE-155: with "Protokoll an den Server senden" on, new (already masked) log entries go to the server
 * every 30 s and at connect. The cursor (first line of the last sent entry) survives restarts.
 */
const logCursorFile = () => join(app.getPath('userData'), 'log-sent.txt');
let syncingLog = false;
async function syncLog() {
  if (!settings.logToServer || state !== 'online' || !tunnel || syncingLog) return;
  syncingLog = true;
  try {
    let cursor: string | null = null;
    try {
      cursor = readFileSync(logCursorFile(), 'utf8') || null;
    } catch {
      // first sync
    }
    const lines = applog.since(cursor, 500);
    if (!lines.length) return;
    await tunnel.request('machine.log.push', { lines });
    writeFileSync(logCursorFile(), lines[lines.length - 1]?.split('\n')[0] ?? '');
  } catch {
    // retried at the next tick
  } finally {
    syncingLog = false;
  }
}
setInterval(() => void syncLog(), 30_000).unref();

/** HIVE-129: "Jetzt aufräumen". Never while an agent runs; errors end up in the result and the log. */
const cleanupGate = createCleanupGate(
  () => runner.activeTickets,
  async () => {
    const result = await runHousekeeping(
      Object.fromEntries(Object.entries(knownBases).filter(([r]) => knownRepos.includes(r))),
      new Set(),
      { log: (m) => console.warn(m) },
      'manual',
    );
    setLastCleanup(result);
    return collectHealth();
  },
);
async function cleanupNow(): Promise<MachineCleanupResponse> {
  const r = await cleanupGate();
  return r.result === 'busy' ? r : { result: 'done', health: r.value };
}

let unmetPrereqs = 0;
let prereqRun: Promise<PrerequisiteResult[]> | null = null;

/** Runs all checks (shared between concurrent callers) and updates the tray warning. */
function runPrereqCheck(): Promise<PrerequisiteResult[]> {
  if (e2e) return Promise.resolve(E2E_PREREQS);
  prereqRun ??= checkPrerequisites(knownRepos)
    .then((results) => {
      unmetPrereqs = unmetCount(results);
      refreshTray();
      return results;
    })
    .finally(() => (prereqRun = null));
  return prereqRun;
}

function refreshTray() {
  if (!tray) return;
  const label = statusLabel(state, runningAgents);
  tray.setToolTip(trayTooltip(`Hivemind · ${label}`, unmetPrereqs));
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label, enabled: false },
      ...(unmetPrereqs > 0
        ? [{ label: `⚠ ${trayTooltip('', unmetPrereqs).slice(3)}`, click: openSettings }]
        : []),
      { type: 'separator' },
      { label: 'Einstellungen öffnen', click: openSettings },
      { label: 'Nach Updates suchen', click: () => checkSafely() },
      { type: 'separator' },
      { label: 'Hivemind beenden', click: () => app.quit() },
    ]),
  );
}

function openSettings() {
  if (win) return win.focus();
  win = new BrowserWindow({
    width: 460,
    height: 820,
    resizable: false,
    title: 'Hivemind',
    icon: join(__dirname, '../assets/icon.png'),
    backgroundColor: '#0d0e11',
    webPreferences: { preload: join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true },
  });
  win.removeMenu();
  void win.loadFile(join(__dirname, '../static/settings.html'));
  win.on('closed', () => (win = null));
}

/** HIVE-233: the full log in its own window (no terminal) */
let logWin: BrowserWindow | null = null;
function openLogWindow() {
  if (logWin) return logWin.focus();
  logWin = new BrowserWindow({
    width: 900,
    height: 640,
    minWidth: 480,
    minHeight: 320,
    title: 'Hivemind Protokoll',
    icon: join(__dirname, '../assets/icon.png'),
    backgroundColor: '#0d0e11',
    webPreferences: { preload: join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true },
  });
  logWin.removeMenu();
  void logWin.loadFile(join(__dirname, '../static/log.html'));
  logWin.on('closed', () => (logWin = null));
}

/** silent NSIS install (no installer window), app restarts afterwards */
function installSilently() {
  // stop agents and the tunnel first, so the old app is gone quickly when the installer starts the new one
  void restartForUpdate({
    note: (t) => applog.info(t),
    writeMarker: () => writeUpdateMarker(updateMarker),
    stopTunnel: () => tunnel?.stop(),
    reapAll: () => reaper.reapAll(),
    quitAndInstall: () => {
      reaped = true;
      autoUpdater.quitAndInstall(true, true);
    },
  });
}

async function promptUpdate(info: UpdateInfo) {
  const { title, detail } = updateMessage(info);
  const { response } = await dialog.showMessageBox({
    type: 'info',
    title: 'Update verfügbar',
    message: title,
    detail,
    buttons: ['Jetzt aktualisieren', 'Später'],
    defaultId: 0,
    cancelId: 1,
  });
  if (response === 0) installSilently();
}

let updatePhase: UpdatePhase = e2e?.update ?? { phase: 'idle' };
function setUpdatePhase(next: UpdatePhase) {
  updatePhase = next;
  win?.webContents.send('update:state', updatePhase);
}

function setupUpdater() {
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = false;
  // a pre-release build also offers newer pre-releases (electron-updater default), a release only releases
  autoUpdater.on('checking-for-update', () => {
    applog.info('Update: geprüft');
    setUpdatePhase({ phase: 'checking' });
  });
  autoUpdater.on('update-not-available', () => {
    applog.info('Update: keine neuere Version');
    setUpdatePhase({ phase: 'none' });
  });
  autoUpdater.on('update-available', (info) => {
    applog.info(`Update: Version ${info.version} wird heruntergeladen`);
    setUpdatePhase({ phase: 'downloading', version: info.version, percent: 0 });
  });
  autoUpdater.on('download-progress', (p) =>
    setUpdatePhase({ phase: 'downloading', version: pendingVersion(), percent: p.percent }),
  );
  autoUpdater.on('error', (err) => reportUpdateError(err));
  autoUpdater.on('update-downloaded', (info) => {
    setUpdatePhase({ phase: 'ready', version: info.version });
    const decision = decideUpdate(app.getVersion(), info, runningAgents, undefined, settings.autoUpdate);
    applog.info(
      `Update: Version ${info.version} heruntergeladen · ${
        decision === 'ignore' ? 'abgelehnt (nicht neuer oder übersprungen)' : decision === 'wait-for-agents' ? 'wartet auf laufende Agenten' : decision === 'install' ? 'wird installiert' : 'Nachfrage an den Nutzer'
      }`,
    );
    if (decision === 'prompt') void promptUpdate(info);
    if (decision === 'install') installSilently();
    if (decision === 'wait-for-agents') pendingUpdate = info;
  });
  if (app.isPackaged) {
    checkSafely();
    scheduleUpdateChecks();
  }
}

let retryTimer: NodeJS.Timeout | undefined;
/** 404 on latest.yml/installer = release still uploading: not an error, retry in 2 minutes. */
function reportUpdateError(err: Error) {
  const message = err.message.split('\n')[0]!;
  if (!isReleasePending(err.message)) {
    applog.error('Update fehlgeschlagen', err);
    return setUpdatePhase({ phase: 'error', message });
  }
  applog.info('Update wird noch gebaut (Release noch nicht fertig), neue Prüfung in 2 Minuten');
  setUpdatePhase({ phase: 'pending' });
  clearTimeout(retryTimer);
  retryTimer = setTimeout(() => checkSafely(), 2 * 60 * 1000);
}

/** checkForUpdates never rejects unhandled: errors go through reportUpdateError */
function checkSafely() {
  autoUpdater.checkForUpdates().catch((err: Error) => reportUpdateError(err));
}

let updateTimer: NodeJS.Timeout | undefined;
/** re-armed when the auto-update setting changes */
function scheduleUpdateChecks() {
  if (updateTimer) clearInterval(updateTimer);
  updateTimer = setInterval(() => checkSafely(), updateInterval(settings.autoUpdate));
}

function pendingVersion(): string {
  return updatePhase.phase === 'downloading' ? updatePhase.version : '';
}

/** Settings window buttons */
ipcMain.handle('update:state', () => (app.isPackaged || e2e ? updatePhase : { phase: 'dev' }));
ipcMain.handle('update:check', () => {
  if (!app.isPackaged) return setUpdatePhase({ phase: 'dev' });
  checkSafely();
});
ipcMain.handle('update:install', async () => {
  if (updatePhase.phase !== 'ready') return;
  if (runningAgents > 0) {
    const { response } = await dialog.showMessageBox({
      type: 'warning',
      title: 'Agenten laufen',
      message: `${runningAgents} Agent${runningAgents === 1 ? '' : 'en'} arbeiten gerade.`,
      detail: 'Beim Aktualisieren werden sie abgebrochen und später neu gestartet.',
      buttons: ['Trotzdem aktualisieren', 'Abbrechen'],
      defaultId: 1,
      cancelId: 1,
    });
    if (response !== 0) return;
  }
  installSilently();
});

/** Called by the runner (M4) when the last agent finished. */
export function onAgentsIdle() {
  const next = pendingUpdate;
  pendingUpdate = null;
  if (!next) return;
  if (settings.autoUpdate) installSilently();
  else void promptUpdate(next);
}

/** HIVE-200: running agents list in the settings window */
const agentList = agentActions({
  runner,
  serverUrl: () => settings?.serverUrl ?? '',
  openExternal: (url) => shell.openExternal(url),
});
ipcMain.handle('agents:list', () => agentList.list());
ipcMain.handle('agents:stop', (_e, runId: unknown) => agentList.stop(runId));
ipcMain.handle('agents:open-ticket', (_e, ticketKey: unknown) => agentList.openTicket(ticketKey));

ipcMain.handle('log:open', async (_e, folder: unknown) => {
  if (folder === true) {
    const { command, args } = openFolderCommand(process.platform, dirname(applog.file));
    execFile(command, args, () => undefined); // explorer.exe exits 1 even on success
    return;
  }
  openLogWindow();
});
ipcMain.handle('log:copy-text', (_e, text: unknown) => {
  if (typeof text === 'string' && text.length <= 5_000_000) clipboard.writeText(text);
});
ipcMain.handle('log:view', (_e, errorsOnly: unknown) => applog.view(VIEW_LINES, errorsOnly === true));
ipcMain.handle('log:copy', (_e, errorsOnly: unknown) => copyEntries(applog.view(VIEW_LINES, errorsOnly === true), clipboard));
ipcMain.handle('text:copy', (_e, text: unknown) => {
  if (typeof text === 'string' && text.length <= 200) clipboard.writeText(text);
});
ipcMain.handle('prereq:check', () => runPrereqCheck().catch(() => null));
ipcMain.handle('settings:load', () => withActualAutostart(settings, app, app.isPackaged));
ipcMain.handle('app:version', () => app.getVersion());
ipcMain.handle('tunnel:state', () => state);
ipcMain.handle('connection:info', () => monitor.snapshot());
ipcMain.handle('connection:reconnect', () => monitor.reconnect());
ipcMain.handle('token:masked', () => maskToken(token));
ipcMain.handle('token:copy', () => clipboard.writeText(token));
ipcMain.handle('token:regenerate', () => {
  token = generateMachineToken();
  saveToken(token);
  startTunnel();
});
ipcMain.handle('settings:save', (_e, input: unknown) => {
  const result = validateSettings(input);
  if (!result.ok) return result;
  settings = result.settings;
  writeFileSync(settingsFile(), JSON.stringify(settings, null, 2));
  applyAutostart();
  startTunnel();
  if (app.isPackaged) scheduleUpdateChecks();
  // switched auto-update on while a downloaded version waits: install now if nothing runs
  if (settings.autoUpdate && updatePhase.phase === 'ready' && runningAgents === 0) installSilently();
  return result;
});

app.on('second-instance', (_e, _argv, _cwd, data) => {
  // a new app waiting for this one to exit after an update is no user start
  if ((data as { retry?: number } | undefined)?.retry) return;
  openSettings();
});
let reaped = false;
app.on('before-quit', (e) => {
  tunnel?.stop();
  // HIVE-54: never leave agent processes behind when the app closes (also before an update installs)
  if (reaped || !reaper.tracked) return;
  e.preventDefault();
  reaped = true;
  void reaper.reapAll().finally(() => app.quit());
});
app.on('window-all-closed', () => {
  /* stay in the tray */
});

/** HIVE-56: an install in an admin folder (e.g. Program Files) cannot update silently; tell the user once to reinstall */
async function warnOldInstall() {
  if (!app.isPackaged) return;
  const probe = join(dirname(app.getPath('exe')), `.hm-write-test-${process.pid}`);
  try {
    writeFileSync(probe, '');
    unlinkSync(probe);
    return;
  } catch {
    /* not writable: fall through to the notice */
  }
  const marker = join(app.getPath('userData'), 'reinstall-hint.shown');
  if (existsSync(marker)) return;
  writeFileSync(marker, new Date().toISOString());
  await dialog.showMessageBox({
    type: 'info',
    title: 'Bitte einmal neu installieren',
    message: 'Bitte installiere Hivemind einmal neu.',
    detail:
      'Diese Installation liegt in einem geschützten Ordner. Stille Updates brauchen dort Administratorrechte. Lade den aktuellen Installer herunter und führe ihn aus; danach laufen Updates ohne Abfrage.',
    buttons: ['OK'],
  });
}

void Promise.all([app.whenReady(), instanceLock]).then(([, locked]) => {
  if (!locked) {
    secondInstance = true;
    app.quit();
    return;
  }
  if (!markStarted()) {
    // watchdog check with nothing to do (clean exit, loop protection): leave without a trace in the log
    secondInstance = true;
    app.quit();
    return;
  }
  settings = loadSettings();
  token = loadToken();
  if (!e2e) {
    tray = new Tray(nativeImage.createFromPath(join(__dirname, '../assets/tray.png')));
    tray.on('click', openSettings);
  }
  knownRepos = loadRepos();
  try {
    knownBases = JSON.parse(readFileSync(basesFile(), 'utf8')) as Record<string, string>;
  } catch {
    knownBases = {};
  }
  // HIVE-94: regular fetch of origin/<base>; changed design files go up (delta), docs come with the next merge/rebuild
  setInterval(() => {
    for (const repo of knownRepos) {
      if (knownBases[repo]) void syncDesignNow(repo).catch((e) => console.warn('Design-Sync fehlgeschlagen:', e));
    }
  }, 5 * 60_000).unref();
  void runPrereqCheck().catch(() => undefined); // non-blocking: only feeds the tray warning
  startTunnel();
  applyAutostart();
  setupUpdater();
  void warnOldInstall();
  // HIVE-122: merged worktrees, old dependency caches and .hm-trash
  void runHousekeeping(
    Object.fromEntries(Object.entries(knownBases).filter(([r]) => knownRepos.includes(r))),
    new Set(runner.activeTickets),
    { log: (m) => console.warn(m) },
  )
    .then((r) => {
      setLastCleanup(r);
      reportHealth();
    })
    .catch(() => undefined);
  if ((e2e || state === 'unconfigured') && !process.argv.includes('--hidden')) openSettings();
});
