import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeImage, safeStorage, Tray } from 'electron';
import { autoUpdater } from 'electron-updater';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { hostname, platform } from 'node:os';
import WebSocket from 'ws';
import { join } from 'node:path';
import { parseStored, tunnelUrl, validateSettings, type Settings } from '../settings';
import { ensureToken, generateMachineToken, maskToken } from '../token';
import { TunnelClient, type TunnelSocket } from '../tunnel';
import { statusLabel, type ConnectionState } from '../status';
import { decideUpdate, updateMessage, type UpdateInfo } from '../update';

// Tray app: settings window, autostart, update prompt, tunnel (M3). Runner follows in M4.
const settingsFile = () => join(app.getPath('userData'), 'settings.json');
const tokenFile = () => join(app.getPath('userData'), 'machine-token.bin');
let token = '';
let tunnel: TunnelClient | null = null;
let settings: Settings;
let tray: Tray | null = null;
let win: BrowserWindow | null = null;
let state: ConnectionState = 'unconfigured';
const runningAgents = 0;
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
    },
    onState: setState,
  });
  tunnel.start();
}

function applyAutostart() {
  if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: settings.autostart, args: ['--hidden'] });
}

function refreshTray() {
  if (!tray) return;
  const label = statusLabel(state, runningAgents);
  tray.setToolTip(`Hivemind · ${label}`);
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label, enabled: false },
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
    height: 700,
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

function setupUpdater() {
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = false;
  autoUpdater.on('update-downloaded', (info) => {
    const decision = decideUpdate(app.getVersion(), info, runningAgents);
    if (decision === 'prompt') void promptUpdate(info);
    if (decision === 'wait-for-agents') pendingUpdate = info;
  });
  if (app.isPackaged) {
    void autoUpdater.checkForUpdates();
    setInterval(() => void autoUpdater.checkForUpdates(), 6 * 60 * 60 * 1000);
  }
}

/** Called by the runner (M4) when the last agent finished. */
export function onAgentsIdle() {
  if (pendingUpdate) void promptUpdate(pendingUpdate);
  pendingUpdate = null;
}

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
  startTunnel();
  applyAutostart();
  setupUpdater();
  if (state === 'unconfigured' && !process.argv.includes('--hidden')) openSettings();
});
