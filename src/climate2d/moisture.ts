// moisture: a moisture index per land cell and the climate zone that follows from it (docs/milestones/M18.md).
// Experimental and diagnostic only: nothing here feeds back into the energy balance.
// Contract: pure. `moistureMarch` needs the map, the planet radius and the wind belts; `prepareMoisture` joins it
// with the humidity belts of one model run; the field functions then cost one pass over the cells. The index is
// 0..1 on land (0 = no rain to expect, 1 = saturated sea air that is being lifted) and NaN on sea. It is a
// relative supply of rain, not millimetres, and it knows no temperature.
// Method: index = humidity belt x moisture march.
//   March F (per cell, the same all year): air moves along the zonal wind of its belt (as in fetch.ts) and
//   carries moisture q, 1 = saturated air at sea level.
//     - ocean recharge: over sea q relaxes towards 1 with the e-folding length `seaKm`;
//     - uplift: air at height h holds at most c(h) = exp(-h / `vapourScaleM`); what it carries above that falls
//       where the ground rises (forced rain);
//     - lee drying: behind a crest the air keeps only what the crest let through and is unsaturated once it
//       descends (s = q / c(h) < 1), and it gets moisture back only over sea;
//     - rain-out: over land dq/dx = -q s / `landKm` (rain needs water and saturation), integrated exactly
//       across each cell; on flat lowland q = 1 / (1 + x / landKm) after x km.
//     F = min(1, q s + `upliftKm` x forced rain / dx): the cell's rain relative to saturated lowland air, forced
//     rain weighted by `upliftKm` (with 600 km and a 2 km scale height a slope of 1 % in saturated air adds 3).
//     A row is a closed circle: the sweep starts with the moisture it ends with (solved per row). Belt edges
//     are blended and the result is averaged over +-`mixDeg` of latitude, both as in fetch.ts.
//   Belt (per row and period, from the model run): rain = exp(-ln 2 ((lat - ITCZ) / halfWidth)^2), the rain belt
//     around the ITCZ of the model's sea column; extra = `dryFloor` equatorward of the poleward edge of the
//     model's dry belt, rising to 1 across +-`beltBlendDeg` around that edge (the storm track; it stays 1 up to
//     the pole). index = r rain + (max(rain, extra) - r rain) F with r = `convergentShare`: the share of the
//     rain-belt rain that does not depend on the zonal path (air converges from both sides; wet land recycles).
//   Zone: dryzone.ts turns the annual index into steppe and desert.
// Assumptions (shown in the assumptions view): the eight numbers of MOISTURE_DEFAULTS. They are round values, not
// a fit: `dryFloor` is the ratio of the zonal-mean rain of Earth's subtropics to that of its ITCZ (about 2
// against 6 mm a day), the lengths are those of fetch.ts, the rest was picked with the Earth checks of
// tests/moisture-earth.test.ts in view. The scale height is not scaled with gravity or temperature. Outside
// MOISTURE_OCEAN_RANGE (share of sea of the map) the march has no Earth-like case behind it: `oceanShare` and
// `oceanShareOk` let callers warn.
// Not captured: everything the zonal winds lack (monsoons and other seasonal or meridional winds, stationary
// waves, cyclone tracks, winds deflected around mountains instead of over them, seasonal shifts of the belts
// other than the ITCZ), ocean currents (no dry coast beside a cold current, no extra rain beside a warm one),
// evaporation demand (the index is the same in heat and cold), sea ice (a frozen sea recharges the air like an
// open one), lakes, rivers, groundwater and soil, snow, land cover (forest and bare ground recycle alike).
import { makeGrid, rowCellArea, rowLat, type Grid } from '../map';
import type { ClimateResult } from '../model/analysis';
import type { MapSource } from './derive';
import { easterlyShare, meridionalBoxMean, type WindBelts } from './fetch';

