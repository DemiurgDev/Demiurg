// march: the moisture the air still carries when the model's winds bring it to a cell (docs/milestones/M18.md, M26.md).
// Experimental and diagnostic only; moisture.ts turns it into the moisture index.
// Contract: pure. `moistureMarch` needs the map, the planet radius and the belts of one model run; the same input
// always gives the same fields (Float32, row-major like the map, defined for land and sea cells alike).
// Winds (they follow from the run's belts alone, never from the map or from longitude):
//   - Trades blow from the subtropical high (the Hadley edge) to the convergence line, westerlies from the high to
//     the Ferrel edge, polar easterlies from the pole to the Ferrel edge. Per km along the latitude the air also
//     moves `slope` km across it: trades and polar easterlies towards the equator, westerlies towards the pole.
//   - Seasons: the convergence line is the ITCZ of the model's land column. The march is computed for the two
//     periods in which it lies furthest south and furthest north. The Hadley edges shift by its latitude, the
//     Ferrel edges stay (the rotation sets them, not the heat of the land) unless a Hadley edge comes within 10°.
//   - Monsoon: trades that cross the equator on their way to the line turn and blow from the west from there on.
//   - Around the high: the westerlies start with the moisture the trade wind has at the high, in the same column.
//   Neighbouring winds are blended over +-`beltBlendDeg` around each edge and around the line. Westerly and
//   easterly are those of a planet that turns eastward; the model knows no other.
// March (per wind, upwind row by row): air carries moisture q, 1 = saturated air at sea level.
//   - ocean recharge: over sea q relaxes towards 1 with the e-folding length `seaKm`;
//   - uplift: air at height h holds at most c(h) = exp(-h / `vapourScaleM`); what it carries above that falls
//     where the ground rises (forced rain);
//   - lee drying: behind a crest the air keeps only what the crest let through and is unsaturated once it
//     descends (s = q / c(h) < 1), and it gets moisture back only over sea;
//   - rain-out: over land dq/dx = -q s / `landKm` (rain needs water and saturation), integrated exactly
//     across each cell; on flat lowland q = 1 / (1 + x / landKm) after a path of x km.
//   F = min(1, q s + `upliftKm` x forced rain / dx): the cell's rain relative to saturated lowland air, forced
//   rain weighted by `upliftKm` (with 600 km and a 2 km scale height a slope of 1 % in saturated air adds 3).
//   A cell takes its air from the neighbour in the row and from the row before, in proportion to the wind
//   (first-order upwind scheme). A row is a closed circle and starts with the moisture it ends with (solved per
//   row); the first row of a wind has no row before it and is followed along the latitude. The result is averaged
//   over +-`mixDeg` of latitude (box mean).
// Not captured: winds that depend on longitude (the poleward flow on the west side of a high exists only as the
//   start of the westerlies; heat lows, stationary waves, cyclone tracks), winds deflected around mountains
//   instead of over them, sea ice (a frozen sea recharges the air like an open one), lakes, land cover.
import { makeGrid, rowLat } from '../map';
import type { MapSource } from './derive';
import { meridionalBoxMean, type WindBelts } from './fetch';

export interface MoistureOptions {
  /** e-folding length of the recharge over sea, km. */
  seaKm: number;
  /** Length over which saturated lowland air rains out over land, net of what the land evaporates again, km. */
  landKm: number;
  /** Scale height of water vapour, m: air at height h holds exp(-h / it) of what it holds at sea level. */
  vapourScaleM: number;
  /** Weight of forced rain against rain-out, km. */
  upliftKm: number;
  /** Half-width of the transition between two wind belts and at the edge of the dry belt, degrees of latitude. */
  beltBlendDeg: number;
  /** Half-width of the meridional box mean, degrees of latitude. */
  mixDeg: number;
  /** Wind across the latitude per wind along it (0 = purely zonal). */
  slope: number;
  /** Belt factor outside the rain belt, equatorward of the ramp to 1 around the dry belt's poleward edge. */
  dryFloor: number;
  /** Share of the rain-belt rain that does not depend on the path of the air. */
  convergentShare: number;
}

export const MOISTURE_DEFAULTS: Readonly<MoistureOptions> = {
  seaKm: 1000, landKm: 5000, vapourScaleM: 2000, upliftKm: 600, beltBlendDeg: 5, mixDeg: 3, slope: 0.5, dryFloor: 0.3, convergentShare: 0.5,
};

/** What the winds need from a model run. */
export interface MarchBelts extends WindBelts {
  /** Latitude of the land column's ITCZ (the reach of the monsoon) per period, degrees. */
  landItczDeg: ArrayLike<number>;
}

