// moisture: a moisture index per land cell from the humidity belts of a model run and the march of the air
// (march.ts) (docs/milestones/M18.md, M26.md). Experimental and diagnostic only: nothing here feeds back into the
// energy balance.
// Contract: pure. `prepareMoisture` joins a march with the humidity belts of the same run; the field functions
// then cost one pass over the cells. The index is 0..1 on land (0 = no rain to expect, 1 = saturated sea air that
// is being lifted) and NaN on sea. It is a relative supply of rain, not millimetres, and it knows no temperature.
// Method, per row and period: index = r sea + (belt - r sea) F + (1 - belt) F T.
//   sea = rain belt around the ITCZ of the model's sea column, exp(-ln 2 ((lat - ITCZ) / halfWidth)^2);
//     r = `convergentShare`: the share of its rain that does not depend on the path of the air (air converges from
//     both sides; wet land recycles).
//   belt = the largest of sea, the same rain belt around the ITCZ of the land column (monsoon) and extra; extra =
//     `dryFloor` equatorward of the poleward edge of the model's dry belt, rising to 1 across +-`beltBlendDeg`
//     around that edge (the storm track; it stays 1 up to the pole).
//   F = march; T = saturation of the trade-wind air in it. The last term lifts the dry belt's factor where the
//     trade wind arrives moist from the sea: the west side of a subtropical high, where air flows poleward and
//     rises, while it sinks over the east side (cf. Rodwell and Hoskins 2001). A map has no highs, so the moisture
//     of the trade wind stands for the side; zero for air that has crossed a continent.
//   F and T of a period lie between the two seasons of the march in proportion to its land ITCZ.
//   Zone: dryzone.ts turns the annual index into steppe and desert.
// Assumptions (shown in the assumptions view): the nine numbers of MOISTURE_DEFAULTS and the form of the last
// term. They are round values, not a fit. `dryFloor` is the ratio of the zonal-mean rain of Earth's subtropics to
// that of its ITCZ (about 2 against 6 mm a day). `seaKm` is that of fetch.ts; `landKm` is the 3000 km of fetch.ts
// divided by 1 - 0.4, because 40 % of the rain over land stems from evaporation on land (van der Ent et al. 2010,
// https://doi.org/10.1029/2010WR009127). `slope` is an assumption for surface trades. The rest was picked, and the
// form of the method chosen, with the Earth checks of tests/moisture-earth.test.ts in view. The scale height is
// not scaled with gravity or temperature. Outside MOISTURE_OCEAN_RANGE (share of sea of the map) the march has no
// Earth-like case behind it: `oceanShare` and `oceanShareOk` let callers warn.
// Not captured: what march.ts does not capture; that the dry belt's edge moves with the seasons (only the winds
// and the rain belts do), ocean currents (no dry coast beside a cold current, no extra rain beside a warm one),
// evaporation demand (the index is the same in heat and cold), rivers, groundwater and soil, snow.
import { makeGrid, rowCellArea, rowLat, type Grid } from '../map';
import type { ClimateResult } from '../model/analysis';
import type { MapSource } from './derive';
import { MOISTURE_DEFAULTS, beltRamp, type March, type MarchBelts, type MoistureOptions } from './march';

/** Share of sea of a map (by area) inside which the march has an Earth-like case behind it. */
export const MOISTURE_OCEAN_RANGE: readonly [number, number] = [0.3, 0.95];

/** The humidity belts of one model run (ClimateResult: hadleyDeg, ferrelDeg, dryBelt, itczMonthly, monsoonMonthly; model.rainBeltHalfWidth). */
export interface HumidityBelts extends MarchBelts {
  /** The dry belt in degrees of |latitude|, [from, to]. */
  dryBelt: readonly [number, number];
  /** Latitude of the sea column's ITCZ per period, degrees; as many periods as `landItczDeg`. */
  itczDeg: ArrayLike<number>;
  /** Half-width of the rain belt around the ITCZ, degrees (the belt factor is 0.5 at that distance). */
  rainHalfWidthDeg: number;
}

/** The humidity belts of a model result; `rainHalfWidthDeg` is the run's model.rainBeltHalfWidth. */
export function humidityBelts(r: ClimateResult, rainHalfWidthDeg: number): HumidityBelts {
  return {
    hadleyDeg: r.hadleyDeg, ferrelDeg: r.ferrelDeg, dryBelt: [r.dryBelt[0], r.dryBelt[1]],
    itczDeg: Array.from(r.itczMonthly), landItczDeg: Array.from(r.monsoonMonthly), rainHalfWidthDeg,
  };
}

/** Belt factor of the rain belt at a latitude for an ITCZ at `itczDeg`: 1 at the ITCZ, 0.5 one half-width away. */
export function rainBelt(latDeg: number, itczDeg: number, halfWidthDeg: number): number {
  const x = (latDeg - itczDeg) / halfWidthDeg;
  return Math.exp(-Math.LN2 * x * x);
}

