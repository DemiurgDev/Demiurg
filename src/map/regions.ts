// Regions (countries) on the map grid: stable slug ids, free raster indices, per-region statistics, the region brush
// and the flood fill.
// Contract: pure, no DOM. A region is the set of cells whose value in the Uint16 regions raster is its index
// (0 = no region); the table (src/world Region) holds id, name and colour. Grid conventions: src/map/grid.ts.
// - regionSlug: lower case a-z, 0-9 and '-', umlauts transliterated (ä → ae, ß → ss), other accents dropped,
//   at most 64 characters; "region" when nothing is left; a taken slug gets "-2", "-3", ... . The caller passes
//   every id it must never hand out again (the table and the retired ids of the world).
// - regionStats: per index present in the raster, its cell count, area (steradians and share of the sphere), the
//   centroid as the area-weighted mean of the cells' unit vectors, snapped to the member cell whose centre is nearest
//   to it (so the label of a C shape sits on the C, and a region across the 180° seam or over a pole has its centre
//   where it is, not at the mean of its longitudes), and the angular radius: the largest great-circle distance from
//   the snapped centre to a member cell centre. When the mean vector vanishes (a ring round the planet) the snapped
//   centre is the region's first cell in raster order.
// - Brush: every cell whose centre lies within the cap (capFootprint of brush.ts) gets `value` (0 erases). With
//   `landOnly` a non-zero value goes on land cells only (elevation above sea level); erasing ignores it.
// - Fill: 4-connected flood fill from the seed cell over cells of the seed's value; longitude wraps, and a cell of
//   a polar row also neighbours the cell half a turn round in the same row (across the pole). With `landOnly` and a
//   non-zero value it spreads over land cells only, so it never crosses the sea.
// Writes call `before(j, k0, n)` right before cells k0..k0+n−1 of row j change (undo snapshots), as in brush.ts.
// Not captured: anything finer than one cell (28 km at 1440 × 720), enclaves as separate parts (a region is one
// index, whatever its shape), and any meaning of a border beyond "the neighbour's index differs".

import { capFootprint, StrokeWalker, type BeforeWrite } from './brush';
import { cellAt, colLon, rowCellAreas, rowLat, type Grid } from './grid';

export const MAX_REGION_INDEX = 65535;
export const SLUG_MAX = 64;

const D2R = Math.PI / 180;

/** A stable slug for `name` that is not in `taken`. */
export function regionSlug(name: string, taken: ReadonlySet<string>): string {
  let s = name.toLowerCase()
    .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  if (!s) s = 'region';
  const fit = (base: string, suffix: string) => base.slice(0, SLUG_MAX - suffix.length).replace(/-+$/, '') + suffix;
  let out = fit(s, '');
  for (let k = 2; taken.has(out); k++) out = fit(s, `-${k}`);
  return out;
}

/** Smallest index 1..65535 that is neither in `used` (the table) nor on any cell of the raster; 0 when none is left. */
export function freeRegionIndex(used: Iterable<number>, regionMap: ArrayLike<number>): number {
  const busy = new Uint8Array(MAX_REGION_INDEX + 1);
  for (const v of used) if (v >= 0 && v <= MAX_REGION_INDEX) busy[v] = 1;
  for (let k = 0; k < regionMap.length; k++) busy[regionMap[k]] = 1;
  for (let v = 1; v <= MAX_REGION_INDEX; v++) if (!busy[v]) return v;
  return 0;
}

export interface RegionStat {
  index: number;
  cells: number;
  /** Area on the unit sphere, steradians. */
  areaSr: number;
  /** Share of the sphere's area, 0..1. */
  share: number;
  /** Snapped centroid: the centre of the member cell nearest to the area-weighted mean direction. */
  latDeg: number;
  lonDeg: number;
  /** Largest great-circle distance from the snapped centroid to a member cell centre, degrees. */
  radiusDeg: number;
}

/** Running sums of one region (regionStats). */
interface Acc { cells: number; area: number; x: number; y: number; z: number; first: number; best: number; snap: number }

/** The snapped centre of a region (unit vector) and the smallest cosine to a member cell so far. */
interface Cap { x: number; y: number; z: number; min: number }

