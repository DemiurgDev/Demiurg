// downscale: the model's band columns -> temperature, thermal zone and sea ice per map cell (coupling stage B,
// docs/ARCHITECTURE.md). Diagnostic only: nothing here feeds back into the energy balance.
// Contract: pure. `bandTables` reads one model result; `prepareDownscale` joins it with a map and its
// continentality weight w (fetch.ts); the field functions then cost one pass over the cells.
// Method, per period (a model month by default: a twelfth of the year counted from the northern spring equinox,
// which is day 0 of the model year; `bandTablesOfDays` takes other day windows, e.g. a calendar month):
//   land cell  T = L(row) + (w - wMean(row)) * (I(row) - C(row)) + r[band] - LAPSE * height above sea level
//   sea cell   T = O(row);  sea ice thickness = ice(row)
// L, I, C, O are the model's land, inland, coast and sea columns (monthly means), interpolated linearly in
// latitude between band centres (rows poleward of the last centre take that band). wMean is the area-weighted
// mean of w over a band's land cells, interpolated between band centres in the same way (a band without land
// takes the value of the nearest band that has some), so that the field has no step of (difference of wMean) x
// (I - C) at every band edge. r is one constant per band and month that makes the blend mean-preserving; it
// is what is left of the steps (on Earth under 0.5 K in 97 % of the band-months, up to 3 K where the model's
// land column itself jumps between neighbouring bands, at ice and snow lines; the step between two rows across
// such a band edge reaches 7.3 K (54° S, a few cells; 4.6 K where a row pair has 100 land cells or more),
// against under 2 K inside a band): the area-weighted mean of the sea-level-reduced land cells of a band equals the model's
// land column of that band (to rounding). It is needed because the interpolation alone would not keep the
// mean, and the mean must hold because the model's coast and inland columns are diagnostic and ignore the land
// fraction: only the land column is prognostic.
// A row belongs to the band that contains its centre latitude. The thermal zone of a land cell uses the model's
// rule (zoneOf) on the cell's coldest and warmest month.
// Assumptions (shown in the assumptions view): the lapse rate is a fixed 6.5 K/km (set by moist processes, not
// scaled with gravity); height counts from the sea level; a month is a twelfth of the year (src/model/stats.ts),
// so month 1 starts at the spring equinox, not on 1 January.
// Not captured: everything the zonal model lacks (ocean currents, stationary waves, monsoons), cold-air pooling
// and inversions (a basin is as warm as its height says), aspect and slope, the albedo of high ground and ice
// sheets (elevation does not feed back), sea ice by longitude (a band freezes as a whole), coastal sea
// temperatures (a sea cell next to a cold continent is as warm as the open ocean of its latitude).
import { makeGrid, rowCellArea, rowLat, type Grid } from '../map';
import { zoneOf, type ClimateResult, type Zone } from '../model/analysis';
import { MONTHS, monthlyMeans } from '../model/stats';
import type { MapSource } from './derive';

/** Fixed lapse rate, K per km of height above sea level (assumption). */
export const LAPSE_K_PER_KM = 6.5;
/** Sea ice thinner than this (monthly mean, metres) counts as open water; the CLI's ice line uses the same value. */
export const SEA_ICE_MIN_M = 0.05;
/** Zone codes of zoneField: 0 is sea, k >= 1 is ZONE_ORDER[k - 1]. */
export const ZONE_ORDER: readonly Zone[] = ['eis', 'tundra', 'kaltkontinental', 'gemaessigt', 'tropisch'];

/** Means of the model's columns per band over each period, [period * nb + band], bands south to north. */
export interface BandTables {
  nb: number;
  /** Number of periods: 12 model months (bandTables), or the day windows given to bandTablesOfDays. */
  periods: number;
  /** Band centre latitudes, degrees, south to north, equally spaced. */
  latDeg: number[];
  land: Float64Array;
  sea: Float64Array;
  coast: Float64Array;
  inland: Float64Array;
  /** Sea ice thickness, metres. */
  ice: Float64Array;
}

