// Brush: spherical-cap dabs on the elevation raster and great-circle strokes.
// Contract: pure functions on a PaintTarget (grid, Int16 elevation, sea level); no DOM; a dab allocates
// per dab, not per cell. A dab touches exactly the cells whose centre lies within the angular radius ρ of the
// dab centre. Per row j (centre latitude φ) the longitude half-width follows from
//   cos Δλ = (cos ρ − sin φ sin φ0) / (cos φ cos φ0),
// and the whole row when the right side is ≤ −1 (the cap contains a pole). Footprints are spans of
// columns in unwrapped column units, so a dab across the 180° seam is the same dab shifted by whole
// columns (bit for bit when the centre's column coordinate is exact).
// The painted area is a pixel count, so it differs from 2π(1 − cos ρ) by roughly 1/(cells in ρ):
// under 2 % from about 20 cells of radius (5° on the default 1440×720 grid), 2.5–4.5 % at 1°–3°.
// Right before the first cell of a span actually changes, the optional `before(j, k0, n)` callback
// runs (undo snapshots); a dab that changes nothing calls it never.
// Ops: land / ocean set cells binary over the cap (ocean cells to sea + landM, land cells to
// sea − oceanM); raise / lower add ±amountM × strength × fall-off; smooth blends each cell toward the
// metric (cell-area) weighted mean of its 3×3 neighbourhood. For smoothing the pole row counts as
// one cell centred on the pole: neighbours read it as its row mean; it is part of the dab exactly when
// the cap contains the pole (whether or not a row centre is inside), and then every cell of the row
// blends toward one target (area-weighted mean of polar cell and next row) by one factor, strength ×
// fall-off at the pole: continuous in strength and position, and the row is uniform at factor 1.
// Results round to Int16 and clamp; land/ocean do nothing when no Int16 value lies on the other side
// of the sea level. Strength and hardness clamp to 0..1; radius outside (0°, 90°], latitude outside
// ±90°, an unknown op, a grid or elevation length that do not match, or a non-finite number is a
// RangeError. Antipodal stroke points take the great circle through the north pole.
// Not captured: erosion, isostasy, any physical meaning of "raise" beyond adding metres.

import { gridProblem, latLonToVector, rowCellArea, rowLat, type Grid } from './grid';

export type BrushOp = 'land' | 'ocean' | 'raise' | 'lower' | 'smooth';

export interface Brush {
  op: BrushOp;
  /** Angular radius of the cap, degrees (0, 90]. */
  radiusDeg: number;
  /** 0..1; scales raise/lower and the smoothing blend. Default 1. */
  strength?: number;
  /** Share of the radius at full effect; beyond it a smoothstep fall-off to 0 at the edge. Default 0.5. */
  hardness?: number;
  /** raise/lower: metres at the centre per dab at strength 1. Default 100. */
  amountM?: number;
  /** land: height above sea level given to ocean cells. Default 100. */
  landM?: number;
  /** ocean: depth below sea level given to land cells. Default 200. */
  oceanM?: number;
}

export interface PaintTarget {
  grid: Grid;
  elevation: Int16Array;
  seaLevelM: number;
}

/** Cells k0 .. k0+n−1 of row j, k in unwrapped column units (column = k mod width). */
export interface Span {
  j: number;
  k0: number;
  n: number;
}

export type BeforeWrite = (j: number, k0: number, n: number) => void;
export type LatLon = readonly [number, number];

const D2R = Math.PI / 180;

/** Fractional column coordinate of a longitude (column centres are integers). */
export function lonToCol(g: Grid, lonDeg: number): number {
  return ((lonDeg + 180) * g.width) / 360 - 0.5;
}

