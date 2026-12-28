// One full model run for the dev tools (scripts/sim.ts, scripts/lib/golden.ts): the same sequence as the worker
// (src/worker/climate.worker.ts) with the same checkpoints and analysis, plus the ice and snow line definitions.
// Contract: nothing here changes parameters or writes files; the caller owns `p`.
import { readFileSync } from 'node:fs';
import { analyze, type CheckpointConfig, type ClimateResult } from '../../src/model/analysis';
import { earthPreset, type Params } from '../../src/model/params';
import { guestPreset, ringPreset, skyPreset } from '../../src/presets/demo';
import { ClimateSimulation } from '../../src/model/simulation';
import type { SurfaceInput } from '../../src/model/surface';

/** Preset names of the CLI tools. */
export const PRESETS: Record<string, () => Params> = { earth: earthPreset, ring: ringPreset, guest: guestPreset, sky: skyPreset };

/**
 * Full run as in the worker: same checkpoints, same analysis. Throws when the model returns NaN.
 * `ringLight: true` also computes the ring-light table as the worker does (about 0.1 s with a ring); without it
 * `r.ringLight` is null, which is all the printing tools need. `surface`: the land fraction from a map, read when
 * p.planet.landMode is 'map'. `checkpoints`: the set of a world file; without it config/pruefpunkte.json.
 */
export function runFull(
  p: Params,
  o: { ringLight?: boolean; surface?: SurfaceInput; checkpoints?: CheckpointConfig } = {},
): { r: ClimateResult; cfg: CheckpointConfig; ms: number } {
  const t0 = performance.now();
  const cfg = o.checkpoints ?? (JSON.parse(readFileSync(new URL('../../config/pruefpunkte.json', import.meta.url), 'utf8')) as CheckpointConfig);
  const sim = new ClimateSimulation(p, o.surface);
  sim.run();
  const y = sim.year(sim.yearOfPhase(p.guest.cyclePhase));
  // ringLight: null skips the ring-light table; left undefined, analyze() computes it
  const r = analyze(p, sim, y, { checkpoints: cfg, ringLightThresholdLux: 0.05, ...(o.ringLight ? {} : { ringLight: null }) });
  if (!Number.isFinite(r.globalMeanT)) throw new Error('model returned NaN; check the parameters');
  return { r, cfg, ms: performance.now() - t0 };
}

/** Equatorward band edge (|latitude|) per hemisphere where pred(i) holds; null if nowhere. */
export function edgeLat(r: ClimateResult, pred: (i: number) => boolean): { n: number | null; s: number | null } {
  const half = 90 / r.nb;
  let n: number | null = null;
  let s: number | null = null;
  for (let i = 0; i < r.nb; i++) {
    if (!pred(i)) continue;
    const a = Math.abs(r.lat[i]) - half;
    if (r.lat[i] > 0) n = n === null ? a : Math.min(n, a);
    else s = s === null ? a : Math.min(s, a);
  }
  return { n, s };
}

/** Ice line (sea ice > 0.05 m at its annual maximum), snow line (land, coldest month < snowTempC), max ice per band. */
export function lines(r: ClimateResult, p: Params) {
  const nb = r.nb;
  const iceMax = new Float64Array(nb);
  for (let d = 0; d < r.days; d++) for (let i = 0; i < nb; i++) iceMax[i] = Math.max(iceMax[i], r.iceThickness[d * nb + i]);
  return {
    ice: edgeLat(r, (i) => iceMax[i] > 0.05),
    snow: edgeLat(r, (i) => r.stats.land.coldest[i] < p.model.snowTempC),
    iceMax,
  };
}