export interface MoistureOptions {
  /** e-folding length of the recharge over sea, km. */
  seaKm: number;
  /** Length over which saturated lowland air rains out over land, km. */
  landKm: number;
  /** Scale height of water vapour, m: air at height h holds exp(-h / it) of what it holds at sea level. */
  vapourScaleM: number;
  /** Weight of forced rain against rain-out, km. */
  upliftKm: number;
  /** Half-width of the transition between two wind belts and at the edge of the dry belt, degrees of latitude. */
  beltBlendDeg: number;
  /** Half-width of the meridional box mean, degrees of latitude. */
  mixDeg: number;
  /** Belt factor outside the rain belt, equatorward of the ramp to 1 around the dry belt's poleward edge. */
  dryFloor: number;
  /** Share of the rain-belt rain that does not depend on the zonal path. */
  convergentShare: number;
}

export const MOISTURE_DEFAULTS: Readonly<MoistureOptions> = {
  seaKm: 1000, landKm: 3000, vapourScaleM: 2000, upliftKm: 600, beltBlendDeg: 5, mixDeg: 3, dryFloor: 0.3, convergentShare: 0.5,
};

/** Share of sea of a map (by area) inside which the march has an Earth-like case behind it. */
export const MOISTURE_OCEAN_RANGE: readonly [number, number] = [0.3, 0.95];

/** The humidity belts of one model run (ClimateResult: hadleyDeg, ferrelDeg, dryBelt, itczMonthly; model.rainBeltHalfWidth). */
export interface HumidityBelts extends WindBelts {
  /** The dry belt in degrees of |latitude|, [from, to]. */
  dryBelt: readonly [number, number];
  /** Latitude of the ITCZ per period, degrees. */
  itczDeg: ArrayLike<number>;
  /** Half-width of the rain belt around the ITCZ, degrees (the belt factor is 0.5 at that distance). */
  rainHalfWidthDeg: number;
}

/** The humidity belts of a model result; `rainHalfWidthDeg` is the run's model.rainBeltHalfWidth. */
export function humidityBelts(r: ClimateResult, rainHalfWidthDeg: number): HumidityBelts {
  return { hadleyDeg: r.hadleyDeg, ferrelDeg: r.ferrelDeg, dryBelt: [r.dryBelt[0], r.dryBelt[1]], itczDeg: Array.from(r.itczMonthly), rainHalfWidthDeg };
}

const PLAIN_LAPS = 4;
const BISECTIONS = 30;
const LAP_TOLERANCE = 1e-6;

/**
 * One closed row for air moving in direction `dir` (+1 east, -1 west): `out[i]` is F of cell i. `cap` is c(h)
 * per cell, 0 marking sea. `keepSea` = share of the gap to 1 kept per sea cell, `step` = cell width / landKm,
 * `gain` = upliftKm / cell width.
 * The air's moisture at the start of the row must be the one it ends the lap with. Every cell maps the moisture
 * it receives to the one it passes on without ever reversing an order and without widening a difference (sea:
 * slope keepSea < 1; the cap: slope 0 or 1; rain-out q / (1 + q step / c): slope in (0, 1]), so a lap does the
 * same: a row with sea has exactly one periodic value, a row without sea has 0. Plain laps from 0 rise towards
 * it and never pass it; they suffice on most rows. Where they close in slowly (little sea in the row, or a short
 * row next to a pole) a bisection between the last lap and 1 finds it.
 */
function marchRow(cap: Float32Array, off: number, n: number, dir: 1 | -1, keepSea: number, step: number, gain: number, out: Float32Array): void {
  const first = dir === 1 ? 0 : n - 1;
  /** One lap from moisture `q`: writes `out`, returns the moisture at the end. */
  const lap = (q: number): number => {
    for (let k = 0, i = first; k < n; k++, i += dir) {
      const c = cap[off + i];
      if (c === 0) {
        q = 1 - (1 - q) * keepSea;
        out[i] = q * q;
        continue;
      }
      let forced = 0;
      if (q > c) {
        forced = q - c;
        q = c;
      }
      out[i] = Math.min(1, (q * q) / c + gain * forced); // q times the saturation q / c, plus the forced rain
      q /= 1 + (q * step) / c;
    }
    return q;
  };
  let q = 0;
  let before = Infinity; // the change of the lap before
  for (let k = 0; k < PLAIN_LAPS; k++) {
    const end = lap(q);
    const change = end - q;
    if (change === 0) return; // a row without sea, or the periodic value itself
    // successive changes shrink by the lap's slope: this lap started change / (1 - slope) below the periodic value
    const slope = change / before;
    if (slope < 1 && change / (1 - slope) < LAP_TOLERANCE) return;
    before = change;
    q = end;
  }
  let lo = q;
  let hi = 1;
  for (let k = 0; k < BISECTIONS && hi - lo > LAP_TOLERANCE; k++) {
    const mid = (lo + hi) / 2;
    if (lap(mid) > mid) lo = mid;
    else hi = mid;
  }
  lap((lo + hi) / 2);
}

