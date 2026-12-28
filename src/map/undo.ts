// Undo/redo for map edits: copy-on-write of 48×48 tiles, composite steps, a byte cap.
// Contract: pure; the stack holds references to the live layers (typed arrays on one grid) and copies
// only the tiles a step touches, the first time it touches them (`touch` before writing). A step is
// opened with `begin` and closed with `end`; nested begin/end pairs merge into the outer step
// (composite steps: a stroke over several layers plus non-raster changes recorded with `record`).
// Undo restores the "before" copies and keeps the current contents as "after" copies for redo, so
// redo is exact. Memory: a step is charged twice its "before" copies when it is closed (room for the
// "after" copies its undo will make) plus its custom changes' bytes; the charged total of all steps,
// undo and redo side, stays at or under the cap by dropping the oldest undo steps when a step closes.
// Undo and redo never drop history. The newest step is always kept, even when it alone exceeds the
// cap. A new step clears the redo side; `abort` reverts and empties the open step (a cancelled or
// failed stroke) and leaves the begin/end nesting as it is, so `finally { end() }` stays balanced;
// an emptied step is dropped at its end unless something is recorded after the abort. Columns wrap (spans in unwrapped column units, as in brush.ts).

import { gridProblem, type Grid } from './grid';
import type { BeforeWrite } from './brush';

export const TILE = 48;
/** Default memory cap of the undo history (docs/ARCHITECTURE.md, "Editing and display"). */
export const DEFAULT_UNDO_BYTES = 64 * 1024 * 1024;

export type Raster = Int16Array | Uint16Array;

/** A non-raster change (sea level, region table, ...) as part of a step. */
export interface CustomChange {
  undo(): void;
  redo(): void;
  /** Rough memory held by this change, for the cap. */
  bytes: number;
}

interface TileCopy {
  layer: string;
  tile: number;
  before: Raster;
  after: Raster | null;
}

interface Step {
  label: string;
  tiles: TileCopy[];
  /** Tiles already copied; only while the step is open. */
  seen: Set<string> | null;
  custom: CustomChange[];
  bytes: number;
}

export class UndoStack {
  private done: Step[] = [];
  private undone: Step[] = [];
  private open: Step | null = null;
  private depth = 0;
  private total = 0;
  private readonly tilesX: number;

  constructor(
    readonly grid: Grid,
    private layers: Record<string, Raster>,
    readonly capBytes = DEFAULT_UNDO_BYTES,
  ) {
    const gp = gridProblem(grid.width, grid.height);
    if (gp) throw new RangeError(gp);
    if (!(capBytes >= 0)) throw new RangeError(`undo cap must be a number >= 0, got ${capBytes}`);
    for (const [k, a] of Object.entries(layers))
      if (a.length !== grid.width * grid.height) throw new RangeError(`layer ${k} has ${a.length} cells, grid needs ${grid.width * grid.height}`);
    this.tilesX = Math.ceil(grid.width / TILE);
  }

  /** Opens a step, or a nested part of the open step. */
  begin(label = ''): void {
    if (this.depth++ === 0) this.open = { label, tiles: [], seen: new Set(), custom: [], bytes: 0 };
  }

  /** Closes the step; at the outermost level pushes it. Returns true when a non-empty step was pushed. */
  end(): boolean {
    if (this.depth === 0) throw new Error('UndoStack.end without begin');
    if (--this.depth > 0) return false;
    const s = this.open!;
    this.open = null;
    s.seen = null;
    if (s.tiles.length === 0 && s.custom.length === 0) return false;
    for (const st of this.undone) this.total -= st.bytes;
    this.undone = [];
    this.done.push(s);
    this.total += s.bytes;
    this.enforceCap();
    return true;
  }

  get inStep(): boolean {
    return this.depth > 0;
  }

  /** Snapshots the tiles of layer `layer` that cells k0..k0+n−1 of row j fall in (before writing them). */
  touch(layer: string, j: number, k0: number, n: number): void {
    const s = this.open;
    if (!s) throw new Error('UndoStack.touch outside a step');
    if (!Object.prototype.hasOwnProperty.call(this.layers, layer)) throw new Error(`unknown layer ${layer}`);
    const data = this.layers[layer];
    if (!Number.isInteger(j) || j < 0 || j >= this.grid.height || !Number.isInteger(k0) || !Number.isInteger(n))
      throw new RangeError(`touch: bad span row ${j}, start ${k0}, length ${n}`);
    if (n <= 0) return;
    const w = this.grid.width, tj = Math.floor(j / TILE);
    const span = Math.min(n, w);
    const startCol = ((k0 % w) + w) % w;
    // tiles hit by columns startCol .. startCol+span−1 (mod w)
    let col = startCol, left = span;
    while (left > 0) {
      const ti = Math.floor(col / TILE), tileEnd = Math.min(w, (ti + 1) * TILE);
      const take = Math.min(left, tileEnd - col);
      const tile = tj * this.tilesX + ti, key = layer + ':' + tile;
      if (!s.seen!.has(key)) {
        s.seen!.add(key);
        const before = this.copyTile(data, tile);
        s.tiles.push({ layer, tile, before, after: null });
        s.bytes += 2 * before.byteLength; // before now, after on the first undo
      }
      left -= take;
      col = (col + take) % w;
    }
  }

