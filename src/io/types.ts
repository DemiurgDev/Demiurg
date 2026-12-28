// src/io contracts: where world files and the working draft live. No DOM, no store.
// FileStore: open (pick a file), save (write to the file we know), saveAs (ask for a place). Every method is
// asynchronous; "the user cancelled" is a null result, never an error. Bytes that go in or come out are copies: the
// caller may reuse its array. Adapters: browser.ts (upload and download), memory.ts (tests), electron.ts (the
// desktop shell, writes in place). DraftStore: one slot that survives a reload (draft.ts is the IndexedDB adapter).

/** A file the store knows how to write to again. `name` is shown to the user; the rest belongs to the adapter. */
export interface FileRef {
  name: string;
}

export interface OpenedFile {
  ref: FileRef;
  bytes: Uint8Array;
}

export interface FileStore {
  /** Lets the user pick a file; null when they cancel. Rejects with an Error when the file cannot be read. */
  open(): Promise<OpenedFile | null>;
  /** Writes `bytes` to the file `ref` stands for (a browser downloads it under the same name). An adapter that cannot
   *  write to `ref` asks like saveAs; null when the user then cancels. */
  save(ref: FileRef, bytes: Uint8Array): Promise<FileRef | null>;
  /** Asks where to save; null when the user cancels. `suggestedName` includes the extension. */
  saveAs(suggestedName: string, bytes: Uint8Array): Promise<FileRef | null>;
  /** The document was opened from or saved to `ref` (an adapter may list recent files). Never rejects. */
  remember?(ref: FileRef): Promise<void>;
}

/** What the draft slot holds: the world bytes plus what the app needs to show it again. */
export interface Draft {
  bytes: Uint8Array;
  /** File name the document was opened from or saved as; null for a world that never had one. */
  name: string | null;
  /** The adapter's ref to that file (plain data, e.g. the desktop shell's path), so a restored draft can be saved
   *  where it came from; missing in drafts written before M9 and for a world without a file. */
  ref?: FileRef;
  /** Edited since the last open, new or save. */
  dirty: boolean;
  /** Milliseconds since the epoch when the draft was written. */
  savedAt: number;
}

export interface DraftStore {
  /** The stored draft, or null when there is none (or it cannot be read: a broken draft is never fatal). */
  load(): Promise<Draft | null>;
  save(draft: Draft): Promise<void>;
  clear(): Promise<void>;
}

/** File extension of a world file, with the dot. */
export const WORLD_EXT = '.world';

/** `name` without path characters and with exactly one `.world` extension (other dots belong to the name: "Planet 2.5"). */
export function worldFileName(name: string): string {
  const base = name.replace(/[\\/:*?"<>|]+/g, '-').trim().replace(/\.world$/i, '') || 'welt';
  return base + WORLD_EXT;
}
