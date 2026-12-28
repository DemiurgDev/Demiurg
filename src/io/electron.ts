// Electron FileStore: open, save and saveAs through the narrow bridge that electron/preload.ts puts on the window
// (`window.demiurgDesktop`). Contract: no DOM, no Node; implements FileStore from types.ts and IncomingFiles (files
// the desktop shell was asked to open: the command line at start-up, a second launch while the app runs).
// The shell writes in place with temp-plus-rename and only to paths it handed out itself in this run (a dialog or the
// command line), so a DesktopRef carries the path. A ref the shell refuses (a draft restored after a restart: the
// path is known, but not granted any more) or one without a path makes save() ask like saveAs, with the known path
// preselected, and resolve null when the user cancels. Bridge errors arrive as Errors whose message has Electron's
// "Error invoking remote method" prefix removed.
import type { FileRef, FileStore, OpenedFile } from './types';

/** A file the shell handed out: its absolute path and its base name. */
export interface DesktopRef extends FileRef {
  path: string;
}

export interface DesktopFile extends DesktopRef {
  bytes: Uint8Array;
}

/** Start of the message with which the shell refuses to write a path it did not hand out in this run. */
export const NOT_GRANTED = 'not-granted';

/** What the preload script exposes. Every call crosses the IPC; bytes arrive as copies. */
export interface DesktopBridge {
  /** Native open dialog; null when cancelled. */
  open(): Promise<DesktopFile | null>;
  /** Writes in place; rejects for a path the shell did not hand out. */
  save(path: string, bytes: Uint8Array): Promise<DesktopRef>;
  /** Native save dialog, then a write; null when cancelled. */
  saveAs(suggestedName: string, bytes: Uint8Array): Promise<DesktopRef | null>;
  /** The file the shell was asked to open (command line, second launch) and not yet taken; null when none. */
  takePending(): Promise<DesktopFile | null>;
  /** Called when a second launch asks to open a file; take it with takePending(). */
  onPending(cb: () => void): void;
}

/** Files that arrive from outside the app's own dialogs (the desktop shell's command line). */
export interface IncomingFiles {
  take(): Promise<OpenedFile | null>;
  listen(cb: () => void): void;
}

const REMOTE = /^Error invoking remote method '[^']*': (?:Error: )?/;

async function call<T>(f: () => Promise<T>): Promise<T> {
  try {
    return await f();
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    throw new Error(msg.replace(REMOTE, ''));
  }
}

const opened = (f: DesktopFile | null): OpenedFile | null =>
  f ? { ref: { name: f.name, path: f.path } as DesktopRef, bytes: f.bytes.slice() } : null;

export class ElectronFileStore implements FileStore, IncomingFiles {
  constructor(private readonly bridge: DesktopBridge) {}

  async open(): Promise<OpenedFile | null> {
    return opened(await call(() => this.bridge.open()));
  }

  async save(ref: FileRef, bytes: Uint8Array): Promise<FileRef | null> {
    const path = (ref as Partial<DesktopRef>).path;
    if (typeof path !== 'string' || !path) return this.saveAs(ref.name, bytes);
    try {
      const r = await call(() => this.bridge.save(path, bytes.slice()));
      return { name: r.name, path: r.path } as DesktopRef;
    } catch (e) {
      if (e instanceof Error && e.message.startsWith(NOT_GRANTED)) return this.saveAs(path, bytes);
      throw e;
    }
  }

  async saveAs(suggestedName: string, bytes: Uint8Array): Promise<FileRef | null> {
    const r = await call(() => this.bridge.saveAs(suggestedName, bytes.slice()));
    return r ? ({ name: r.name, path: r.path } as DesktopRef) : null;
  }

  async take(): Promise<OpenedFile | null> {
    return opened(await call(() => this.bridge.takePending()));
  }

  listen(cb: () => void): void {
    this.bridge.onPending(cb);
  }
}
