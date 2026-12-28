// Edit session of one world document: brush strokes and sea level with one undo history.
// Contract: no DOM, no store. One session per WorldDoc (sessionFor); it holds the document's live elevation raster
// through an UndoStack (src/map/undo.ts) and mutates doc.elevation and doc.seaLevelM in place. The caller tells
// the display what changed: strokeTo returns the elevation rows [j0, j1) it wrote, a sea-level change or an
// undo/redo concerns the whole map. A stroke (beginStroke … strokeTo* … endStroke) is one undo step; a sea-level
// drag (setSeaLevel* … commitSeaLevel) is one undo step too, and undo/redo restore the sea level exactly.
// Brush radius is given in km along the surface of the world's planet (params.planet.radiusRE).
// Regions (M12) share the history: a region stroke (beginRegionStroke … strokeTo* … endStroke), a fill, and the
// table operations create, rename, recolour and delete are one undo step each. Delete clears the region's cells,
// removes it from doc.regions and retires its id; undo puts cells and table back. Retired ids are not part of the
// undo history: the session keeps every id ever issued (the file's retired ids and table, then each create, in
// that order), and after every table change doc.retiredRegionIds = issued ids that are not in the table. So an
// undone create retires its id (a save in between may have written it), an undone delete makes its id live
// again, and no sequence of undo and redo frees an id. Table changes replace doc.regions / doc.retiredRegionIds
// with new arrays (never mutated in place), so a caller may keep a reference to an old table. regionVersion counts
// every change of regions (and every undo/redo); regionStats() is memoised on it. Ids come from regionSlug over
// the issued ids, so none is handed out twice.
// Not captured: anything physical about the edit (isostasy, erosion).
import {
  RegionStroker, StrokeWalker, Stroker, freeRegionIndex, landStats, makeGrid, planetRadiusM,
  regionFill, regionSlug, regionStats, UndoStack, type Brush, type BrushOp, type Grid, type RegionStat,
} from '../map';
import type { Region, WorldDoc } from '../world';
import { t } from '../i18n/t';

export type Tool = BrushOp;

export interface ToolSettings {
  tool: Tool;
  /** Brush radius along the surface, km. */
  radiusKm: number;
  /** 0..1: raise/lower amount and smoothing blend. Land and ocean set cells binary and ignore it. */
  strength: number;
}

/** Metres per dab at strength 1 for raise and lower (the brush default). */
export const RAISE_M = 100;
/** Sea-level slider range, metres (a 16-bit raster spans about ±32 km; this is the useful part). */
export const SEA_LEVEL_RANGE: readonly [number, number] = [-2000, 2000];

interface SeaChange { from: number; to: number }

export interface RegionToolSettings {
  /** Region index to paint; 0 erases. */
  value: number;
  radiusKm: number;
  /** Paint (not erase) on land cells only. */
  landOnly: boolean;
}


export class EditSession {
  readonly grid: Grid;
  readonly undo: UndoStack;
  private stroker: StrokeWalker | null = null;
  private regionStroke = false;
  private memo: { version: number; stats: Map<number, RegionStat> } | null = null;
  /** Counts changes of the regions raster or table (and every undo/redo). */
  regionVersion = 0;
  private dirty: [number, number] = [Infinity, -Infinity];
  private sea: SeaChange | null = null;
  /** Cells changed by the open stroke so far. */
  strokeCells = 0;

  constructor(readonly doc: WorldDoc) {
    this.grid = makeGrid(doc.width, doc.height);
    this.undo = new UndoStack(this.grid, { elevation: doc.elevation, regions: doc.regionMap });
    for (const id of [...(doc.retiredRegionIds ?? []), ...doc.regions.map((r) => r.id)]) if (!this.issued.includes(id)) this.issued.push(id);
  }

  /** Every region id this document has ever had, in issue order (see the header). */
  private readonly issued: string[] = [];

  /** Angular radius in degrees of a brush of `km` on this world's planet, clamped to (0, 90]. */
  radiusDeg(km: number): number {
    const deg = (km * 1000 * 180) / (Math.PI * planetRadiusM(this.doc.params.planet.radiusRE));
    return Math.min(90, Math.max(1e-3, deg));
  }

  brush(s: ToolSettings): Brush {
    return { op: s.tool, radiusDeg: this.radiusDeg(s.radiusKm), strength: Math.min(1, Math.max(0, s.strength)), amountM: RAISE_M };
  }

  get inStroke(): boolean {
    return this.stroker !== null;
  }

