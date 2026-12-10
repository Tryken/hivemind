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
  onState: (cb: (state: string) => void) => ipcRenderer.on('tunnel:state', (_e, state: string) => cb(state)),
});
