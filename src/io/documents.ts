// DocumentManager: the document the user works on (new, open, save, draft), independent of the UI and the store.
// Contract: no DOM, no i18n. It talks to a DocHost (the store: live world and model params), a FileStore and a
// DraftStore, and reports through plain data (results of the calls, `state`, subscribe) that the UI words. Rules:
//  - save() writes the host's world with the live model params (host.syncParams first) through the FileStore:
//    saveAs while the document has no file, save afterwards. A read-only document (a file newer than this app)
//    is never written, and never drafted (the draft would drop what this version does not know). A world from a
//    file without a seed gets one here; opening alone changes nothing.
//  - the draft slot always mirrors the document the user sees: written a moment after every edit (`draftDelayMs`),
//    at once after new/open/save and on flushDraft() (page hide); a pristine new world clears it instead. It is
//    written uncompressed: packing a 2880 × 1440 world takes half a second, during which the app would stand still.
//    A write that fails while nothing is unsaved (after a save) drops the older draft; with unsaved work it stays.
//  - startFrom() begins a document from content that is no file of the user (example Earth, random world).
//  - restore() brings the draft back at start-up unless the user already did something else; the draft keeps the
//    adapter's file ref, so a restored document saves to the file it came from. peekDraft() tells what is there.
//  - open() takes the FileStore's pick or a given one (files the desktop shell was asked to open).
//  - a file that was opened or saved is handed to FileStore.remember (the desktop shell's recent files).
//  - open() and restore() decode with decodeWorld; a WorldError becomes { ok: false, error } and changes nothing.
// Not captured: edits that were undone back to the saved state still count as unsaved.
import type { Params } from '../model/params';
import { createWorld, decodeWorld, drawSeed, encodeWorld, WorldError, type WorldDoc } from '../world';
import { worldFileName, type DraftStore, type FileRef, type FileStore, type OpenedFile } from './types';

/** Grids a new world can have, by rows: normal 1440 × 720 (0.25° cells), fine 2880 × 1440 (0.125°) (docs/ARCHITECTURE.md, "Map model"). */
export const GRID_ROWS = { normal: 720, fine: 1440 } as const;
export type GridChoice = keyof typeof GRID_ROWS;

/** What the document manager needs from the app state (the store implements it). */
export interface DocHost {
  readonly world: WorldDoc;
  readonly params: Params;
  /** Makes `doc` the world and `params` the live model parameters (a recompute follows); `readOnly`: refuse edits. */
  replace(doc: WorldDoc, params: Params, readOnly?: boolean): void;
  /** Copies the live model parameters into world.params (before the world is written). `cache`: also bring world.cache up
   *  to date (a file); a draft goes without it, it is derived data and takes long to encode. */
  syncParams(cache: boolean): void;
}

export interface DocState {
  /** File name shown to the user; null for a world that has no file yet. */
  name: string | null;
  dirty: boolean;
  /** Format version of a file newer than this app, opened read-only; null otherwise. */
  readOnlyVersion: number | null;
}

export type OpenResult =
  | { ok: true; name: string; warnings: string[]; filled: string[]; readOnlyVersion: number | null }
  | { ok: false; cancelled: true }
  | { ok: false; cancelled: false; error: { code: string; message: string } };

export type SaveResult = { ok: true; name: string } | { ok: false; cancelled: boolean; reason: 'read-only' | 'cancelled' | 'failed'; message?: string };

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const errorOf = (e: unknown): { code: string; message: string } =>
  e instanceof WorldError ? { code: e.code, message: e.message } : { code: 'io', message: e instanceof Error ? e.message : String(e) };

export class DocumentManager {
  private ref: FileRef | null = null;
  private name: string | null = null;
  private dirty = false;
  private readOnlyVersion: number | null = null;
  private pristine = true;
  private touched = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private writing: Promise<void> = Promise.resolve();
  private readonly listeners = new Set<() => void>();
  /** Last draft write that failed, for the UI; cleared by the next success. */
  draftError = '';

  constructor(
    private readonly host: DocHost,
    private readonly files: FileStore,
    private readonly drafts: DraftStore,
    private readonly opts: { draftDelayMs?: number; now?: () => number } = {},
  ) {}

  get state(): DocState {
    return { name: this.name, dirty: this.dirty, readOnlyVersion: this.readOnlyVersion };
  }

  subscribe(f: () => void): () => void {
    this.listeners.add(f);
    return () => this.listeners.delete(f);
  }

  private emit(): void {
    for (const f of this.listeners) f();
  }

  /** A new, empty ocean world on the chosen grid, with the model parameters the app has now. */
  newWorld(grid: GridChoice = 'normal'): void {
    this.begin(createWorld({ params: clone(this.host.params), height: GRID_ROWS[grid], seed: drawSeed() }), true);
  }

  /** A new document with content that comes from no file of the user (example Earth, random world): no name, not yet
   *  unsaved work, but drafted, so that a reload keeps it. `doc.params` become the live model parameters. */
  startFrom(doc: WorldDoc): void {
    this.begin(doc, false);
  }