/** The 12 model months: month m is days [m, m + 1) * days / 12 after the northern spring equinox. */
export function bandTables(r: ClimateResult): BandTables {
  return {
    nb: r.nb,
    periods: MONTHS,
    latDeg: Array.from(r.lat),
    land: r.stats.land.monthly.slice(),
    sea: r.stats.meer.monthly.slice(),
    coast: r.stats.kueste.monthly.slice(),
    inland: r.stats.binnen.monthly.slice(),
    ice: monthlyMeans(r.iceThickness, r.days, r.nb),
  };
}

/**
 * Tables over day windows [first, last] (inclusive, days of the model year: day 0 is the northern spring
 * equinox; a window may wrap past the year's end). Throws RangeError on an empty or out-of-range window.
 */
export function bandTablesOfDays(r: ClimateResult, windows: readonly (readonly [number, number])[]): BandTables {
  const nb = r.nb;
  const mean = (daily: ArrayLike<number>): Float64Array => {
    const out = new Float64Array(windows.length * nb);
    windows.forEach(([a, b], k) => {
      if (!Number.isInteger(a) || !Number.isInteger(b) || a < 0 || b < 0 || a >= r.days || b >= r.days) throw new RangeError(`day window ${a}..${b} is outside 0..${r.days - 1}`);
      const n = ((b - a + r.days) % r.days) + 1;
      for (let q = 0; q < n; q++) {
        const off = ((a + q) % r.days) * nb;
        for (let i = 0; i < nb; i++) out[k * nb + i] += daily[off + i] / n;
      }
    });
    return out;
  };
  return {
    nb, periods: windows.length, latDeg: Array.from(r.lat),
    land: mean(r.daily.land), sea: mean(r.daily.meer), coast: mean(r.daily.kueste), inland: mean(r.daily.binnen), ice: mean(r.iceThickness),
  };
}

/** Why `t` is not a usable set of band tables, or null. */
export function bandTablesProblem(t: BandTables): string | null {
  const n = t.nb;
  if (!Number.isInteger(n) || n < 2 || t.latDeg.length !== n) return 'band count and latitudes do not match';
  if (!Number.isInteger(t.periods) || t.periods < 1) return 'no periods';
  for (const k of ['land', 'sea', 'coast', 'inland', 'ice'] as const) {
    if (t[k].length !== t.periods * n) return `${k} has ${t[k].length} values, expected ${t.periods * n}`;
    for (let i = 0; i < t[k].length; i++) if (!Number.isFinite(t[k][i])) return `${k} holds a non-finite value`;
  }
  if (!(t.latDeg[1] > t.latDeg[0])) return 'band latitudes must run south to north';
  return null;
}

export interface Downscale {
  grid: Grid;
  src: MapSource;
  w: Float32Array;
  tables: BandTables;
  /** Per row: lower band of the interpolation, weight of the band above it, and the band the row belongs to. */
  rowLo: Int32Array;
  rowF: Float64Array;
  rowBand: Int32Array;
  /** Area-weighted mean of w over the land cells of each band (0 for a band without land). */
  wMean: Float64Array;
  /** wMean interpolated to each row (bands without land filled from the nearest band with land). */
  rowWMean: Float64Array;
  /** Land cells per band. */
  landCells: Float64Array;
  /** The mean-preserving constant r, [period * nb + band], K. */
  offset: Float64Array;
}

const lerp = (v: Float64Array, off: number, lo: number, f: number): number => v[off + lo] + f * (v[off + lo + 1] - v[off + lo]);

