// In-memory adapters for tests and for the contract suite: MemoryFileStore (a Map as the disk, a script instead of a
// file dialog) and MemoryDraftStore.
// Contract: implements FileStore / DraftStore from types.ts. `disk` maps file names to bytes. The dialogs are
// scripted: `nextOpen` is the name the next open() picks (null or unset = the user cancels), `nextSaveAs` the name the
// next saveAs() is given (null = cancel, unset = the suggested name). Both reset after one use.
import type { Draft, DraftStore, FileRef, FileStore, OpenedFile } from './types';

export class MemoryFileStore implements FileStore {
  readonly disk = new Map<string, Uint8Array>();
  nextOpen: string | null = null;
  nextSaveAs: string | null | undefined = undefined;

  async open(): Promise<OpenedFile | null> {
    const name = this.nextOpen;
    this.nextOpen = null;
    if (name === null) return null;
    const b = this.disk.get(name);
    if (!b) throw new Error(`no such file: ${name}`);
    return { ref: { name }, bytes: b.slice() };
  }

  async save(ref: FileRef, bytes: Uint8Array): Promise<FileRef> {
    this.disk.set(ref.name, bytes.slice());
    return { name: ref.name };
  }

  async saveAs(suggestedName: string, bytes: Uint8Array): Promise<FileRef | null> {
    const pick = this.nextSaveAs === undefined ? suggestedName : this.nextSaveAs;
    this.nextSaveAs = undefined;
    if (pick === null) return null;
    this.disk.set(pick, bytes.slice());
    return { name: pick };
  }
}

export class MemoryDraftStore implements DraftStore {
  private slot: Draft | null = null;
  async load(): Promise<Draft | null> {
    return this.slot ? { ...this.slot, bytes: this.slot.bytes.slice(), ...(this.slot.ref ? { ref: { ...this.slot.ref } } : {}) } : null;
  }
  async save(d: Draft): Promise<void> {
    this.slot = { ...d, bytes: d.bytes.slice(), ...(d.ref ? { ref: { ...d.ref } } : {}) };
  }
  async clear(): Promise<void> {
    this.slot = null;
  }
}
