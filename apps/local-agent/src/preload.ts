import { contextBridge, ipcRenderer } from 'electron';

/** Minimal, typed bridge for the settings window. No Node access in the renderer. */
contextBridge.exposeInMainWorld('hivemind', {
  load: () => ipcRenderer.invoke('settings:load'),
  save: (input: unknown) => ipcRenderer.invoke('settings:save', input),
  version: () => ipcRenderer.invoke('app:version'),
});