/** Joins band tables, a map and its continentality weight. Throws RangeError when they do not fit together. */
export function prepareDownscale(src: MapSource, w: Float32Array, tables: BandTables): Downscale {
  const grid = makeGrid(src.width, src.height);
  const { width: W, height: H } = grid;
  if (src.elevation.length !== W * H || w.length !== W * H) throw new RangeError('downscale: map, w and grid differ in size');
  const problem = bandTablesProblem(tables);
  if (problem) throw new RangeError(`downscale: ${problem}`);
  const nb = tables.nb;
  const step = tables.latDeg[1] - tables.latDeg[0];
  const south = tables.latDeg[0] - step / 2;

  const rowLo = new Int32Array(H);
  const rowF = new Float64Array(H);
  const rowBand = new Int32Array(H);
  const area = new Float64Array(H);
  const n = new Float64Array(H); // land cells of the row
  const s = new Float64Array(H); // sum of w over them
  for (let j = 0; j < H; j++) {
    const lat = rowLat(grid, j);
    const x = Math.min(nb - 1, Math.max(0, (lat - south) / step - 0.5));
    const lo = Math.min(nb - 2, Math.floor(x));
    rowLo[j] = lo;
    rowF[j] = x - lo;
    rowBand[j] = Math.min(nb - 1, Math.max(0, Math.floor((lat - south) / step)));
    area[j] = rowCellArea(grid, j);
    const off = j * W;
    for (let i = 0; i < W; i++) {
      if (src.elevation[off + i] > src.seaLevelM) {
        n[j]++;
        s[j] += w[off + i];
      }
    }
  }

  const wMean = new Float64Array(nb);
  const landCells = new Float64Array(nb);
  const wArea = new Float64Array(nb);
  for (let j = 0; j < H; j++) {
    const b = rowBand[j];
    landCells[b] += n[j];
    wArea[b] += area[j] * n[j];
    wMean[b] += area[j] * s[j];
  }
  for (let b = 0; b < nb; b++) wMean[b] = wArea[b] > 0 ? wMean[b] / wArea[b] : 0;
  // bands without land take the nearest band's mean, so that the interpolation does not pull towards 0 there
  const filled = wMean.slice();
  for (let b = 0; b < nb; b++) {
    if (wArea[b] > 0) continue;
    for (let k = 1; k < nb; k++) {
      const lo = b - k, hi = b + k;
      if (lo >= 0 && wArea[lo] > 0) { filled[b] = wMean[lo]; break; }
      if (hi < nb && wArea[hi] > 0) { filled[b] = wMean[hi]; break; }
    }
  }
  const rowWMean = new Float64Array(H);
  for (let j = 0; j < H; j++) rowWMean[j] = lerp(filled, 0, rowLo[j], rowF[j]);

  const offset = new Float64Array(tables.periods * nb);
  const sum = new Float64Array(nb);
  for (let m = 0; m < tables.periods; m++) {
    const mo = m * nb;
    sum.fill(0);
    for (let j = 0; j < H; j++) {
      if (!n[j]) continue;
      const b = rowBand[j];
      const L = lerp(tables.land, mo, rowLo[j], rowF[j]);
      const D = lerp(tables.inland, mo, rowLo[j], rowF[j]) - lerp(tables.coast, mo, rowLo[j], rowF[j]);
      sum[b] += area[j] * (n[j] * L + D * (s[j] - n[j] * rowWMean[j]));
    }
    for (let b = 0; b < nb; b++) offset[mo + b] = wArea[b] > 0 ? tables.land[mo + b] - sum[b] / wArea[b] : 0;
  }
  return { grid, src, w, tables, rowLo, rowF, rowBand, wMean, rowWMean, landCells, offset };
}

/** Columns of one row and month, ready for its cells. */
function rowTerms(d: Downscale, month: number, j: number): { base: number; slope: number; sea: number; ice: number } {
  const t = d.tables;
  const mo = month * t.nb;
  const lo = d.rowLo[j];
  const f = d.rowF[j];
  const b = d.rowBand[j];
  const slope = lerp(t.inland, mo, lo, f) - lerp(t.coast, mo, lo, f);
  return { base: lerp(t.land, mo, lo, f) + d.offset[mo + b] - d.rowWMean[j] * slope, slope, sea: lerp(t.sea, mo, lo, f), ice: lerp(t.ice, mo, lo, f) };
}

