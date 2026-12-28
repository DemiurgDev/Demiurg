// src/io: file store contracts, adapters (browser, memory, IndexedDB draft, Electron) and the document manager (M8, M9).
export * from './types';
export * from './documents';
export { MemoryFileStore, MemoryDraftStore } from './memory';
export { BrowserFileStore } from './browser';
export { IdbDraftStore } from './draft';
export { ElectronFileStore, NOT_GRANTED } from './electron';
export type { DesktopBridge, DesktopFile, DesktopRecent, DesktopRef, IncomingFiles, RecentFiles } from './electron';