/**
 * The march F of every cell, 0..1 (defined on sea too: there it is the square of the air's moisture).
 * `radiusKm` is the planet's radius. Throws RangeError on a grid that is not 2:1, an elevation of the wrong
 * length or options that are not positive lengths.
 */
export function moistureMarch(src: MapSource, radiusKm: number, belts: WindBelts, o: MoistureOptions = MOISTURE_DEFAULTS): Float32Array {
  const g = makeGrid(src.width, src.height);
  const { width: W, height: H } = g;
  if (src.elevation.length !== W * H) throw new RangeError(`elevation has ${src.elevation.length} values, the grid ${W * H}`);
  if (!(radiusKm > 0) || !(o.landKm > 0) || !(o.seaKm > 0) || !(o.vapourScaleM > 0) || !(o.upliftKm >= 0) || !(o.beltBlendDeg >= 0) || !(o.mixDeg >= 0)) {
    throw new RangeError('moistureMarch: radius and lengths must be positive');
  }
  const cap = new Float32Array(W * H);
  for (let k = 0; k < cap.length; k++) {
    const h = src.elevation[k] - src.seaLevelM;
    cap[k] = h > 0 ? Math.max(1e-6, Math.exp(-h / o.vapourScaleM)) : 0;
  }
  const swept = new Float32Array(W * H);
  const east = new Float32Array(W);
  const west = new Float32Array(W);
  const dLon = (2 * Math.PI) / W;
  for (let j = 0; j < H; j++) {
    const lat = rowLat(g, j);
    const dx = radiusKm * Math.cos((lat * Math.PI) / 180) * dLon;
    const keepSea = Math.exp(-dx / o.seaKm);
    const step = dx / o.landKm;
    const gain = o.upliftKm / dx;
    const e = easterlyShare(lat, belts, o.beltBlendDeg);
    const off = j * W;
    if (e > 0) marchRow(cap, off, W, -1, keepSea, step, gain, west); // easterly wind: the air moves west
    if (e < 1) marchRow(cap, off, W, 1, keepSea, step, gain, east);
    for (let i = 0; i < W; i++) swept[off + i] = (e > 0 ? e * west[i] : 0) + (e < 1 ? (1 - e) * east[i] : 0);
  }
  return meridionalBoxMean(swept, W, H, o.mixDeg);
}

/** Belt factor of the rain belt at a latitude for an ITCZ at `itczDeg`: 1 at the ITCZ, 0.5 one half-width away. */
export function rainBelt(latDeg: number, itczDeg: number, halfWidthDeg: number): number {
  const x = (latDeg - itczDeg) / halfWidthDeg;
  return Math.exp(-Math.LN2 * x * x);
}

/** Belt factor outside the rain belt: `dryFloor`, rising linearly to 1 across +-`beltBlendDeg` around the dry belt's poleward edge. */
export function extratropicalBelt(latDeg: number, belts: HumidityBelts, o: MoistureOptions = MOISTURE_DEFAULTS): number {
  const x = Math.abs(latDeg) - belts.dryBelt[1];
  const ramp = o.beltBlendDeg > 0 ? Math.min(1, Math.max(0, 0.5 + x / (2 * o.beltBlendDeg))) : x >= 0 ? 1 : 0;
  return o.dryFloor + (1 - o.dryFloor) * ramp;
}

export interface Moisture {
  grid: Grid;
  src: MapSource;
  march: Float32Array;
  periods: number;
  /** Per period and row, [period * H + row]: the path-independent part r rain, and the factor of the march. */
  fixed: Float64Array;
  factor: Float64Array;
  /** The same per row as means over the periods. */
  fixedMean: Float64Array;
  factorMean: Float64Array;
}