function checkMonth(d: Downscale, month: number): void {
  const n = d.tables.periods;
  if (!Number.isInteger(month) || month < 0 || month >= n) throw new RangeError(`period ${month} is not 0..${n - 1}`);
}

/**
 * Temperature of one cell in one period (a model month 0..11 with the default tables), °C, in double precision. `seaLevel: true` leaves the lapse-rate
 * term out (the sea-level-reduced value whose band mean equals the model's land column).
 */
export function cellTemperature(d: Downscale, month: number, index: number, seaLevel = false): number {
  checkMonth(d, month);
  const r = rowTerms(d, month, Math.floor(index / d.grid.width));
  const h = d.src.elevation[index] - d.src.seaLevelM;
  if (!(h > 0)) return r.sea;
  return r.base + d.w[index] * r.slope - (seaLevel ? 0 : (LAPSE_K_PER_KM / 1000) * h);
}

/** Temperature of every cell in one period, °C. */
export function temperatureField(d: Downscale, month: number, out = new Float32Array(d.w.length)): Float32Array {
  checkMonth(d, month);
  const { width: W, height: H } = d.grid;
  const { elevation, seaLevelM } = d.src;
  const k = LAPSE_K_PER_KM / 1000;
  for (let j = 0; j < H; j++) {
    const r = rowTerms(d, month, j);
    const off = j * W;
    for (let i = 0; i < W; i++) {
      const h = elevation[off + i] - seaLevelM;
      out[off + i] = h > 0 ? r.base + d.w[off + i] * r.slope - k * h : r.sea;
    }
  }
  return out;
}

/** Sea ice thickness of every cell in one period, metres: 0 on open water (below SEA_ICE_MIN_M), NaN on land. */
export function seaIceField(d: Downscale, month: number, out = new Float32Array(d.w.length)): Float32Array {
  checkMonth(d, month);
  const { width: W, height: H } = d.grid;
  const { elevation, seaLevelM } = d.src;
  for (let j = 0; j < H; j++) {
    const ice = rowTerms(d, month, j).ice;
    const v = ice >= SEA_ICE_MIN_M ? ice : 0;
    const off = j * W;
    for (let i = 0; i < W; i++) out[off + i] = elevation[off + i] > seaLevelM ? NaN : v;
  }
  return out;
}

/** Thermal zone of every cell: 0 = sea, k >= 1 = ZONE_ORDER[k - 1], from the cell's coldest and warmest period (month). */
export function zoneField(d: Downscale, out = new Uint8Array(d.w.length)): Uint8Array {
  const { width: W, height: H } = d.grid;
  const { elevation, seaLevelM } = d.src;
  const k = LAPSE_K_PER_KM / 1000;
  const P = d.tables.periods;
  const base = new Float64Array(P);
  const slope = new Float64Array(P);
  const code = new Map<Zone, number>(ZONE_ORDER.map((z, i) => [z, i + 1]));
  for (let j = 0; j < H; j++) {
    for (let m = 0; m < P; m++) {
      const r = rowTerms(d, m, j);
      base[m] = r.base;
      slope[m] = r.slope;
    }
    const off = j * W;
    for (let i = 0; i < W; i++) {
      const h = elevation[off + i] - seaLevelM;
      if (!(h > 0)) {
        out[off + i] = 0;
        continue;
      }
      const w = d.w[off + i];
      let cold = Infinity;
      let warm = -Infinity;
      for (let m = 0; m < P; m++) {
        const t = base[m] + w * slope[m] - k * h;
        if (t < cold) cold = t;
        if (t > warm) warm = t;
      }
      out[off + i] = code.get(zoneOf(cold, warm)) ?? 0;
    }
  }
  return out;
}
