// The file logic behind the desktop shell's IPC (electron/main.ts), without Electron, so the FileStore contract
// suite can run it on a temp folder with scripted dialogs.
// Contract: implements the DesktopBridge calls of src/io/electron.ts except onPending. The renderer can only write
// where the user pointed: a path is granted when it came from the open dialog, the save dialog or the command line
// (queue), and save() rejects every other path with a message starting "not-granted" (NOT_GRANTED in
// src/io/electron.ts; the adapter then asks like saveAs), so a compromised page cannot overwrite arbitrary files.
// Grants last for one run. Paths compare case-insensitively on Windows; refs keep the spelling the dialog gave.
// Recent files (recent.ts): the page may add a path it was granted (remember) and open one that is on the list
// (openRecent, which grants it like "Öffnen"), never any other path. An entry whose file is gone is dropped.
// Reads and writes go through files.ts (temp-plus-rename). saveAs passes the page's suggestion to the dialog as the
// preselected path; the user still confirms it.
import { basename, resolve } from 'node:path';
import type { DesktopFile, DesktopRecent, DesktopRef } from '../src/io/electron';
import { readFileBytes, withWorldExt, writeFileAtomic } from './files';
import { createRecent, fileGone, type Recent } from './recent';

export interface Dialogs {
  /** Absolute path the user picked to open; null when cancelled. */
  open(): Promise<string | null>;
  /** Absolute path the user picked to save to; null when cancelled. */
  saveAs(suggestedName: string): Promise<string | null>;
}

export interface Host {
  open(): Promise<DesktopFile | null>;
  save(path: string, bytes: Uint8Array): Promise<DesktopRef>;
  saveAs(suggestedName: string, bytes: Uint8Array): Promise<DesktopRef | null>;
  takePending(): Promise<DesktopFile | null>;
  recent(): Promise<DesktopRecent>;
  /** null when the file is gone (the entry is then dropped); rejects for a path that is not on the list. */
  openRecent(path: string): Promise<DesktopFile | null>;
  remember(path: string): Promise<void>;
  clearRecent(): Promise<void>;
  /** Grants `path` and keeps it for the next takePending() (command line, second launch). */
  queue(path: string): void;
}

const keyOf = (p: string): string => (process.platform === 'win32' ? p.toLowerCase() : p);
const refOf = (path: string): DesktopRef => ({ path, name: basename(path) });

function checkBytes(bytes: unknown): Uint8Array {
  if (!(bytes instanceof Uint8Array)) throw new Error('bytes must be a Uint8Array');
  return bytes;
}

/** Must equal NOT_GRANTED in src/io/electron.ts (a value import from src/io is outside electron/'s layer rule). */
export const NOT_GRANTED = 'not-granted';

export function createHost(dialogs: Dialogs, list: Recent = createRecent(null)): Host {
  const granted = new Map<string, string>();
  let pending: string | null = null;
  const grant = (p: string): string => {
    const abs = resolve(p);
    granted.set(keyOf(abs), abs);
    return abs;
  };
  const read = async (path: string): Promise<DesktopFile> => ({ ...refOf(path), bytes: await readFileBytes(path) });

  return {
    async open() {
      const p = await dialogs.open();
      return p ? read(grant(p)) : null;
    },
    async save(path, bytes) {
      const abs = typeof path === 'string' ? granted.get(keyOf(resolve(path))) : undefined;
      if (!abs) throw new Error(`${NOT_GRANTED}: not a file this window opened or saved in this run`);
      await writeFileAtomic(abs, checkBytes(bytes));
      return refOf(abs);
    },
    async saveAs(suggestedName, bytes) {
      const b = checkBytes(bytes);
      const p = await dialogs.saveAs(String(suggestedName));
      if (!p) return null;
      const abs = grant(withWorldExt(p));
      await writeFileAtomic(abs, b);
      return refOf(abs);
    },
    async takePending() {
      const p = pending;
      pending = null;
      return p ? read(p) : null;
    },
    queue(path) {
      pending = grant(path);
    },
    async recent() {
      const { paths, dropped } = await list.list();
      return { files: paths.map(refOf), dropped: dropped.map(refOf) };
    },
    async openRecent(path) {
      const listed = typeof path === 'string' ? await list.find(resolve(path)) : undefined;
      if (!listed) throw new Error(`${NOT_GRANTED}: not on the list of recent files`);
      try {
        return await read(grant(listed));
      } catch (e) {
        if (!(await fileGone(listed))) throw e;
        await list.remove(listed);
        return null;
      }
    },
    async remember(path) {
      const abs = typeof path === 'string' ? granted.get(keyOf(resolve(path))) : undefined;
      if (!abs) throw new Error(`${NOT_GRANTED}: not a file this window opened or saved in this run`);
      await list.add(abs);
    },
    clearRecent: () => list.clear(),
  };
}