/** Row spans (north to south) of the cap of radius ρ around (lat0, lon0). */
export function capFootprint(g: Grid, lat0: number, lon0: number, radiusDeg: number): Span[] {
  const out: Span[] = [];
  const rho = Math.min(180, Math.max(0, radiusDeg)) * D2R;
  const phi0 = lat0 * D2R, s0 = Math.sin(phi0), c0 = Math.cos(phi0), cr = Math.cos(rho);
  const colRad = (2 * Math.PI) / g.width;
  const col0 = lonToCol(g, lon0);
  const jA = Math.max(0, Math.floor(((90 - lat0 - radiusDeg) * g.height) / 180) - 1);
  const jB = Math.min(g.height - 1, Math.ceil(((90 - lat0 + radiusDeg) * g.height) / 180) + 1);
  for (let j = jA; j <= jB; j++) {
    const phi = rowLat(g, j) * D2R;
    const num = cr - Math.sin(phi) * s0, den = Math.cos(phi) * c0;
    let half: number; // half-width in columns; Infinity = whole row
    if (den < 1e-15) {
      if (num > 1e-15) continue;
      half = Infinity;
    } else {
      const x = num / den;
      if (x > 1) continue;
      half = x <= -1 ? Infinity : Math.acos(x) / colRad;
    }
    if (half === Infinity) { out.push({ j, k0: 0, n: g.width }); continue; }
    const k0 = Math.ceil(col0 - half), k1 = Math.floor(col0 + half);
    if (k1 < k0) continue;
    if (k1 - k0 + 1 >= g.width) out.push({ j, k0: 0, n: g.width });
    else out.push({ j, k0, n: k1 - k0 + 1 });
  }
  return out;
}

/** Fall-off weight at distance t × radius (t = 0 centre, 1 edge). */
export function falloff(t: number, hardness: number): number {
  if (t <= hardness) return 1;
  if (t >= 1) return 0;
  const u = (1 - t) / (1 - hardness);
  return u * u * (3 - 2 * u);
}

function clampI16(v: number): number {
  return Math.max(-32768, Math.min(32767, Math.round(v)));
}

/** Value of cell (i, j) as the smoother sees it: the pole rows read as their mean. */
function sample(t: PaintTarget, i: number, j: number, poleN: number, poleS: number): number {
  if (j === 0) return poleN;
  if (j === t.grid.height - 1) return poleS;
  return t.elevation[j * t.grid.width + i];
}

function rowMean(t: PaintTarget, j: number): number {
  const w = t.grid.width, e = t.elevation;
  let s = 0;
  for (let i = 0, o = j * w; i < w; i++) s += e[o + i];
  return s / w;
}

/** Smoothing target of cell (i, j): metric-weighted mean of the 3×3 neighbourhood (pole row = one cell). */
function smoothTarget(t: PaintTarget, i: number, j: number, poleN: number, poleS: number, areas: Float64Array): number {
  const g = t.grid, w = g.width, h = g.height;
  if (j === 0 || j === h - 1) {
    // the polar cap cell and its ring of neighbours, the whole next row
    const pole = j === 0 ? poleN : poleS, jn = j === 0 ? 1 : h - 2;
    const capA = w * areas[j], ringA = w * areas[jn];
    const ring = jn === 0 ? poleN : jn === h - 1 ? poleS : rowMean(t, jn);
    return (capA * pole + ringA * ring) / (capA + ringA);
  }
  let s = 0, a = 0;
  for (let dj = -1; dj <= 1; dj++) {
    const jj = j + dj, ar = areas[jj];
    for (let di = -1; di <= 1; di++) {
      const ii = (i + di + w) % w;
      s += ar * sample(t, ii, jj, poleN, poleS);
      a += ar;
    }
  }
  return s / a;
}

const OPS: readonly BrushOp[] = ['land', 'ocean', 'raise', 'lower', 'smooth'];

function checkDab(t: PaintTarget, lat0: number, lon0: number, b: Brush): void {
  const bad = (what: string, v: unknown) => new RangeError(`brush ${what} invalid: ${v}`);
  const gp = gridProblem(t.grid.width, t.grid.height);
  if (gp) throw new RangeError(gp);
  if (t.elevation.length !== t.grid.width * t.grid.height) throw bad('target elevation length', t.elevation.length);
  if (!Number.isFinite(t.seaLevelM)) throw bad('target sea level', t.seaLevelM);
  if (!OPS.includes(b.op)) throw bad('op', b.op);
  if (!(b.radiusDeg > 0 && b.radiusDeg <= 90)) throw bad('radius (0, 90] degrees', b.radiusDeg);
  if (!(lat0 >= -90 && lat0 <= 90)) throw bad('centre latitude', lat0);
  if (!Number.isFinite(lon0)) throw bad('centre longitude', lon0);
  for (const k of ['strength', 'hardness', 'amountM', 'landM', 'oceanM'] as const)
    if (b[k] !== undefined && !Number.isFinite(b[k])) throw bad(k, b[k]);
}

