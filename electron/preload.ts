// Preload script of the desktop shell: puts the DesktopBridge (src/io/electron.ts) on the page as
// window.demiurgDesktop. Contract: runs sandboxed (only `electron`'s contextBridge and ipcRenderer); exposes plain
// functions, never ipcRenderer itself, so the page can call exactly these eight channels and listen to one event.
import { contextBridge, ipcRenderer } from 'electron';
import type { DesktopBridge } from '../src/io/electron';

const bridge: DesktopBridge = {
  open: () => ipcRenderer.invoke('demiurg:open'),
  save: (path, bytes) => ipcRenderer.invoke('demiurg:save', path, bytes),
  saveAs: (suggestedName, bytes) => ipcRenderer.invoke('demiurg:save-as', suggestedName, bytes),
  takePending: () => ipcRenderer.invoke('demiurg:take-pending'),
  recent: () => ipcRenderer.invoke('demiurg:recent'),
  openRecent: (path) => ipcRenderer.invoke('demiurg:open-recent', path),
  remember: (path) => ipcRenderer.invoke('demiurg:remember', path),
  clearRecent: () => ipcRenderer.invoke('demiurg:clear-recent'),
  onPending: (cb) => {
    ipcRenderer.on('demiurg:pending', () => cb());
  },
};

contextBridge.exposeInMainWorld('demiurgDesktop', bridge);
