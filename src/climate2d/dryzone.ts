// dryzone: the climate zone per cell with steppe and desert, from the thermal zone (downscale.ts) and the annual
// moisture index (moisture.ts). Experimental and diagnostic only (docs/milestones/M18.md).
// Contract: pure; `d` and `m` must be built on the same map. Zone codes: 0 = sea, k >= 1 = MOIST_ZONE_ORDER[k - 1],
// whose first five entries are ZONE_ORDER, so a cell that is not dry keeps its code of zoneField.
// Method: a kalt-kontinental, gemäßigt or tropisch cell is steppe when its annual index is below the limit and
// desert below half of the limit; ice and tundra cells stay. The limit is STEPPE_INDEX from an annual mean of
// DRY_FULL_C upwards and falls linearly to zero at DRY_ZERO_C (the cell's own annual mean, with its height).
// Its form follows Köppen's dryness limit (rain below 20 mm x (T + 7 K) a year is steppe, half of it desert),
// divided by what the index stands for in rain: saturated sea air holds about 7 % more per K, which offsets the
// limit's linear growth above about 5 °C.
// Assumptions (shown in the assumptions view): the level STEPPE_INDEX and the 5 °C; they are round values picked
// with the Earth checks of tests/moisture-earth.test.ts in view, not a fit.
// Not captured: seasons of rain (no savanna, no Mediterranean class: Köppen's limit depends on the season of the
// rain, this one does not), evaporation demand other than through the annual mean, and everything the moisture
// index and the temperature layer do not capture; the temperature layer's errors move the limit below 5 °C only.
import type { Zone } from '../model/analysis';
import { ZONE_ORDER, temperatureField, zoneField, type Downscale } from './downscale';
import type { Moisture } from './moisture';

/** Zone rule: steppe below STEPPE_INDEX, desert below half of it; the limit falls to zero between DRY_FULL_C and DRY_ZERO_C. */
export const STEPPE_INDEX = 0.25;
export const DRY_ZERO_C = -7;
export const DRY_FULL_C = 5;

export type MoistZone = Zone | 'steppe' | 'wueste';
/** Zone codes of climateZoneField: 0 is sea, k >= 1 is MOIST_ZONE_ORDER[k - 1] (the first five are ZONE_ORDER). */
export const MOIST_ZONE_ORDER: readonly MoistZone[] = [...ZONE_ORDER, 'steppe', 'wueste'];

/** The annual index below which a cell with the annual mean `annualC` is steppe; desert is half of it. */
export function steppeLimit(annualC: number): number {
  return STEPPE_INDEX * Math.min(1, Math.max(0, (annualC - DRY_ZERO_C) / (DRY_FULL_C - DRY_ZERO_C)));
}

/**
 * Climate zone of every cell: 0 = sea, k >= 1 = MOIST_ZONE_ORDER[k - 1]. The thermal zone of zoneField, with
 * steppe and desert where the annual index is below the limit (not in the ice and tundra zones). Throws
 * RangeError when `d` and `m` are fields of different maps.
 */
export function climateZoneField(d: Downscale, m: Moisture, out = new Uint8Array(d.w.length)): Uint8Array {
  if (m.march.length !== d.w.length || m.grid.width !== d.grid.width) throw new RangeError('climateZoneField: fields of different maps');
  zoneField(d, out);
  const n = out.length;
  const P = d.tables.periods;
  const annual = new Float32Array(n);
  const buf = new Float32Array(n);
  for (let p = 0; p < P; p++) {
    temperatureField(d, p, buf);
    for (let k = 0; k < n; k++) annual[k] += buf[k] / P;
  }
  const dryFrom = ZONE_ORDER.indexOf('kaltkontinental') + 1;
  const steppe = MOIST_ZONE_ORDER.indexOf('steppe') + 1;
  const desert = MOIST_ZONE_ORDER.indexOf('wueste') + 1;
  const W = d.grid.width;
  for (let k = 0; k < n; k++) {
    if (out[k] < dryFrom) continue;
    const j = Math.floor(k / W);
    const index = m.fixedMean[j] + m.factorMean[j] * m.march[k];
    const limit = steppeLimit(annual[k]);
    if (index < limit / 2) out[k] = desert;
    else if (index < limit) out[k] = steppe;
  }
  return out;
}