  /** A BeforeWrite callback for brush functions that snapshots into layer `layer`. */
  guard(layer: string): BeforeWrite {
    return (j, k0, n) => this.touch(layer, j, k0, n);
  }

  /** Adds a non-raster change to the open step (the change has already been applied). */
  record(c: CustomChange): void {
    if (!this.open) throw new Error('UndoStack.record outside a step');
    if (!(Number.isFinite(c.bytes) && c.bytes >= 0)) throw new RangeError(`custom change bytes must be finite and >= 0, got ${c.bytes}`);
    this.open.custom.push(c);
    this.open.bytes += c.bytes;
  }

  get canUndo(): boolean {
    return this.done.length > 0 && !this.open;
  }

  get canRedo(): boolean {
    return this.undone.length > 0 && !this.open;
  }

  get undoCount(): number {
    return this.done.length;
  }

  get redoCount(): number {
    return this.undone.length;
  }

  /** Bytes charged for all copies (twice the "before" copies, see the header). */
  get bytes(): number {
    return this.total;
  }

  /** Label of the step the next undo would revert. */
  get undoLabel(): string | null {
    return this.done.length ? this.done[this.done.length - 1].label : null;
  }

  /** Label of the step the next redo would restore. */
  get redoLabel(): string | null {
    return this.undone.length ? this.undone[this.undone.length - 1].label : null;
  }

  undo(): boolean {
    if (!this.canUndo) return false;
    const s = this.done.pop()!;
    for (let k = s.custom.length - 1; k >= 0; k--) s.custom[k].undo();
    for (let k = s.tiles.length - 1; k >= 0; k--) {
      const t = s.tiles[k], data = this.layers[t.layer];
      if (!t.after) t.after = this.copyTile(data, t.tile); // already charged when the step closed
      this.writeTile(data, t.tile, t.before);
    }
    this.undone.push(s);
    return true;
  }

  redo(): boolean {
    if (!this.canRedo) return false;
    const s = this.undone.pop()!;
    for (const t of s.tiles) this.writeTile(this.layers[t.layer], t.tile, t.after!);
    for (const c of s.custom) c.redo();
    this.done.push(s);
    return true;
  }

  /** Reverts everything the open step (all nesting levels) has recorded and empties it; begin/end pairs stay balanced. */
  abort(): void {
    const s = this.open;
    if (!s) return;
    for (let k = s.custom.length - 1; k >= 0; k--) s.custom[k].undo();
    for (let k = s.tiles.length - 1; k >= 0; k--) this.writeTile(this.layers[s.tiles[k].layer], s.tiles[k].tile, s.tiles[k].before);
    this.open = { label: s.label, tiles: [], seen: new Set(), custom: [], bytes: 0 };
  }

  /** Drops the whole history (for example after loading another world). */
  clear(): void {
    if (this.open) throw new Error('UndoStack.clear inside a step');
    this.done = [];
    this.undone = [];
    this.total = 0;
  }

  private enforceCap(): void {
    while (this.total > this.capBytes && this.done.length > 0 && this.done.length + this.undone.length > 1) {
      this.total -= this.done.shift()!.bytes;
    }
  }

  private tileRect(tile: number): [number, number, number, number] {
    const ti = tile % this.tilesX, tj = Math.floor(tile / this.tilesX);
    const i0 = ti * TILE, j0 = tj * TILE;
    return [i0, j0, Math.min(this.grid.width, i0 + TILE) - i0, Math.min(this.grid.height, j0 + TILE) - j0];
  }

  private copyTile(data: Raster, tile: number): Raster {
    const [i0, j0, tw, th] = this.tileRect(tile), w = this.grid.width;
    const out = data instanceof Int16Array ? new Int16Array(tw * th) : new Uint16Array(tw * th);
    for (let r = 0; r < th; r++) out.set(data.subarray((j0 + r) * w + i0, (j0 + r) * w + i0 + tw), r * tw);
    return out;
  }

  private writeTile(data: Raster, tile: number, src: Raster): void {
    const [i0, j0, tw, th] = this.tileRect(tile), w = this.grid.width;
    for (let r = 0; r < th; r++) data.set(src.subarray(r * tw, (r + 1) * tw), (j0 + r) * w + i0);
  }
}