/** The march in the two extreme seasons: [0] land ITCZ furthest south, [1] furthest north. */
export interface March {
  itczDeg: [number, number];
  /** F of every cell, 0..1 (on sea: the square of the air's moisture). */
  f: [Float32Array, Float32Array];
  /** F times the saturation of the trade-wind air in it, 0..1: high where the trade wind arrives from the sea. */
  trade: [Float32Array, Float32Array];
}

const PLAIN_LAPS = 4;
const BISECTIONS = 30;
const LAP_TOLERANCE = 1e-6;

/**
 * One closed row for air moving in direction `dir` (+1 east, -1 west): `q[i]` is the moisture leaving cell i,
 * `out[i]` its F. `cap` is c(h) per cell, 0 marking sea. The air entering a cell is `share` parts of what left the
 * same column of the row before (`up`, upwind along the meridian) and 1 - `share` parts of what left the
 * neighbour in the row. `keepSea` = share of the gap to 1 kept per sea cell, `step` = path per cell / landKm,
 * `gain` = upliftKm / path per cell.
 * The air's moisture at the start of the row must be the one it ends the lap with. Every cell maps the moisture
 * it receives to the one it passes on without ever reversing an order and without widening a difference (sea:
 * slope keepSea < 1; the cap: slope 0 or 1; rain-out q / (1 + q step / c): slope in (0, 1]; the mix with `up`:
 * slope 1 - share), so a lap does the same: the row has exactly one periodic value (a row without sea and
 * without `up` has 0). Plain laps from 0 rise towards it and never pass it; they suffice on most rows. Where
 * they close in slowly (little sea in the row, or a short row next to a pole) a bisection between the last lap
 * and 1 finds it.
 */
function marchRow(cap: Float32Array, off: number, n: number, dir: 1 | -1, share: number, up: Float32Array, keepSea: number, step: number, gain: number, q: Float32Array, out: Float32Array): void {
  const first = dir === 1 ? 0 : n - 1;
  /** One lap from moisture `x`: writes `q` and `out`, returns the moisture at the end. */
  const lap = (x: number): number => {
    for (let k = 0, i = first; k < n; k++, i += dir) {
      x += share * (up[i] - x);
      const c = cap[off + i];
      if (c === 0) {
        x = 1 - (1 - x) * keepSea;
        out[i] = x * x;
      } else {
        let forced = 0;
        if (x > c) {
          forced = x - c;
          x = c;
        }
        out[i] = Math.min(1, (x * x) / c + gain * forced); // x times the saturation x / c, plus the forced rain
        x /= 1 + (x * step) / c;
      }
      q[i] = x;
    }
    return x;
  };
  let x = 0;
  let before = Infinity; // the change of the lap before
  for (let k = 0; k < PLAIN_LAPS; k++) {
    const end = lap(x);
    const change = end - x;
    if (change === 0) return; // a row without sea, or the periodic value itself
    // successive changes shrink by the lap's slope: this lap started change / (1 - slope) below the periodic value
    const slope = change / before;
    if (slope < 1 && change / (1 - slope) < LAP_TOLERANCE) return;
    before = change;
    x = end;
  }
  let lo = x;
  let hi = 1;
  for (let k = 0; k < BISECTIONS && hi - lo > LAP_TOLERANCE; k++) {
    const mid = (lo + hi) / 2;
    if (lap(mid) > mid) lo = mid;
    else hi = mid;
  }
  lap((lo + hi) / 2);
}

/** The weight of the belt beyond an edge, `x` degrees past it: 0 to 1 across +-`blendDeg`. */
export function beltRamp(x: number, blendDeg: number): number {
  return blendDeg > 0 ? Math.min(1, Math.max(0, 0.5 + x / (2 * blendDeg))) : x >= 0 ? 1 : 0;
}

/**
 * The march of both seasons. `radiusKm` is the planet's radius. Throws RangeError on a grid that is not 2:1, an
 * elevation of the wrong length, options that are not positive lengths or belts without a finite land ITCZ.
 */