/** Joins a march with the humidity belts of one run. Throws RangeError when they do not fit together. */
export function prepareMoisture(src: MapSource, march: Float32Array, belts: HumidityBelts, o: MoistureOptions = MOISTURE_DEFAULTS): Moisture {
  const grid = makeGrid(src.width, src.height);
  const H = grid.height;
  if (src.elevation.length !== grid.width * H || march.length !== grid.width * H) throw new RangeError('moisture: map, march and grid differ in size');
  const periods = belts.itczDeg.length;
  if (periods < 1) throw new RangeError('moisture: no ITCZ latitudes');
  if (!(belts.rainHalfWidthDeg > 0) || !(o.dryFloor >= 0 && o.dryFloor <= 1) || !(o.convergentShare >= 0 && o.convergentShare <= 1)) {
    throw new RangeError('moisture: rain-belt width must be positive, dryFloor and convergentShare 0..1');
  }
  for (let m = 0; m < periods; m++) if (!Number.isFinite(belts.itczDeg[m])) throw new RangeError('moisture: ITCZ latitude is not finite');
  if (!Number.isFinite(belts.dryBelt[1])) throw new RangeError('moisture: dry belt is not finite');
  const fixed = new Float64Array(periods * H);
  const factor = new Float64Array(periods * H);
  const fixedMean = new Float64Array(H);
  const factorMean = new Float64Array(H);
  for (let j = 0; j < H; j++) {
    const lat = rowLat(grid, j);
    const extra = extratropicalBelt(lat, belts, o);
    for (let m = 0; m < periods; m++) {
      const rain = rainBelt(lat, belts.itczDeg[m], belts.rainHalfWidthDeg);
      const fix = o.convergentShare * rain;
      fixed[m * H + j] = fix;
      factor[m * H + j] = Math.max(rain, extra) - fix;
      fixedMean[j] += fix / periods;
      factorMean[j] += (Math.max(rain, extra) - fix) / periods;
    }
  }
  return { grid, src, march, periods, fixed, factor, fixedMean, factorMean };
}

/** Index of one cell: in period `period`, or the mean over the periods when it is undefined. NaN on sea. */
export function moistureIndex(m: Moisture, index: number, period?: number): number {
  if (!(m.src.elevation[index] > m.src.seaLevelM)) return NaN;
  const j = Math.floor(index / m.grid.width);
  if (period === undefined) return m.fixedMean[j] + m.factorMean[j] * m.march[index];
  if (!Number.isInteger(period) || period < 0 || period >= m.periods) throw new RangeError(`period ${period} is not 0..${m.periods - 1}`);
  return m.fixed[period * m.grid.height + j] + m.factor[period * m.grid.height + j] * m.march[index];
}

/** Index of every cell (see moistureIndex): 0..1 on land, NaN on sea. */
export function moistureField(m: Moisture, period?: number, out = new Float32Array(m.march.length)): Float32Array {
  const { width: W, height: H } = m.grid;
  if (period !== undefined && (!Number.isInteger(period) || period < 0 || period >= m.periods)) throw new RangeError(`period ${period} is not 0..${m.periods - 1}`);
  const { elevation, seaLevelM } = m.src;
  for (let j = 0; j < H; j++) {
    const fix = period === undefined ? m.fixedMean[j] : m.fixed[period * H + j];
    const fac = period === undefined ? m.factorMean[j] : m.factor[period * H + j];
    const off = j * W;
    for (let i = 0; i < W; i++) out[off + i] = elevation[off + i] > seaLevelM ? fix + fac * m.march[off + i] : NaN;
  }
  return out;
}

/** Share of sea of a map by area, 0..1. */
export function oceanShare(src: MapSource): number {
  const g = makeGrid(src.width, src.height);
  let sea = 0;
  let all = 0;
  for (let j = 0; j < g.height; j++) {
    const a = rowCellArea(g, j);
    const off = j * g.width;
    let n = 0;
    for (let i = 0; i < g.width; i++) if (!(src.elevation[off + i] > src.seaLevelM)) n++;
    sea += a * n;
    all += a * g.width;
  }
  return sea / all;
}

export const oceanShareOk = (share: number): boolean => share >= MOISTURE_OCEAN_RANGE[0] && share <= MOISTURE_OCEAN_RANGE[1];
