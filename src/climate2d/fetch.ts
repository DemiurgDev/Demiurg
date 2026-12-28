// fetch: the continentality weight w per map cell (coupling stage B, docs/ARCHITECTURE.md), from an upwind
// sweep along the model's wind belts. w = 0 is air that has been over the sea for a long way, w = 1 air that has
// been over land for a long way.
// Contract: pure; the same map, planet radius, belts and options always give the same field (Float32, row-major
// like the map, defined for land and sea cells alike).
// Method:
//   - Wind is purely zonal and set by latitude alone: easterly (air moves west) equatorward of `hadleyDeg` and
//     poleward of `ferrelDeg`, westerly between them. These are the belt edges of the model run (ClimateResult).
//   - Along the air's path w relaxes towards 1 over land with the e-folding length `landKm` and towards 0 over
//     sea with `seaKm` (distances on the sphere: a cell is R cos(lat) dLon wide). A row is a closed circle, so
//     the sweep starts from the row's own periodic state (solved exactly, not iterated).
//   - Within `beltBlendDeg` of a belt edge the easterly and the westerly sweep are mixed linearly, so the edge is
//     not a seam. Afterwards w is averaged over +-`mixDeg` of latitude (box mean along the meridian): eddies mix
//     air across latitudes, and a row never sees its neighbours otherwise.
// Assumptions (shown in the assumptions view): the four numbers in FETCH_DEFAULTS. They are plausible round
// values, not a fit: against the Earth station table (CALIBRATION.md, "2D temperature") the RMSE moves by about
// 1 K in January (7.6 to 8.8 K) and 0.2 K in July for land lengths of 500..6000 km and sea lengths of
// 300..3000 km, because the station errors come from the zonal model's columns and the fixed lapse rate. What
// the lengths do set is the contrast along a latitude: London minus Irkutsk in January is 21 K at the defaults
// (observed 23 K) and anything from 13 to 22 K inside those ranges (measured after the M23 recalibration; the
// lengths themselves are older). The defaults were picked with that table in view, so the contrast is not
// independent evidence.
// Not validated on any other map.
// Not captured: meridional and monsoon winds, stationary waves, winds deflected or blocked by mountains (a
// range does not shelter its lee), ocean currents (the west coast of a continent is as mild as its latitude's
// sea column, no Gulf Stream), lakes and inland seas above sea level, seasonal shifts of the belts.
import { makeGrid, rowLat } from '../map';
import type { MapSource } from './derive';

export interface FetchOptions {
  /** e-folding length over land towards w = 1, km. */
  landKm: number;
  /** e-folding length over sea towards w = 0, km. */
  seaKm: number;
  /** Half-width of the transition between two wind belts, degrees of latitude. */
  beltBlendDeg: number;
  /** Half-width of the meridional box mean, degrees of latitude. */
  mixDeg: number;
}

export const FETCH_DEFAULTS: Readonly<FetchOptions> = { landKm: 3000, seaKm: 1000, beltBlendDeg: 5, mixDeg: 3 };

/** Edges of the wind belts in degrees of |latitude| (ClimateResult.hadleyDeg, .ferrelDeg). */
export interface WindBelts {
  hadleyDeg: number;
  ferrelDeg: number;
}

/** Share of easterly wind at a latitude: 1 in the trades and the polar easterlies, 0 in the westerlies. */
export function easterlyShare(latDeg: number, belts: WindBelts, blendDeg: number): number {
  const a = Math.abs(latDeg);
  const ramp = (x: number): number => (blendDeg > 0 ? Math.min(1, Math.max(0, 0.5 + x / (2 * blendDeg))) : x >= 0 ? 1 : 0);
  // westerly share rises across the Hadley edge and falls across the Ferrel edge
  const westerly = Math.min(ramp(a - belts.hadleyDeg), 1 - ramp(a - belts.ferrelDeg));
  return 1 - Math.max(0, westerly);
}

/**
 * One closed row: `out[i]` is w of the air leaving cell i, for air moving in direction `dir` (+1 east, -1 west).
 * `gain` = share of the gap to 1 closed per land cell, `keep` = share of w kept per sea cell.
 */