/** Statistics of every region index present in `regionMap` (index 0 excluded), keyed by index. */
export function regionStats(g: Grid, regionMap: ArrayLike<number>): Map<number, RegionStat> {
  const { width: w, height: h } = g;
  if (regionMap.length !== w * h) throw new RangeError(`regionMap has ${regionMap.length} cells, the grid ${w * h}`);
  const areas = rowCellAreas(g);
  const sp = new Float64Array(h), cp = new Float64Array(h), cl = new Float64Array(w), sl = new Float64Array(w);
  for (let j = 0; j < h; j++) { const p = rowLat(g, j) * D2R; sp[j] = Math.sin(p); cp[j] = Math.cos(p); }
  for (let i = 0; i < w; i++) { const l = colLon(g, i) * D2R; cl[i] = Math.cos(l); sl[i] = Math.sin(l); }
  // pass 1: count, area and the area-weighted vector sum per index (x = cos φ cos λ, y = sin φ, z = −cos φ sin λ)
  const acc = new Map<number, Acc>();
  // neighbours mostly share a region: each pass looks the index up only when it differs from the cell before
  for (let j = 0, u = 0, r: Acc | undefined; j < h; j++) {
    const a = areas[j];
    for (let i = 0, k = j * w; i < w; i++, k++) {
      const v = regionMap[k];
      if (v === 0) continue;
      if (v !== u) { r = acc.get(v); u = v; }
      if (!r) acc.set(v, (r = { cells: 0, area: 0, x: 0, y: 0, z: 0, first: k, best: -Infinity, snap: k }));
      r.cells++;
      r.area += a;
      r.x += a * cp[j] * cl[i];
      r.y += a * sp[j];
      r.z -= a * cp[j] * sl[i];
    }
  }
  for (const r of acc.values()) {
    const n = Math.hypot(r.x, r.y, r.z);
    if (n > 1e-12 * r.area) { r.x /= n; r.y /= n; r.z /= n; } else r.x = r.y = r.z = NaN; // no direction: first cell
  }
  // pass 2: the member cell nearest to the mean direction
  for (let j = 0, u = 0, r = null as unknown as Acc; j < h; j++) for (let i = 0, k = j * w; i < w; i++, k++) {
    const v = regionMap[k];
    if (v === 0) continue;
    if (v !== u) { r = acc.get(v)!; u = v; }
    if (Number.isNaN(r.x)) continue;
    const d = cp[j] * cl[i] * r.x + sp[j] * r.y - cp[j] * sl[i] * r.z;
    if (d > r.best) { r.best = d; r.snap = k; }
  }
  // pass 3: the angular radius around the snapped centre (smallest cosine)
  const caps = new Map<number, Cap>();
  for (const [v, r] of acc) {
    if (Number.isNaN(r.x)) r.snap = r.first;
    const j = Math.floor(r.snap / w), i = r.snap - j * w;
    caps.set(v, { x: cp[j] * cl[i], y: sp[j], z: -cp[j] * sl[i], min: 1 });
  }
  for (let j = 0, u = 0, s = null as unknown as Cap; j < h; j++) for (let i = 0, k = j * w; i < w; i++, k++) {
    const v = regionMap[k];
    if (v === 0) continue;
    if (v !== u) { s = caps.get(v)!; u = v; }
    const d = cp[j] * cl[i] * s.x + sp[j] * s.y - cp[j] * sl[i] * s.z;
    if (d < s.min) s.min = d;
  }
  const out = new Map<number, RegionStat>();
  for (const [v, r] of acc) {
    const j = Math.floor(r.snap / w), i = r.snap - j * w;
    out.set(v, {
      index: v, cells: r.cells, areaSr: r.area, share: r.area / (4 * Math.PI),
      latDeg: rowLat(g, j), lonDeg: colLon(g, i), radiusDeg: Math.acos(Math.max(-1, Math.min(1, caps.get(v)!.min))) / D2R,
    });
  }
  return out;
}

export interface RegionTarget {
  grid: Grid;
  regions: Uint16Array;
  /** Read for `landOnly`; land is elevation above seaLevelM. */
  elevation: ArrayLike<number>;
  seaLevelM: number;
}

export interface RegionBrush {
  /** Region index to paint, 0 erases. */
  value: number;
  /** Angular radius of the cap, degrees (0, 90]. */
  radiusDeg: number;
  /** Paint (not erase) land cells only. */
  landOnly: boolean;
}

