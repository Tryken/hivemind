import { contextBridge, ipcRenderer } from 'electron';

/** Minimal, typed bridge for the settings window. No Node access in the renderer. */
contextBridge.exposeInMainWorld('hivemind', {
  load: () => ipcRenderer.invoke('settings:load'),
  save: (input: unknown) => ipcRenderer.invoke('settings:save', input),
  version: () => ipcRenderer.invoke('app:version'),
  state: () => ipcRenderer.invoke('tunnel:state'),
  tokenMasked: () => ipcRenderer.invoke('token:masked'),
  copyToken: () => ipcRenderer.invoke('token:copy'),
  regenerateToken: () => ipcRenderer.invoke('token:regenerate'),
  checkPrerequisites: () => ipcRenderer.invoke('prereq:check'),
  copyText: (text: string) => ipcRenderer.invoke('text:copy', text),
  openLog: (folder: boolean) => ipcRenderer.invoke('log:open', folder),
  viewLog: (errorsOnly: boolean) => ipcRenderer.invoke('log:view', errorsOnly),
  copyLog: (errorsOnly: boolean) => ipcRenderer.invoke('log:copy', errorsOnly),
  copyLogText: (text: string) => ipcRenderer.invoke('log:copy-text', text),
  updateState: () => ipcRenderer.invoke('update:state'),
  checkUpdate: () => ipcRenderer.invoke('update:check'),
  installUpdate: () => ipcRenderer.invoke('update:install'),
  onUpdate: (cb: (s: unknown) => void) => ipcRenderer.on('update:state', (_e, s: unknown) => cb(s)),
  agents: () => ipcRenderer.invoke('agents:list'),
  stopAgent: (runId: string) => ipcRenderer.invoke('agents:stop', runId),
  openTicket: (ticketKey: string) => ipcRenderer.invoke('agents:open-ticket', ticketKey),
  connectionInfo: () => ipcRenderer.invoke('connection:info'),
  reconnect: () => ipcRenderer.invoke('connection:reconnect'),
  onConnection: (cb: (i: unknown) => void) => ipcRenderer.on('connection:info', (_e, i: unknown) => cb(i)),
  onState: (cb: (state: string) => void) => ipcRenderer.on('tunnel:state', (_e, state: string) => cb(state)),
});