function sweepRow(land: Uint8Array, off: number, n: number, dir: 1 | -1, gain: number, keep: number, out: Float32Array): void {
  // one lap is an affine map w -> a w + b; its fixed point is the periodic state
  let a = 1;
  let b = 0;
  let i = dir === 1 ? 0 : n - 1;
  for (let k = 0; k < n; k++, i += dir) {
    if (land[off + i]) {
      a *= 1 - gain;
      b = b + (1 - b) * gain;
    } else {
      a *= keep;
      b *= keep;
    }
  }
  let w = a < 1 ? b / (1 - a) : b;
  i = dir === 1 ? 0 : n - 1;
  for (let k = 0; k < n; k++, i += dir) {
    w = land[off + i] ? w + (1 - w) * gain : w * keep;
    out[i] = w;
  }
}

/**
 * The continentality weight of every cell, 0..1. `radiusKm` is the planet's radius. Throws RangeError on a grid
 * that is not 2:1, an elevation of the wrong length or options that are not positive lengths.
 */
export function continentality(src: MapSource, radiusKm: number, belts: WindBelts, o: FetchOptions = FETCH_DEFAULTS): Float32Array {
  const g = makeGrid(src.width, src.height);
  const { width: W, height: H } = g;
  if (src.elevation.length !== W * H) throw new RangeError(`elevation has ${src.elevation.length} values, the grid ${W * H}`);
  if (!(radiusKm > 0) || !(o.landKm > 0) || !(o.seaKm > 0) || !(o.beltBlendDeg >= 0) || !(o.mixDeg >= 0)) {
    throw new RangeError('continentality: radius and lengths must be positive');
  }
  const land = new Uint8Array(W * H);
  for (let k = 0; k < land.length; k++) land[k] = src.elevation[k] > src.seaLevelM ? 1 : 0;

  const swept = new Float32Array(W * H);
  const east = new Float32Array(W);
  const west = new Float32Array(W);
  const dLon = (2 * Math.PI) / W;
  for (let j = 0; j < H; j++) {
    const lat = rowLat(g, j);
    const dx = radiusKm * Math.cos((lat * Math.PI) / 180) * dLon;
    const gain = 1 - Math.exp(-dx / o.landKm);
    const keep = Math.exp(-dx / o.seaKm);
    const e = easterlyShare(lat, belts, o.beltBlendDeg);
    const off = j * W;
    if (e > 0) sweepRow(land, off, W, -1, gain, keep, west); // easterly wind: the air moves west
    if (e < 1) sweepRow(land, off, W, 1, gain, keep, east);
    for (let i = 0; i < W; i++) swept[off + i] = (e > 0 ? e * west[i] : 0) + (e < 1 ? (1 - e) * east[i] : 0);
  }

  return meridionalBoxMean(swept, W, H, o.mixDeg);
}

/**
 * Box mean of a row-major field over +-`mixDeg` of latitude along each meridian (the window cut off at the
 * poles), clamped to 0..1. Returns `swept` itself when the window is narrower than one row.
 */
export function meridionalBoxMean(swept: Float32Array, W: number, H: number, mixDeg: number): Float32Array {
  const r = Math.round((mixDeg * H) / 180);
  if (r < 1) return swept;
  // box mean over rows j-r..j+r of the same column
  const out = new Float32Array(W * H);
  const acc = new Float64Array(W);
  let rows = 0;
  const add = (j: number, sign: 1 | -1): void => {
    const off = j * W;
    for (let i = 0; i < W; i++) acc[i] += sign * swept[off + i];
    rows += sign;
  };
  for (let j = 0; j <= Math.min(r, H - 1); j++) add(j, 1);
  for (let j = 0; j < H; j++) {
    const off = j * W;
    for (let i = 0; i < W; i++) out[off + i] = Math.min(1, Math.max(0, acc[i] / rows));
    if (j + r + 1 < H) add(j + r + 1, 1);
    if (j - r >= 0) add(j - r, -1);
  }
  return out;
}
