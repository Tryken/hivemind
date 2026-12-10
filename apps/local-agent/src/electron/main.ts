import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, Tray } from 'electron';
import { autoUpdater } from 'electron-updater';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { parseStored, validateSettings, type Settings } from '../settings';
import { statusLabel, type ConnectionState } from '../status';
import { decideUpdate, updateMessage, type UpdateInfo } from '../update';

// Tray app: settings window, autostart, update prompt. Tunnel and runner follow in M3/M4.
const settingsFile = () => join(app.getPath('userData'), 'settings.json');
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
    height: 560,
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
ipcMain.handle('settings:save', (_e, input: unknown) => {
  const result = validateSettings(input);
  if (!result.ok) return result;
  settings = result.settings;
  writeFileSync(settingsFile(), JSON.stringify(settings, null, 2));
  applyAutostart();
  state = 'connecting'; // tunnel client arrives in M3
  refreshTray();
  return result;
});

app.on('second-instance', openSettings);
app.on('window-all-closed', () => {
  /* stay in the tray */
});

void app.whenReady().then(() => {
  settings = loadSettings();
  state = settings.machineToken ? 'connecting' : 'unconfigured';
  tray = new Tray(nativeImage.createFromPath(join(__dirname, '../assets/tray.png')));
  tray.on('click', openSettings);
  refreshTray();
  applyAutostart();
  setupUpdater();
  if (state === 'unconfigured' && !process.argv.includes('--hidden')) openSettings();
});