  beginStroke(s: ToolSettings): void {
    if (this.stroker) this.endStroke();
    this.commitSeaLevel();
    this.undo.begin(s.tool);
    const guard = this.undo.guard('elevation');
    this.strokeCells = 0;
    this.stroker = new Stroker({ grid: this.grid, elevation: this.doc.elevation, seaLevelM: this.doc.seaLevelM }, this.brush(s), (j, k0, n) => {
      guard(j, k0, n);
      if (j < this.dirty[0]) this.dirty[0] = j;
      if (j + 1 > this.dirty[1]) this.dirty[1] = j + 1;
    });
  }

  /** Opens a region stroke (paint `value`, or erase with 0); points come through strokeTo, endStroke closes it. */
  beginRegionStroke(s: RegionToolSettings): void {
    if (this.stroker) this.endStroke();
    this.commitSeaLevel();
    this.checkValue(s.value);
    this.undo.begin(s.value ? 'region' : 'erase');
    const guard = this.undo.guard('regions');
    this.strokeCells = 0;
    this.regionStroke = true;
    const t = { grid: this.grid, regions: this.doc.regionMap, elevation: this.doc.elevation, seaLevelM: this.doc.seaLevelM };
    this.stroker = new RegionStroker(t, { value: s.value, radiusDeg: this.radiusDeg(s.radiusKm), landOnly: s.landOnly }, (j, k0, n) => {
      guard(j, k0, n);
      this.regionVersion++;
      if (j < this.dirty[0]) this.dirty[0] = j;
      if (j + 1 > this.dirty[1]) this.dirty[1] = j + 1;
    });
  }

  /** True while a region stroke is open. */
  get inRegionStroke(): boolean {
    return this.stroker !== null && this.regionStroke;
  }

  /** Flood fill with `value` (0 erases) from the cell under (lat, lon); one undo step. Returns the rows changed or null. */
  fillRegion(latDeg: number, lonDeg: number, value: number, landOnly: boolean): [number, number] | null {
    if (this.stroker) return null;
    this.commitSeaLevel();
    this.checkValue(value);
    this.undo.begin('fill');
    try {
      const t = { grid: this.grid, regions: this.doc.regionMap, elevation: this.doc.elevation, seaLevelM: this.doc.seaLevelM };
      const r = regionFill(t, latDeg, lonDeg, value, landOnly, this.undo.guard('regions'));
      if (!r.cells) return null;
      this.regionVersion++;
      return r.rows;
    } finally {
      this.undo.end();
    }
  }

  /** Adds a region to the table (no cells yet); one undo step. Throws RangeError when all 65535 indices are taken. */
  createRegion(name: string, color: string, kind?: string): Region {
    if (this.stroker) this.endStroke();
    this.commitSeaLevel();
    const index = freeRegionIndex(this.doc.regions.map((r) => r.index), this.doc.regionMap);
    if (!index) throw new RangeError(t('Keine freie Nummer für ein Land mehr (65535 vergeben).'));
    const id = regionSlug(name, new Set([...this.issued, ...this.doc.regions.map((r) => r.id)]));
    this.issued.push(id);
    const r: Region = { index, id, name, color };
    if (kind !== undefined) r.kind = kind;
    this.tableStep('create', [...this.doc.regions, r]);
    return r;
  }

  /** New name (the id stays); one undo step. False when there is no such region or the name is the same. */
  renameRegion(id: string, name: string): boolean {
    return this.editRegion(id, 'rename', (r) => (r.name === name ? null : { ...r, name }));
  }

