// Calibration targets (M23): what config/calibration-targets.json holds and how one model run is measured
// against it. Used by scripts/calibrate.ts (report and search) and by tests/eichung.test.ts, so the test asserts
// the documented targets and not what the code returns.
// Contract: `evaluate` runs the Earth preset (land table, no map) with the given model parameters and changes
// nothing. A target is met when |model - value| <= tol. The cost of a run is the sum of weight * (miss / tol)^2
// over the targets with a weight; a target with weight 0 is reported only.
// Quantities:
//   { column, stat: annual | coldest | warmest, lat }   a band statistic of the model year, interpolated to `lat`
//                                                       (lat 90 is the northernmost band); months are the
//                                                       model's twelfths of the year (src/model/stats.ts)
//   { column, stat: jan | jul, band: [south, north] }   the calendar month (day windows after the March
//                                                       equinox, as in the station comparison), averaged over
//                                                       the model bands inside `band`, weighted with area and,
//                                                       for the land, coast and inland columns, with the land
//                                                       fraction: the observed value is a mean over land area
//   { column: global, stat: annual }                    the global mean of the columns (sea-level temperatures)
//   { column: global, stat: margin }                    Earth's distance to the snowball threshold in % of
//                                                       sunlight; costs about 15 runs, only with `margin: true`
// All temperatures are at sea level: the model has no heights (the 2D layer subtracts the lapse term later).
import { readFileSync } from 'node:fs';
import { bandTablesOfDays, type BandTables } from '../../src/climate2d';
import type { ClimateResult } from '../../src/model/analysis';
import { interpLat, makeGrid } from '../../src/model/grid';
import { earthMargin } from '../../src/model/margin';
import { earthPreset, type ModelParams } from '../../src/model/params';
import { runFull } from './run';

export type Column = 'zonal' | 'land' | 'sea' | 'coast' | 'inland' | 'global';
export type Stat = 'annual' | 'coldest' | 'warmest' | 'jan' | 'jul' | 'margin';

export interface Quantity {
  column: Column;
  stat: Stat;
  lat?: number;
  band?: [number, number];
}

export interface Target {
  id: string;
  label: string;
  quantity: Quantity;
  value: number;
  tol: number;
  weight: number;
  /** Key into `sources` of the file. */
  source: string;
  note?: string;
  /** A documented miss (CALIBRATION.md): the test expects this target to fail. Kept by `targets:cru -- --write`. */
  expect?: 'missed';
}

export interface TargetFile {
  about: string;
  convention: string;
  sources: Record<string, { citation: string; url?: string; licence?: string; derivedBy?: string }>;
  targets: Target[];
}

export interface TargetRow {
  target: Target;
  /** NaN when the quantity was not computed (margin without `margin: true`). */
  model: number;
  /** (model - value) / tol; met when its magnitude is at most 1. */
  miss: number;
  ok: boolean;
}

export interface Evaluation {
  rows: TargetRow[];
  cost: number;
  /** Weighted targets that are not met. */
  missed: number;
  globalMeanC: number;
  frozen: boolean;
}

export const TARGETS_FILE = 'config/calibration-targets.json';
/** January and July as day windows after the March equinox (the same as scripts/lib/stations.ts). */
const CALENDAR: Record<'jan' | 'jul', readonly [number, number]> = { jan: [287, 317], jul: [103, 133] };
const STATS = { zonal: 'zonal', land: 'land', sea: 'meer', coast: 'kueste', inland: 'binnen' } as const;

export function loadTargets(): TargetFile {
  return JSON.parse(readFileSync(new URL(`../../${TARGETS_FILE}`, import.meta.url), 'utf8')) as TargetFile;
}

/** The model's value of one quantity; `cal` are the January and July tables of the same run. */
export function modelValue(r: ClimateResult, q: Quantity, cal: BandTables): number {
  if (q.column === 'global') {
    if (q.stat !== 'annual') throw new Error(`global ${q.stat} is not a band quantity`);
    return r.globalMeanT;
  }
  if (q.stat === 'jan' || q.stat === 'jul') {
    if (!q.band || q.column === 'zonal') throw new Error(`${q.column} ${q.stat} needs a band and a column of the band tables`);
    const k = q.stat === 'jan' ? 0 : 1;
    const v = cal[q.column];
    let sum = 0;
    let wsum = 0;
    for (let i = 0; i < r.nb; i++) {
      if (r.lat[i] < q.band[0] || r.lat[i] > q.band[1]) continue;
      const w = Math.cos((r.lat[i] * Math.PI) / 180) * (q.column === 'sea' ? 1 - r.fLand[i] : r.fLand[i]);
      sum += w * v[k * r.nb + i];
      wsum += w;
    }
    return sum / wsum;
  }
  if (q.stat === 'margin' || q.lat === undefined) throw new Error(`quantity ${q.column} ${q.stat} needs a latitude`);
  return interpLat(makeGrid(180 / r.nb), r.stats[STATS[q.column]][q.stat], q.lat);
}

/** One Earth run with the model parameters `model`, measured against `targets`. */
export function evaluate(model: ModelParams, targets: Target[], o: { margin?: boolean } = {}): Evaluation {
  const p = earthPreset();
  p.model = { ...model };
  const { r } = runFull(p);
  const cal = bandTablesOfDays(r, [CALENDAR.jan, CALENDAR.jul]);
  let cost = 0;
  let missed = 0;
  const rows = targets.map((target): TargetRow => {
    const isMargin = target.quantity.stat === 'margin';
    const model = isMargin ? (o.margin ? earthMargin(p.model).marginPct : NaN) : modelValue(r, target.quantity, cal);
    const miss = (model - target.value) / target.tol;
    const ok = Number.isNaN(model) || Math.abs(miss) <= 1;
    if (target.weight > 0 && !Number.isNaN(model)) {
      cost += target.weight * miss * miss;
      if (!ok) missed++;
    }
    return { target, model, miss, ok };
  });
  return { rows, cost, missed, globalMeanC: r.globalMeanT, frozen: r.globalMeanT < -10 };
}

/** The report table of one evaluation, one line per target. */
export function evaluationText(e: Evaluation): string {
  const lines = ['target                    value   tol   model   miss/tol  weight  source'];
  for (const { target: t, model, miss, ok } of e.rows) {
    const m = Number.isNaN(model) ? '      -' : model.toFixed(1).padStart(7);
    const d = Number.isNaN(model) ? '      -' : ((miss > 0 ? '+' : '') + miss.toFixed(2)).padStart(7);
    lines.push(`${t.id.padEnd(24)} ${t.value.toFixed(1).padStart(6)} ${t.tol.toFixed(1).padStart(5)} ${m}   ${d} ${ok ? '  ' : ' !'}  ${String(t.weight).padStart(4)}  ${t.source}`);
  }
  lines.push(`cost ${e.cost.toFixed(2)}  missed ${e.missed}  global ${e.globalMeanC.toFixed(2)} C  snowball ${e.frozen ? 'yes' : 'no'}`);
  return lines.join('\n');
}