function checkTarget(t: RegionTarget, value: number): void {
  const n = t.grid.width * t.grid.height;
  if (t.regions.length !== n || t.elevation.length !== n) throw new RangeError(`region target layers must have ${n} cells`);
  if (!Number.isInteger(value) || value < 0 || value > MAX_REGION_INDEX) throw new RangeError(`region value must be an integer 0..65535, got ${value}`);
}

/** One dab of the region brush; returns the number of cells that changed. */
export function regionDab(t: RegionTarget, lat0: number, lon0: number, b: RegionBrush, before?: BeforeWrite): number {
  checkTarget(t, b.value);
  if (!(b.radiusDeg > 0 && b.radiusDeg <= 90) || !(lat0 >= -90 && lat0 <= 90) || !Number.isFinite(lon0))
    throw new RangeError(`region dab invalid: radius ${b.radiusDeg}, point ${lat0}, ${lon0}`);
  const w = t.grid.width, r = t.regions, e = t.elevation, sea = t.seaLevelM, land = b.landOnly && b.value !== 0;
  let changed = 0;
  for (const sp of capFootprint(t.grid, lat0, lon0, b.radiusDeg)) {
    const row = sp.j * w;
    let run = -1; // start (unwrapped) of the pending run of cells to write
    const flush = (end: number) => {
      if (run < 0) return;
      before?.(sp.j, run, end - run);
      for (let k = run; k < end; k++) r[row + (((k % w) + w) % w)] = b.value;
      changed += end - run;
      run = -1;
    };
    for (let k = sp.k0; k < sp.k0 + sp.n; k++) {
      const c = row + (((k % w) + w) % w);
      const want = r[c] !== b.value && (!land || e[c] > sea);
      if (want && run < 0) run = k;
      else if (!want) flush(k);
    }
    flush(sp.k0 + sp.n);
  }
  return changed;
}

/** A region stroke: dabs every radius / 3 along the great circles between the points (as the terrain Stroker). */
export class RegionStroker extends StrokeWalker {
  constructor(t: RegionTarget, b: RegionBrush, before?: BeforeWrite) {
    super(b.radiusDeg / 3, (lat, lon) => regionDab(t, lat, lon, b, before));
  }
}

/**
 * Flood fill from the cell under (lat, lon) with `value`; returns the cells changed and the rows [j0, j1) they lie
 * in (j1 = j0 = 0 when nothing changed).
 */
export function regionFill(t: RegionTarget, lat: number, lon: number, value: number, landOnly: boolean, before?: BeforeWrite): { cells: number; rows: [number, number] } {
  checkTarget(t, value);
  if (!(lat >= -90 && lat <= 90) || !Number.isFinite(lon)) throw new RangeError(`fill point invalid: ${lat}, ${lon}`);
  const { width: w, height: h } = t.grid, r = t.regions, e = t.elevation, sea = t.seaLevelM;
  const seed = cellAt(t.grid, lat, lon).index, from = r[seed], land = landOnly && value !== 0;
  const none = { cells: 0, rows: [0, 0] as [number, number] };
  if (from === value || (land && !(e[seed] > sea))) return none;
  const ok = (k: number) => r[k] === from && (!land || e[k] > sea);
  const seen = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  let head = 0, tail = 0;
  seen[seed] = 1;
  queue[tail++] = seed;
  const visit = (k: number) => {
    if (!seen[k] && ok(k)) { seen[k] = 1; queue[tail++] = k; }
  };
  while (head < tail) {
    const k = queue[head++], j = Math.floor(k / w), i = k - j * w, row = j * w;
    visit(row + (i + 1 === w ? 0 : i + 1));
    visit(row + (i === 0 ? w - 1 : i - 1));
    const across = row + ((i + w / 2) % w);
    visit(j > 0 ? k - w : across);
    visit(j < h - 1 ? k + w : across);
  }
  const cells = queue.subarray(0, tail).sort();
  // write in runs of consecutive cells of one row, each announced to `before` first
  for (let a = 0; a < tail;) {
    const j = Math.floor(cells[a] / w);
    let b = a + 1;
    while (b < tail && cells[b] === cells[b - 1] + 1 && Math.floor(cells[b] / w) === j) b++;
    before?.(j, cells[a] - j * w, b - a);
    for (let q = a; q < b; q++) r[cells[q]] = value;
    a = b;
  }
  return { cells: tail, rows: [Math.floor(cells[0] / w), Math.floor(cells[tail - 1] / w) + 1] };
}