export function moistureMarch(src: MapSource, radiusKm: number, belts: MarchBelts, o: MoistureOptions = MOISTURE_DEFAULTS): March {
  const { width: W, height: H } = makeGrid(src.width, src.height);
  if (src.elevation.length !== W * H) throw new RangeError(`elevation has ${src.elevation.length} values, the grid ${W * H}`);
  if (!(radiusKm > 0) || !(o.landKm > 0) || !(o.seaKm > 0) || !(o.vapourScaleM > 0) || !(o.upliftKm >= 0) || !(o.beltBlendDeg >= 0) || !(o.mixDeg >= 0) || !(o.slope >= 0)) {
    throw new RangeError('moistureMarch: radius and lengths must be positive');
  }
  const line = Array.from(belts.landItczDeg);
  if (line.length < 1 || !line.every(Number.isFinite)) throw new RangeError('moistureMarch: no finite land ITCZ');
  const cap = new Float32Array(W * H);
  for (let k = 0; k < cap.length; k++) {
    const h = src.elevation[k] - src.seaLevelM;
    cap[k] = h > 0 ? Math.max(1e-6, Math.exp(-h / o.vapourScaleM)) : 0;
  }
  const south = Math.min(...line);
  const north = Math.max(...line);
  const a = seasonMarch(cap, W, H, radiusKm, belts, south, o);
  const b = north > south ? seasonMarch(cap, W, H, radiusKm, belts, north, o) : a;
  return { itczDeg: [south, north], f: [a.f, b.f], trade: [a.trade, b.trade] };
}

/** The winds of one season, with the convergence line at `itczDeg`. */
function seasonMarch(cap: Float32Array, W: number, H: number, radiusKm: number, belts: WindBelts, itczDeg: number, o: MoistureOptions): { f: Float32Array; trade: Float32Array } {
  const g = { width: W, height: H };
  const f = new Float32Array(W * H);
  const trade = new Float32Array(W * H); // first the weighted saturation of the trade-wind air
  const out = new Float32Array(W);
  const dLon = (2 * Math.PI) / W;
  const dy = (radiusKm * Math.PI) / H;
  let up: Float32Array = new Float32Array(W); // moisture that left the row before
  let q: Float32Array = new Float32Array(W);
  /** Follows a wind through row j and adds its F with the weight `w`. */
  const row = (j: number, dir: 1 | -1, slope: number, w: number): void => {
    const dx = radiusKm * Math.cos((rowLat(g, j) * Math.PI) / 180) * dLon;
    const zonal = 1 / (1 / dx + slope / dy); // way along the latitude before the air leaves the cell
    const path = zonal * Math.hypot(1, slope);
    marchRow(cap, j * W, W, dir, 1 - zonal / dx, up, Math.exp(-path / o.seaKm), path / o.landKm, o.upliftKm / path, q, out);
    for (let i = 0; i < W; i++) f[j * W + i] += w * out[i];
    [up, q] = [q, up];
  };
  const ramp = (x: number): number => beltRamp(x, o.beltBlendDeg);
  for (const sign of [1, -1]) {
    // latitudes counted towards this hemisphere's pole; its high shifts with the line
    const phi = (j: number): number => sign * rowLat(g, j);
    const line = sign * itczDeg;
    const hadley = Math.max(o.beltBlendDeg, belts.hadleyDeg + line); // beyond 90°: no westerlies on this side
    const ferrel = Math.max(hadley + 10, belts.ferrelDeg);
    // differences of ramps: the shares of all winds add up to 1 on every row, however narrow the belts are
    const tradeShare = (j: number): number => ramp(phi(j) - line) - ramp(phi(j) - hadley);
    const westShare = (j: number): number => ramp(phi(j) - hadley) - ramp(phi(j) - ferrel);
    const polarShare = (j: number): number => ramp(phi(j) - ferrel);
    const rows = Array.from({ length: H }, (_, n) => (sign > 0 ? n : H - 1 - n)); // from this pole to the other
    const west = rows.filter((j) => westShare(j) > 0).reverse();
    const atHigh = new Float32Array(W);

    up.fill(0);
    rows.filter((j) => tradeShare(j) > 0).forEach((j, n) => {
      const w = tradeShare(j);
      row(j, phi(j) < 0 ? 1 : -1, n === 0 ? 0 : o.slope, w);
      for (let i = 0, k = j * W; i < W; i++, k++) trade[k] += w * (cap[k] > 0 ? Math.min(1, up[i] / cap[k]) : up[i]);
      if (n === 0 || j === west[0]) atHigh.set(up);
    });
    up.set(atHigh);
    west.forEach((j) => row(j, 1, o.slope, westShare(j)));
    up.fill(0);
    rows.filter((j) => polarShare(j) > 0).forEach((j, n) => row(j, -1, n === 0 ? 0 : o.slope, polarShare(j)));
  }
  for (let k = 0; k < trade.length; k++) trade[k] *= f[k];
  return { f: meridionalBoxMean(f, W, H, o.mixDeg), trade: meridionalBoxMean(trade, W, H, o.mixDeg) };
}
