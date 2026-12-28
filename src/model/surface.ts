// SurfaceInput: what the climate model reads from a map (coupling stage A, docs/ARCHITECTURE.md): the land
// fraction per latitude band. It is the model's second input next to Params and is read only when
// `planet.landMode` is 'map'; with any other land mode a surface is ignored.
// Contract: pure. The table does not depend on the model's band grid: its bands have the width `bandDeg`
// (which must divide 180) and run north to south, band b covering the latitudes
// [90 − (b+1)·bandDeg, 90 − b·bandDeg]. landFractionOnGrid() maps it onto the model grid (south to north,
// src/model/grid.ts) conservatively: each model band gets the area-weighted mean (weight sin φ₊ − sin φ₋ of the
// overlap) of the table bands it covers, so the global land share is kept for every model band width; equal
// band widths copy the values bit for bit. Land mode 'map' without a surface is an error, never a silent fallback.
// Not captured: where in a band the land sits (longitude, shape of the continents, coast length), elevation,
// and the kind of land (ice sheet, desert, forest). The model sees one land fraction per band; its land
// column has one albedo law. Whoever derives the table decides what counts as land (src/climate2d/derive.ts).
import { DEG } from './constants';
import { landFractionField } from './earthLand';
import type { Grid } from './grid';
import type { PlanetParams } from './params';

export interface SurfaceInput {
  /** Width of the table's latitude bands in degrees; divides 180. */
  bandDeg: number;
  /** Land fraction per band, 0..1, north to south; length 180 / bandDeg. */
  landFraction: number[];
}

/** Why `s` is not a usable surface, or null when it is. */
export function surfaceProblem(s: unknown): string | null {
  if (typeof s !== 'object' || s === null) return 'surface is not an object';
  const { bandDeg, landFraction } = s as Partial<SurfaceInput>;
  if (typeof bandDeg !== 'number' || !(bandDeg > 0) || !Number.isFinite(bandDeg)) return `surface band width must be a positive number, got ${String(bandDeg)}`;
  const n = 180 / bandDeg;
  if (n < 1 || Math.abs(n - Math.round(n)) > 1e-9) return `surface band width must divide 180°, got ${bandDeg}`;
  if (!Array.isArray(landFraction)) return 'surface land fractions must be a plain array';
  if (landFraction.length !== Math.round(n)) return `surface needs ${Math.round(n)} land fractions, got ${landFraction.length}`;
  for (let b = 0; b < landFraction.length; b++) {
    const f = landFraction[b];
    if (typeof f !== 'number' || !(f >= -1e-9 && f <= 1 + 1e-9)) return `surface land fraction of band ${b} must lie in 0..1, got ${String(f)}`;
  }
  return null;
}

/** The surface's land fraction on the model grid (length grid.nb, south to north); throws on an unusable surface. */
export function landFractionOnGrid(grid: Grid, s: SurfaceInput): Float64Array {
  const problem = surfaceProblem(s);
  if (problem) throw new RangeError(problem);
  const ns = s.landFraction.length, sd = s.bandDeg, md = grid.bandDeg;
  const out = new Float64Array(grid.nb);
  for (let i = 0; i < grid.nb; i++) {
    const lo = -90 + md * i, hi = lo + md;
    // table bands that overlap [lo, hi]: b from the one holding hi down to the one holding lo
    const bA = Math.max(0, Math.floor((90 - hi) / sd + 1e-9)), bB = Math.min(ns - 1, Math.ceil((90 - lo) / sd - 1e-9) - 1);
    let land = 0, area = 0, hits = 0, only = 0;
    for (let b = bA; b <= bB; b++) {
      const top = Math.min(hi, 90 - b * sd), bot = Math.max(lo, 90 - (b + 1) * sd);
      if (top - bot <= 1e-9) continue;
      const a = Math.sin(top * DEG) - Math.sin(bot * DEG);
      land += s.landFraction[b] * a;
      area += a;
      hits++;
      only = s.landFraction[b];
    }
    const f = hits === 1 ? only : area > 0 ? land / area : 0;
    out[i] = Math.min(1, Math.max(0, f));
  }
  return out;
}

/** Land share of the whole sphere (0..1) of a surface. */
export function surfaceLandShare(s: SurfaceInput): number {
  let land = 0;
  for (let b = 0; b < s.landFraction.length; b++) {
    const top = 90 - b * s.bandDeg, bot = top - s.bandDeg;
    land += s.landFraction[b] * (Math.sin(top * DEG) - Math.sin(bot * DEG));
  }
  return Math.min(1, Math.max(0, land / 2));
}

/** The model's land fraction per band for a planet: the built-in tables, or the surface when landMode is 'map'. */
export function landFractionFor(grid: Grid, planet: PlanetParams, surface?: SurfaceInput): Float64Array {
  if (planet.landMode !== 'map') return landFractionField(grid, planet.landMode, planet.oceanFraction);
  if (!surface) throw new Error('Landverteilung „aus der Karte“: Es liegt keine Karte vor (SurfaceInput fehlt).');
  return landFractionOnGrid(grid, surface);
}