/** Paints one dab; returns the number of cells whose value changed. */
export function dab(t: PaintTarget, lat0: number, lon0: number, brush: Brush, before?: BeforeWrite): number {
  checkDab(t, lat0, lon0, brush);
  lon0 = (((lon0 + 180) % 360) + 360) % 360 - 180;
  const g = t.grid, w = g.width, e = t.elevation;
  const spans = capFootprint(g, lat0, lon0, brush.radiusDeg);
  const strength = Math.min(1, Math.max(0, brush.strength ?? 1)), hard = Math.min(1, Math.max(0, brush.hardness ?? 0.5));
  const sea = t.seaLevelM;
  const rho = brush.radiusDeg * D2R, phi0 = lat0 * D2R, s0 = Math.sin(phi0), c0 = Math.cos(phi0);
  const col0 = lonToCol(g, lon0), colRad = (2 * Math.PI) / w;
  const weight = (j: number, k: number): number => {
    let dk = k - col0;
    dk -= w * Math.round(dk / w);
    const phi = rowLat(g, j) * D2R;
    const cd = Math.sin(phi) * s0 + Math.cos(phi) * c0 * Math.cos(dk * colRad);
    const d = Math.acos(Math.max(-1, Math.min(1, cd)));
    return falloff(d / rho, hard);
  };
  let changed = 0;
  // `before` runs once per span, right before its first actual change
  const write = (sp: Span, idx: number, v: number, state: { guarded: boolean }): void => {
    if (e[idx] === v) return;
    if (!state.guarded) { before?.(sp.j, sp.k0, sp.n); state.guarded = true; }
    e[idx] = v;
    changed++;
  };
  if (brush.op === 'smooth') {
    // read everything first so the result does not depend on the visiting order
    const areas = new Float64Array(g.height);
    for (let j = 0; j < g.height; j++) areas[j] = rowCellArea(g, j);
    const poleN = rowMean(t, 0), poleS = rowMean(t, g.height - 1);
    // the pole row is one cell centred on the pole: in the dab exactly when the cap contains the pole;
    // then every cell of the row blends toward the polar cell's one target with the pole's weight
    const work: { sp: Span; f: number; target: number }[] = [];
    let total = 0;
    for (const sp of spans) if (sp.j !== 0 && sp.j !== g.height - 1) { work.push({ sp, f: NaN, target: NaN }); total += sp.n; }
    for (const j of g.height > 1 ? [0, g.height - 1] : [0]) {
      const dPole = (j === 0 ? 90 - lat0 : 90 + lat0) * D2R;
      const f = dPole <= rho ? strength * falloff(dPole / rho, hard) : 0;
      if (f > 0) { work.push({ sp: { j, k0: 0, n: w }, f, target: smoothTarget(t, 0, j, poleN, poleS, areas) }); total += w; }
    }
    const vals = new Int16Array(total);
    let n = 0;
    for (const { sp, f, target } of work)
      for (let k = sp.k0; k < sp.k0 + sp.n; k++) {
        const i = ((k % w) + w) % w, old = e[sp.j * w + i];
        vals[n++] = Number.isNaN(f)
          ? clampI16(old + (smoothTarget(t, i, sp.j, poleN, poleS, areas) - old) * strength * weight(sp.j, k))
          : clampI16(old + (target - old) * f);
      }
    n = 0;
    for (const { sp } of work) {
      const st = { guarded: false };
      for (let k = sp.k0; k < sp.k0 + sp.n; k++) write(sp, sp.j * w + (((k % w) + w) % w), vals[n++], st);
    }
    return changed;
  }
  const landV = clampI16(Math.max(Math.floor(sea) + 1, sea + (brush.landM ?? 100)));
  const oceanV = clampI16(Math.min(Math.ceil(sea) - 1, sea - (brush.oceanM ?? 200)));
  const amount = (brush.op === 'lower' ? -1 : 1) * (brush.amountM ?? 100) * strength;
  // at the Int16 limits no land (or ocean) value exists on the other side of the sea level
  if ((brush.op === 'land' && !(landV > sea)) || (brush.op === 'ocean' && !(oceanV <= sea))) return 0;
  for (const sp of spans) {
    const st = { guarded: false };
    for (let k = sp.k0; k < sp.k0 + sp.n; k++) {
      const idx = sp.j * w + (((k % w) + w) % w), old = e[idx];
      let v = old;
      if (brush.op === 'land') { if (old <= sea) v = landV; }
      else if (brush.op === 'ocean') { if (old > sea) v = oceanV; }
      else v = clampI16(old + amount * weight(sp.j, k));
      write(sp, idx, v, st);
    }
  }
  return changed;
}