/** Belt factor outside the rain belt: `dryFloor`, rising linearly to 1 across +-`beltBlendDeg` around the dry belt's poleward edge. */
export function extratropicalBelt(latDeg: number, belts: HumidityBelts, o: MoistureOptions = MOISTURE_DEFAULTS): number {
  const x = Math.abs(latDeg) - belts.dryBelt[1];
  return o.dryFloor + (1 - o.dryFloor) * beltRamp(x, o.beltBlendDeg);
}

export interface Moisture {
  grid: Grid;
  src: MapSource;
  march: March;
  periods: number;
  /**
   * Per period and row, [period * H + row], and in the last H entries the means over the periods:
   * index = fixed + sum over the two seasons s of byF[s] march.f[s] + byTrade[s] march.trade[s].
   */
  fixed: Float64Array;
  byF: [Float64Array, Float64Array];
  byTrade: [Float64Array, Float64Array];
}

/** Joins a march with the humidity belts of one run. Throws RangeError when they do not fit together. */
export function prepareMoisture(src: MapSource, march: March, belts: HumidityBelts, o: MoistureOptions = MOISTURE_DEFAULTS): Moisture {
  const grid = makeGrid(src.width, src.height);
  const H = grid.height;
  if (src.elevation.length !== grid.width * H || march.f[0].length !== grid.width * H) throw new RangeError('moisture: map, march and grid differ in size');
  const P = belts.itczDeg.length;
  if (P < 1 || belts.landItczDeg.length !== P) throw new RangeError('moisture: no ITCZ latitudes, or not the same number for sea and land');
  if (!(belts.rainHalfWidthDeg > 0) || !(o.dryFloor >= 0 && o.dryFloor <= 1) || !(o.convergentShare >= 0 && o.convergentShare <= 1)) {
    throw new RangeError('moisture: rain-belt width must be positive, dryFloor and convergentShare 0..1');
  }
  for (let p = 0; p < P; p++) if (!Number.isFinite(belts.itczDeg[p]) || !Number.isFinite(belts.landItczDeg[p])) throw new RangeError('moisture: ITCZ latitude is not finite');
  if (!Number.isFinite(belts.dryBelt[1])) throw new RangeError('moisture: dry belt is not finite');
  const table = (): Float64Array => new Float64Array((P + 1) * H);
  const m: Moisture = { grid, src, march, periods: P, fixed: table(), byF: [table(), table()], byTrade: [table(), table()] };
  const [south, north] = march.itczDeg;
  for (let j = 0; j < H; j++) {
    const lat = rowLat(grid, j);
    const extra = extratropicalBelt(lat, belts, o);
    for (let p = 0; p < P; p++) {
      const land = belts.landItczDeg[p];
      const n = north > south ? Math.min(1, Math.max(0, (land - south) / (north - south))) : 0; // weight of the northern season
      const sea = rainBelt(lat, belts.itczDeg[p], belts.rainHalfWidthDeg);
      const belt = Math.max(sea, rainBelt(lat, land, belts.rainHalfWidthDeg), extra);
      const put = (v: Float64Array, x: number): void => {
        v[p * H + j] = x;
        v[P * H + j] += x / P;
      };
      put(m.fixed, o.convergentShare * sea);
      put(m.byF[0], (1 - n) * (belt - o.convergentShare * sea));
      put(m.byF[1], n * (belt - o.convergentShare * sea));
      put(m.byTrade[0], (1 - n) * (1 - belt));
      put(m.byTrade[1], n * (1 - belt));
    }
  }
  return m;
}

/** Index of one cell: in period `period`, or the mean over the periods when it is undefined. NaN on sea. */
export function moistureIndex(m: Moisture, index: number, period?: number): number {
  if (period !== undefined && (!Number.isInteger(period) || period < 0 || period >= m.periods)) throw new RangeError(`period ${period} is not 0..${m.periods - 1}`);
  if (!(m.src.elevation[index] > m.src.seaLevelM)) return NaN;
  const r = (period ?? m.periods) * m.grid.height + Math.floor(index / m.grid.width);
  const { f, trade } = m.march;
  return m.fixed[r] + m.byF[0][r] * f[0][index] + m.byF[1][r] * f[1][index] + m.byTrade[0][r] * trade[0][index] + m.byTrade[1][r] * trade[1][index];
}

/** The march F of one cell as the mean of the two seasons, 0..1. */
export const meanMarch = (m: Moisture, index: number): number => (m.march.f[0][index] + m.march.f[1][index]) / 2;

/** Index of every cell (see moistureIndex): 0..1 on land, NaN on sea. */
export function moistureField(m: Moisture, period?: number, out = new Float32Array(m.src.elevation.length)): Float32Array {
  for (let k = 0; k < out.length; k++) out[k] = moistureIndex(m, k, period);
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