  private begin(doc: WorldDoc, pristine: boolean): void {
    this.touched = true;
    this.host.replace(doc, clone(doc.params));
    this.ref = null;
    this.name = null;
    this.dirty = false;
    this.readOnlyVersion = null;
    this.pristine = pristine;
    this.emit();
    void this.writeDraftNow();
  }

  /** The user changed the map or the parameters. */
  markDirty(): void {
    this.touched = true;
    this.pristine = false;
    if (this.readOnlyVersion !== null) return; // the editor refuses edits then; a stray call must not draft
    if (!this.dirty) {
      this.dirty = true;
      this.emit();
    }
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.writeDraftNow(), this.opts.draftDelayMs ?? 1500);
  }

  /** Opens what the user picks in the FileStore's dialog, or what `pick` yields (a file the desktop shell was given). */
  async open(pick: () => Promise<OpenedFile | null> = () => this.files.open()): Promise<OpenResult> {
    let file;
    try {
      file = await pick();
    } catch (e) {
      return { ok: false, cancelled: false, error: errorOf(e) };
    }
    if (!file) return { ok: false, cancelled: true };
    let r;
    try {
      r = decodeWorld(file.bytes);
    } catch (e) {
      return { ok: false, cancelled: false, error: errorOf(e) };
    }
    this.touched = true;
    this.host.replace(r.doc, clone(r.doc.params), r.newerVersion !== undefined);
    this.ref = file.ref;
    this.name = file.ref.name;
    this.dirty = false;
    this.readOnlyVersion = r.newerVersion ?? null;
    this.pristine = false;
    this.emit();
    void this.writeDraftNow();
    await this.files.remember?.(file.ref);
    return { ok: true, name: file.ref.name, warnings: r.warnings, filled: r.filled, readOnlyVersion: this.readOnlyVersion };
  }

  async save(): Promise<SaveResult> {
    if (this.readOnlyVersion !== null) return { ok: false, cancelled: false, reason: 'read-only' };
    let bytes: Uint8Array;
    try {
      this.host.world.seed ??= drawSeed();
      bytes = this.encode();
    } catch (e) {
      return { ok: false, cancelled: false, reason: 'failed', message: errorOf(e).message };
    }
    try {
      const ref = this.ref ? await this.files.save(this.ref, bytes) : await this.files.saveAs(worldFileName(this.host.params.name), bytes);
      if (!ref) return { ok: false, cancelled: true, reason: 'cancelled' };
      this.ref = ref;
      this.name = ref.name;
      this.dirty = false;
      this.pristine = false;
      clearTimeout(this.timer);
      this.emit();
      void this.writeDraftNow();
      await this.files.remember?.(ref);
      return { ok: true, name: ref.name };
    } catch (e) {
      return { ok: false, cancelled: false, reason: 'failed', message: errorOf(e).message };
    }
  }

  /** Name and unsaved state of the stored draft, without restoring it; null when there is none. */
  async peekDraft(): Promise<{ name: string | null; dirty: boolean } | null> {
    const d = await this.drafts.load();
    return d ? { name: d.name, dirty: d.dirty } : null;
  }

  /** Brings the draft back when nothing else happened yet; true when a draft was restored. */
  async restore(): Promise<boolean> {
    const d = await this.drafts.load();
    if (!d || this.touched) return false;
    let doc: WorldDoc;
    try {
      doc = decodeWorld(d.bytes).doc;
    } catch {
      return false;
    }
    if (this.touched) return false;
    this.host.replace(doc, clone(doc.params));
    this.name = d.name;
    this.ref = d.ref ? { ...d.ref } : d.name ? { name: d.name } : null;
    this.dirty = d.dirty;
    this.pristine = false;
    this.emit();
    return true;
  }

  /** Writes the draft now when an edit is waiting for it (page hide). Resolves when the write is done. */
  async flushDraft(): Promise<void> {
    if (this.timer !== undefined) {
      clearTimeout(this.timer);
      await this.writeDraftNow();
    }
    await this.writing;
  }

  private encode(store = false): Uint8Array {
    this.host.syncParams(!store);
    return encodeWorld(this.host.world, { store });
  }

  private writeDraftNow(): Promise<void> {
    clearTimeout(this.timer);
    this.timer = undefined;
    // one write at a time, in order: a slow earlier write must not overwrite a newer draft
    this.writing = this.writing.then(async () => {
      try {
        if (this.pristine || this.readOnlyVersion !== null) await this.drafts.clear();
        else
          await this.drafts.save({
            bytes: this.encode(true), name: this.name, dirty: this.dirty, savedAt: (this.opts.now ?? Date.now)(),
            ...(this.ref ? { ref: { ...this.ref } } : {}),
          });
        this.draftError = '';
      } catch (e) {
        this.draftError = errorOf(e).message;
        // with nothing unsaved, an older draft is only stale: a reload would bring it back over what was saved since
        if (!this.dirty) await this.drafts.clear().catch(() => {});
      }
      this.emit();
    });
    return this.writing;
  }
}