/** Point at share f along the great circle from a to b (degrees in, degrees out). */
export function slerpLatLon(a: LatLon, b: LatLon, f: number): [number, number] {
  const va = latLonToVector(a[0], a[1]), vb = latLonToVector(b[0], b[1]);
  const dot = Math.max(-1, Math.min(1, va[0] * vb[0] + va[1] * vb[1] + va[2] * vb[2]));
  const th = Math.acos(dot);
  let p: number[];
  if (th < 1e-12) p = va;
  else if (th > Math.PI - 1e-9) {
    // antipodes: no unique great circle; take the one through the north pole (through lon 0 at the poles)
    let n = [-va[0] * va[1], 1 - va[1] * va[1], -va[2] * va[1]];
    if (Math.hypot(n[0], n[1], n[2]) < 1e-6) n = [1 - va[0] * va[0], -va[1] * va[0], -va[2] * va[0]];
    const nl = Math.hypot(n[0], n[1], n[2]), c = Math.cos(f * Math.PI), sn = Math.sin(f * Math.PI) / nl;
    p = [c * va[0] + sn * n[0], c * va[1] + sn * n[1], c * va[2] + sn * n[2]];
  } else {
    const sa = Math.sin((1 - f) * th) / Math.sin(th), sb = Math.sin(f * th) / Math.sin(th);
    p = [sa * va[0] + sb * vb[0], sa * va[1] + sb * vb[1], sa * va[2] + sb * vb[2]];
  }
  const r = Math.hypot(p[0], p[1], p[2]);
  return [Math.asin(Math.max(-1, Math.min(1, p[1] / r))) / D2R, Math.atan2(-p[2], p[0]) / D2R];
}

/** Great-circle distance in degrees. */
export function arcDeg(a: LatLon, b: LatLon): number {
  const va = latLonToVector(a[0], a[1]), vb = latLonToVector(b[0], b[1]);
  const cr = [va[1] * vb[2] - va[2] * vb[1], va[2] * vb[0] - va[0] * vb[2], va[0] * vb[1] - va[1] * vb[0]];
  return Math.atan2(Math.hypot(cr[0], cr[1], cr[2]), va[0] * vb[0] + va[1] * vb[1] + va[2] * vb[2]) / D2R;
}

/**
 * Walks a stroke: a stamp at the first point, then one every `spacingDeg` along the great circles between
 * successive points; the leftover distance carries over from one segment to the next. The stamp returns the
 * number of cells it changed (the terrain brush below, the region brush in regions.ts).
 */
export class StrokeWalker {
  private last: LatLon | null = null;
  private carry = 0;
  dabs = 0;
  constructor(readonly spacingDeg: number, private stamp: (lat: number, lon: number) => number) {
    if (!(spacingDeg > 0) || !Number.isFinite(spacingDeg)) throw new RangeError(`stroke spacing must be > 0, got ${spacingDeg}`);
  }

  /** Adds a point; returns the number of cells changed. */
  to(lat: number, lon: number): number {
    if (!(lat >= -90 && lat <= 90) || !Number.isFinite(lon)) throw new RangeError(`stroke point invalid: ${lat}, ${lon}`);
    const p: LatLon = [lat, lon];
    let changed = 0;
    if (!this.last) {
      changed += this.stamp(lat, lon);
      this.dabs++;
      this.last = p;
      return changed;
    }
    const len = arcDeg(this.last, p), step = this.spacingDeg;
    let s = step - this.carry;
    for (; s <= len + 1e-12; s += step) {
      const q = slerpLatLon(this.last, p, len > 0 ? s / len : 0);
      changed += this.stamp(q[0], q[1]);
      this.dabs++;
    }
    this.carry = len - (s - step);
    this.last = p;
    return changed;
  }
}

/** Incremental terrain stroke: dabs of `brush` every `radius / 3`. */
export class Stroker extends StrokeWalker {
  constructor(t: PaintTarget, brush: Brush, before?: BeforeWrite) {
    super(brush.radiusDeg / 3, (lat, lon) => dab(t, lat, lon, brush, before));
  }
}

/** Paints a whole stroke through `points`; returns the number of cell changes. */
export function paintStroke(t: PaintTarget, points: readonly LatLon[], brush: Brush, before?: BeforeWrite): number {
  const s = new Stroker(t, brush, before);
  let n = 0;
  for (const p of points) n += s.to(p[0], p[1]);
  return n;
}