  /** New colour `#rrggbb`; one undo step. */
  recolorRegion(id: string, color: string): boolean {
    if (!/^#[0-9a-fA-F]{6}$/.test(color)) throw new RangeError(t('Die Farbe muss #rrggbb sein, ist aber {color}.', { color }));
    return this.editRegion(id, 'color', (r) => (r.color === color ? null : { ...r, color }));
  }

  /** Clears the region's cells, removes it from the table and retires its id; one undo step. Returns the rows changed ([0, 0] for an empty region), or null when there is no such region. */
  deleteRegion(id: string): [number, number] | null {
    const r = this.doc.regions.find((x) => x.id === id);
    if (!r || this.stroker) return null;
    this.commitSeaLevel();
    const { width: w, height: h } = this.grid, m = this.doc.regionMap;
    let j0 = h, j1 = 0;
    this.undo.begin('delete');
    try {
      for (let j = 0; j < h; j++) {
        for (let i = 0, k = j * w; i < w; i++, k++) {
          if (m[k] !== r.index) continue;
          let n = 1;
          while (i + n < w && m[k + n] === r.index) n++;
          this.undo.touch('regions', j, i, n);
          m.fill(0, k, k + n);
          if (j < j0) j0 = j;
          j1 = j + 1;
          i += n - 1;
          k += n - 1;
        }
      }
      this.regionVersion++;
      this.tableStep('delete', this.doc.regions.filter((x) => x.id !== id));
    } finally {
      this.undo.end();
    }
    return j1 > j0 ? [j0, j1] : [0, 0];
  }

  /** Statistics of the regions on the map (memoised until the next region change). */
  regionStats(): Map<number, RegionStat> {
    if (this.memo?.version !== this.regionVersion) this.memo = { version: this.regionVersion, stats: regionStats(this.grid, this.doc.regionMap) };
    return this.memo.stats;
  }

  private checkValue(v: number): void {
    if (v !== 0 && !this.doc.regions.some((r) => r.index === v)) throw new RangeError(t('Das Land mit der Nummer {v} steht nicht in der Tabelle.', { v }));
  }

  private setTable(regions: Region[]): void {
    this.doc.regions = regions;
    const live = new Set(regions.map((r) => r.id)), retired = this.issued.filter((id) => !live.has(id));
    if (retired.length) this.doc.retiredRegionIds = retired;
    else delete this.doc.retiredRegionIds;
    this.regionVersion++;
  }

  /** Replaces the table as one undo step (nested inside an open step, part of it). */
  private tableStep(label: string, after: Region[]): void {
    const before = this.doc.regions;
    this.undo.begin(label);
    this.setTable(after);
    this.undo.record({ undo: () => this.setTable(before), redo: () => this.setTable(after), bytes: 64 * (before.length + after.length + 2) });
    this.undo.end();
  }

  private editRegion(id: string, label: string, f: (r: Region) => Region | null): boolean {
    const k = this.doc.regions.findIndex((x) => x.id === id);
    if (k < 0 || this.stroker) return false;
    const next = f(this.doc.regions[k]);
    if (!next) return false;
    this.commitSeaLevel();
    const regions = this.doc.regions.slice();
    regions[k] = next;
    this.tableStep(label, regions);
    return true;
  }

  /** Adds a stroke point; returns the rows [j0, j1) that changed, or null when none did. */
  strokeTo(latDeg: number, lonDeg: number): [number, number] | null {
    if (!this.stroker) return null;
    this.dirty = [Infinity, -Infinity];
    this.strokeCells += this.stroker.to(latDeg, lonDeg);
    return this.dirty[1] > this.dirty[0] ? [this.dirty[0], this.dirty[1]] : null;
  }

  /** Closes the stroke; true when it changed something (a step was pushed). */
  endStroke(): boolean {
    if (!this.stroker) return false;
    this.stroker = null;
    this.regionStroke = false;
    return this.undo.end();
  }

  /** Sets the sea level (metres, rounded, clamped to SEA_LEVEL_RANGE); successive calls until commit are one step. */
  setSeaLevel(m: number): boolean {
    if (this.stroker || !Number.isFinite(m)) return false;
    const v = Math.round(Math.min(SEA_LEVEL_RANGE[1], Math.max(SEA_LEVEL_RANGE[0], m)));
    if (!this.sea) {
      if (v === this.doc.seaLevelM) return false;
      const c: SeaChange = { from: this.doc.seaLevelM, to: v };
      this.undo.begin('sea');
      this.undo.record({ undo: () => void (this.doc.seaLevelM = c.from), redo: () => void (this.doc.seaLevelM = c.to), bytes: 16 });
      this.sea = c;
    }
    this.sea.to = v;
    const changed = this.doc.seaLevelM !== v;
    this.doc.seaLevelM = v;
    return changed;
  }

  /** Closes an open sea-level step (a slider released). */
  commitSeaLevel(): void {
    if (!this.sea) return;
    this.sea = null;
    this.undo.end();
  }

  /** Undo the last step; true when something was reverted (the whole map may have changed). */
  undoStep(): boolean {
    if (this.stroker) return false;
    this.commitSeaLevel();
    this.regionVersion++;
    return this.undo.undo();
  }

  redoStep(): boolean {
    if (this.stroker) return false;
    this.commitSeaLevel();
    this.regionVersion++;
    return this.undo.redo();
  }

  /** Ocean share of the sphere's area (0..1) and land fraction per 2° band, north to south. */
  stats(): { ocean: number; bands: Float64Array } {
    return landStats(this.grid, this.doc.elevation, this.doc.seaLevelM);
  }
}

const sessions = new WeakMap<WorldDoc, EditSession>();

/** The edit session of a world document (created on first use; it lives as long as the document). */
export function sessionFor(doc: WorldDoc): EditSession {
  let s = sessions.get(doc);
  if (!s) sessions.set(doc, (s = new EditSession(doc)));
  return s;
}
