import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeImage, safeStorage, Tray } from 'electron';
import { autoUpdater } from 'electron-updater';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { hostname, platform } from 'node:os';
import WebSocket from 'ws';
import { join } from 'node:path';
import { parseStored, tunnelUrl, validateSettings, type Settings } from '../settings';
import { ensureToken, generateMachineToken, maskToken } from '../token';
import { TunnelClient, type TunnelSocket } from '../tunnel';
import { RunManager, type SdkLike } from '../runner';
import { ensureWorktree } from '../git';
import { claudeExecutable } from '../claude-path';
import { readFile } from 'node:fs/promises';
import { statusLabel, type ConnectionState } from '../status';
import { checkPrerequisites, trayTooltip, unmetCount } from '../prerequisites';
import type { PrerequisiteResult } from '@ab/shared';
import { decideUpdate, updateMessage, type UpdateInfo, type UpdatePhase } from '../update';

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

if (!app.requestSingleInstanceLock()) app.quit();

function loadSettings(): Settings {
  const raw = existsSync(settingsFile()) ? readFileSync(settingsFile(), 'utf8') : null;
  return parseStored(raw, hostname());
}

/** Token lives encrypted with the OS key store (DPAPI on Windows), never in settings.json or logs. */
function loadToken(): string {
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

function setState(next: ConnectionState) {
  state = next;
  refreshTray();
  win?.webContents.send('tunnel:state', state);
}

/** F-11 runner: Agent SDK loaded on first use (ESM, shipped unbundled). */
const runner = new RunManager({
  sdk: () => import('@anthropic-ai/claude-agent-sdk') as unknown as Promise<SdkLike>,
  request: (method, params, timeoutMs) =>
    tunnel ? tunnel.request(method, params, timeoutMs) : Promise.reject(new Error('Keine Verbindung')),
  ensureWorktree: (repo, branch, base) => ensureWorktree(repo, branch, base),
  readFile: (p) => readFile(p),
  claudePath: () => claudeExecutable((id) => require.resolve(id)),
  onChange: (n) => {
    const wasBusy = runningAgents > 0;
    runningAgents = n;
    refreshTray();
    if (wasBusy && n === 0) onAgentsIdle();
  },
});

function startTunnel() {
  tunnel?.stop();
  tunnel = null;
  if (!settings.serverUrl) return setState('unconfigured');
  tunnel = new TunnelClient({
    url: tunnelUrl(settings.serverUrl),
    token,
    appVersion: app.getVersion(),
    connect: (url, headers) => new WebSocket(url, { headers }) as unknown as TunnelSocket,
    handlers: {
      ping: () => ({ pong: true }),
      'machine.info': () => ({ appVersion: app.getVersion(), platform: platform(), hostname: settings.machineName }),
      'run.start': (params) => {
        rememberRepo(params);
        return runner.start(params);
      },
      'run.stop': (params) => runner.stop(params),
    },
    onState: setState,
  });
  tunnel.start();
}

function applyAutostart() {
  if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: settings.autostart, args: ['--hidden'] });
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
  if (typeof p !== 'string' || !p || knownRepos.includes(p)) return;
  knownRepos = [...knownRepos, p].slice(-20);
  writeFileSync(reposFile(), JSON.stringify(knownRepos));
}

let knownRepos: string[] = [];
let unmetPrereqs = 0;
let prereqRun: Promise<PrerequisiteResult[]> | null = null;

/** Runs all checks (shared between concurrent callers) and updates the tray warning. */
function runPrereqCheck(): Promise<PrerequisiteResult[]> {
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
      { label: 'Nach Updates suchen', click: () => void autoUpdater.checkForUpdates() },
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
  if (response === 0) autoUpdater.quitAndInstall();
}

let updatePhase: UpdatePhase = { phase: 'idle' };
function setUpdatePhase(next: UpdatePhase) {
  updatePhase = next;
  win?.webContents.send('update:state', updatePhase);
}

function setupUpdater() {
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = false;
  // a pre-release build also offers newer pre-releases (electron-updater default), a release only releases
  autoUpdater.on('checking-for-update', () => setUpdatePhase({ phase: 'checking' }));
  autoUpdater.on('update-not-available', () => setUpdatePhase({ phase: 'none' }));
  autoUpdater.on('update-available', (info) =>
    setUpdatePhase({ phase: 'downloading', version: info.version, percent: 0 }),
  );
  autoUpdater.on('download-progress', (p) =>
    setUpdatePhase({ phase: 'downloading', version: pendingVersion(), percent: p.percent }),
  );
  autoUpdater.on('error', (err) => setUpdatePhase({ phase: 'error', message: err.message.split('\n')[0]! }));
  autoUpdater.on('update-downloaded', (info) => {
    setUpdatePhase({ phase: 'ready', version: info.version });
    const decision = decideUpdate(app.getVersion(), info, runningAgents);
    if (decision === 'prompt') void promptUpdate(info);
    if (decision === 'wait-for-agents') pendingUpdate = info;
  });
  if (app.isPackaged) {
    void autoUpdater.checkForUpdates();
    setInterval(() => void autoUpdater.checkForUpdates(), 6 * 60 * 60 * 1000);
  }
}

function pendingVersion(): string {
  return updatePhase.phase === 'downloading' ? updatePhase.version : '';
}

/** Settings window buttons */
ipcMain.handle('update:state', () => (app.isPackaged ? updatePhase : { phase: 'dev' }));
ipcMain.handle('update:check', () => {
  if (!app.isPackaged) return setUpdatePhase({ phase: 'dev' });
  void autoUpdater.checkForUpdates().catch((err: Error) => setUpdatePhase({ phase: 'error', message: err.message }));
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
  autoUpdater.quitAndInstall();
});

/** Called by the runner (M4) when the last agent finished. */
export function onAgentsIdle() {
  if (pendingUpdate) void promptUpdate(pendingUpdate);
  pendingUpdate = null;
}

ipcMain.handle('text:copy', (_e, text: unknown) => {
  if (typeof text === 'string' && text.length <= 200) clipboard.writeText(text);
});
ipcMain.handle('prereq:check', () => runPrereqCheck().catch(() => null));
ipcMain.handle('settings:load', () => settings);
ipcMain.handle('app:version', () => app.getVersion());
ipcMain.handle('tunnel:state', () => state);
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
  return result;
});

app.on('second-instance', openSettings);
app.on('before-quit', () => tunnel?.stop());
app.on('window-all-closed', () => {
  /* stay in the tray */
});

void app.whenReady().then(() => {
  settings = loadSettings();
  token = loadToken();
  tray = new Tray(nativeImage.createFromPath(join(__dirname, '../assets/tray.png')));
  tray.on('click', openSettings);
  knownRepos = loadRepos();
  void runPrereqCheck().catch(() => undefined); // non-blocking: only feeds the tray warning
  startTunnel();
  applyAutostart();
  setupUpdater();
  if (state === 'unconfigured' && !process.argv.includes('--hidden')) openSettings();
});
