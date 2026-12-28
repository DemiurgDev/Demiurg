// src/map/undo.ts: tile copy-on-write, exact undo/redo over random strokes, composite steps, byte cap.
import { describe, expect, it } from 'vitest';
import { paintStroke, type BrushOp, type LatLon, type PaintTarget } from '../src/map/brush';
import { makeGrid } from '../src/map/grid';
import { TILE, UndoStack } from '../src/map/undo';
import { fnv1a64 } from '../src/world/hash';

const hash = (a: Int16Array | Uint16Array) => fnv1a64(new Uint8Array(a.buffer, a.byteOffset, a.byteLength));

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0;
    return s / 4294967296;
  };
}

describe('undo', () => {
  it('200 random strokes, then undo all gives the identical hash; redo is symmetric', () => {
    const g = makeGrid(360, 180);
    const r = rng(42);
    const t: PaintTarget = { grid: g, elevation: new Int16Array(g.width * g.height), seaLevelM: 0 };
    for (let k = 0; k < t.elevation.length; k++) t.elevation[k] = Math.round((r() - 0.6) * 4000);
    const u = new UndoStack(g, { elevation: t.elevation });
    const ops: BrushOp[] = ['land', 'ocean', 'raise', 'lower', 'smooth'];
    const hashes = [hash(t.elevation)];
    for (let s = 0; s < 200; s++) {
      const pts: LatLon[] = [];
      const n = 1 + Math.floor(r() * 4);
      for (let p = 0; p < n; p++) pts.push([r() * 180 - 90, r() * 360 - 180]);
      u.begin(`stroke ${s}`);
      paintStroke(t, pts, { op: ops[s % 5], radiusDeg: 0.5 + r() * 8, amountM: 400, strength: r() }, u.guard('elevation'));
      if (u.end()) hashes.push(hash(t.elevation)); // a stroke that changes nothing makes no step
      else expect(hash(t.elevation)).toBe(hashes[hashes.length - 1]);
    }
    const steps = hashes.length - 1;
    expect(steps).toBeGreaterThan(180);
    expect(new Set(hashes).size).toBe(hashes.length);
    expect(u.undoCount).toBe(steps);
    for (let k = steps - 1; k >= 0; k--) {
      expect(u.undo()).toBe(true);
      expect(hash(t.elevation)).toBe(hashes[k]);
    }
    expect(u.undo()).toBe(false);
    for (let k = 1; k <= steps; k++) {
      expect(u.redo()).toBe(true);
      expect(hash(t.elevation)).toBe(hashes[k]);
    }
    expect(u.redo()).toBe(false);
    // a second round trip gives the same result
    while (u.undo());
    expect(hash(t.elevation)).toBe(hashes[0]);
  });

  it('copies only the touched 48×48 tiles, including across the seam and at ragged edges', () => {
    const g = makeGrid(200, 100); // 200 = 4·48 + 8: last tile column is 8 wide
    const a = new Int16Array(g.width * g.height);
    const u = new UndoStack(g, { e: a });
    u.begin();
    u.touch('e', 0, 195, 10); // columns 195..199 and 0..4: two tiles
    u.touch('e', 1, 0, 3); // same tiles again
    u.end();
    expect(u.bytes).toBe(2 * (8 * TILE + TILE * TILE) * 2); // before + reserved after
    u.begin();
    u.touch('e', 99, 0, g.width); // a whole row of the last tile row (100 − 96 = 4 rows high)
    u.end();
    expect(u.bytes).toBe(2 * ((8 * TILE + TILE * TILE) * 2 + (4 * 48 * 4 + 4 * 8) * 2));
    expect(() => { u.begin(); u.touch('e', 100, 0, 1); }).toThrow(RangeError);
    u.abort();
    expect(u.end()).toBe(false);
  });

  it('composite steps cover several layers and non-raster changes; empty steps are dropped', () => {
    const g = makeGrid(72, 36);
    const e = new Int16Array(72 * 36), reg = new Uint16Array(72 * 36);
    const doc = { sea: 0 };
    const u = new UndoStack(g, { elevation: e, regions: reg });
    u.begin('empty');
    expect(u.end()).toBe(false);
    expect(u.undoCount).toBe(0);
    u.begin('composite');
    u.begin('inner');
    u.touch('elevation', 3, 10, 2);
    e[3 * 72 + 10] = 77;
    u.end();
    u.touch('regions', 20, 70, 4);
    reg[20 * 72 + 71] = 5;
    reg[20 * 72 + 1] = 6;
    const old = doc.sea;
    doc.sea = 12;
    u.record({ undo: () => { doc.sea = old; }, redo: () => { doc.sea = 12; }, bytes: 16 });
    expect(u.canUndo).toBe(false); // a step is open
    expect(u.end()).toBe(true);
    expect(u.undoCount).toBe(1);
    u.undo();
    expect([e[3 * 72 + 10], reg[20 * 72 + 71], reg[20 * 72 + 1], doc.sea]).toEqual([0, 0, 0, 0]);
    u.redo();
    expect([e[3 * 72 + 10], reg[20 * 72 + 71], reg[20 * 72 + 1], doc.sea]).toEqual([77, 5, 6, 12]);
    // a new step clears the redo side
    u.undo();
    u.begin();
    u.touch('elevation', 0, 0, 1);
    u.end();
    expect(u.canRedo).toBe(false);
    expect(() => u.touch('elevation', 0, 0, 1)).toThrow();
    expect(() => u.end()).toThrow();
    u.begin();
    expect(() => u.touch('toString', 0, 0, 1)).toThrow(/unknown layer/);
    expect(() => u.record({ undo() {}, redo() {}, bytes: NaN })).toThrow(RangeError);
    expect(() => u.record({ undo() {}, redo() {}, bytes: -1 })).toThrow(RangeError);
    u.end();
    expect(() => new UndoStack(g, { elevation: e }, NaN)).toThrow(RangeError);
    expect(() => new UndoStack({ width: 10, height: 10 }, {})).toThrow(RangeError);
  });

  it('the byte cap drops the oldest steps and keeps the newest', () => {
    const g = makeGrid(480, 240);
    const t: PaintTarget = { grid: g, elevation: new Int16Array(480 * 240), seaLevelM: 0 };
    const tileBytes = TILE * TILE * 2;
    const u = new UndoStack(g, { elevation: t.elevation }, 10 * tileBytes);
    for (let s = 0; s < 30; s++) {
      u.begin();
      paintStroke(t, [[0, -170 + s * 11]], { op: 'raise', radiusDeg: 4 }, u.guard('elevation'));
      u.end();
      expect(u.bytes).toBeLessThanOrEqual(10 * tileBytes);
    }
    expect(u.undoCount).toBeGreaterThan(0);
    expect(u.undoCount).toBeLessThan(30);
    const after = hash(t.elevation), kept = u.undoCount;
    let n = 0;
    while (u.undo()) {
      n++;
      // undoing neither breaks the cap nor throws history away
      expect(u.bytes).toBeLessThanOrEqual(10 * tileBytes);
      expect(u.undoCount + u.redoCount).toBe(kept);
    }
    expect(n).toBe(kept);
    while (u.redo()) expect(u.bytes).toBeLessThanOrEqual(10 * tileBytes);
    expect(hash(t.elevation)).toBe(after);
    // a single step larger than the cap is still kept
    const tiny = new UndoStack(g, { elevation: t.elevation }, 10);
    tiny.begin();
    tiny.touch('elevation', 0, 0, 480);
    tiny.end();
    expect(tiny.undoCount).toBe(1);
  });

  it('abort reverts and discards the open step, nested levels included', () => {
    const g = makeGrid(72, 36);
    const e = new Int16Array(72 * 36);
    const doc = { sea: 0 };
    const u = new UndoStack(g, { elevation: e });
    u.begin('kept');
    u.touch('elevation', 5, 5, 1);
    e[5 * 72 + 5] = 9;
    u.end();
    u.begin('cancelled');
    u.begin();
    u.touch('elevation', 5, 5, 1);
    e[5 * 72 + 5] = 99;
    u.touch('elevation', 30, 70, 5);
    e[30 * 72 + 1] = 7;
    doc.sea = 50;
    u.record({ undo: () => { doc.sea = 0; }, redo: () => { doc.sea = 50; }, bytes: 8 });
    u.abort();
    expect([e[5 * 72 + 5], e[30 * 72 + 1], doc.sea]).toEqual([9, 0, 0]);
    expect(u.inStep).toBe(true); // nesting stays balanced: finally { end() } works
    expect(u.end()).toBe(false);
    expect(u.end()).toBe(false); // the emptied step is dropped
    expect(u.inStep).toBe(false);
    expect(u.undoCount).toBe(1);
    expect(u.undo()).toBe(true);
    expect(e[5 * 72 + 5]).toBe(0);
  });

  it('a dab that changes nothing records no step and keeps the redo side', () => {
    const g = makeGrid(360, 180);
    const t: PaintTarget = { grid: g, elevation: new Int16Array(360 * 180).fill(500), seaLevelM: 0 };
    const u = new UndoStack(g, { elevation: t.elevation });
    u.begin();
    paintStroke(t, [[10, 10]], { op: 'raise', radiusDeg: 3 }, u.guard('elevation'));
    u.end();
    u.undo();
    for (const b of [{ op: 'land', radiusDeg: 3 }, { op: 'smooth', radiusDeg: 3 }, { op: 'raise', radiusDeg: 3, strength: 0 }] as const) {
      u.begin();
      expect(paintStroke(t, [[10, 10]], b, u.guard('elevation'))).toBe(0);
      expect(u.end(), b.op).toBe(false);
      expect(u.canRedo).toBe(true);
    }
    expect(u.bytes).toBeGreaterThan(0);
  });
});
