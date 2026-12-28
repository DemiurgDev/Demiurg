// Web Worker: rechnet das Klimamodell, damit die Oberfläche beim Neurechnen nicht hängt.
import { analyze, computeRingLight, type AnalyzeOptions, type ClimateResult, type RingLightTable } from '../model/analysis';
import type { Params } from '../model/params';
import { ClimateSimulation } from '../model/simulation';
import { ringScan } from '../model/ringscan';
import { earthMargin, snowballMargin } from '../model/margin';
import { stabilityMap } from '../model/stability';
import type { WorkerRequest, WorkerResponse } from './protocol';

let sim: ClimateSimulation | null = null;
let simParams: Params | null = null;
let ringCache: { key: string; table: RingLightTable | null } | null = null;

function ringKey(p: Params, thr: number): string {
  return JSON.stringify([p.ring, p.planet.obliquityDeg, p.planet.eccentricity, p.planet.perihelionDeg, p.sun, p.planet.semiMajorAU, p.model.stepsPerYear, thr]);
}

function transferables(r: ClimateResult): Transferable[] {
  const out: Transferable[] = [];
  const add = (a: ArrayBufferView | null | undefined) => {
    if (a && a.buffer instanceof ArrayBuffer && !out.includes(a.buffer)) out.push(a.buffer);
  };
  for (const k of Object.keys(r.daily) as (keyof typeof r.daily)[]) add(r.daily[k]);
  add(r.qSun);
  add(r.qFree);
  add(r.dayLength);
  add(r.ringLossDaily);
  add(r.iceThickness);
  return out;
}

function produce(p: Params, s: ClimateSimulation, phase: number, opt: AnalyzeOptions): ClimateResult {
  const y = s.year(s.yearOfPhase(phase));
  return analyze(p, s, y, opt);
}

self.onmessage = (ev: MessageEvent<WorkerRequest>) => {
  const msg = ev.data;
  const t0 = performance.now();
  try {
    if (msg.type === 'run') {
      const p = msg.params;
      sim = new ClimateSimulation(p, msg.surface);
      simParams = p;
      sim.run();
      const key = ringKey(p, msg.ringLightThresholdLux);
      if (!ringCache || ringCache.key !== key) {
        ringCache = { key, table: computeRingLight(p, sim, msg.ringLightThresholdLux) };
      }
      const result = produce(p, sim, p.guest.cyclePhase, {
        checkpoints: msg.checkpoints,
        ringLightThresholdLux: msg.ringLightThresholdLux,
        ringLight: ringCache.table,
      });
      const resp: WorkerResponse = { type: 'result', id: msg.id, result, ms: performance.now() - t0 };
      (self as unknown as Worker).postMessage(resp, transferables(result));
    } else if (msg.type === 'year') {
      if (!sim || !simParams) throw new Error('Noch kein Modelllauf vorhanden.');
      const p: Params = { ...simParams, guest: { ...simParams.guest, cyclePhase: msg.cyclePhase } };
      const result = produce(p, sim, msg.cyclePhase, {
        checkpoints: msg.checkpoints,
        ringLightThresholdLux: msg.ringLightThresholdLux,
        ringLight: ringCache ? ringCache.table : null,
      });
      const resp: WorkerResponse = { type: 'result', id: msg.id, result, ms: performance.now() - t0 };
      (self as unknown as Worker).postMessage(resp, transferables(result));
    } else if (msg.type === 'ringscan') {
      const result = ringScan(msg.options);
      const resp: WorkerResponse = { type: 'ringscan', id: msg.id, result, ms: performance.now() - t0 };
      (self as unknown as Worker).postMessage(resp);
    } else if (msg.type === 'stabilitymap') {
      // tipping-threshold map; cancelled from outside (the store terminates this worker on a newer request)
      const post = (r: WorkerResponse) => (self as unknown as Worker).postMessage(r);
      let last = 0;
      const map = stabilityMap(msg.params, msg.options, (done, total) => {
        const now = performance.now();
        if (now - last < 150 && done < total) return;
        last = now;
        post({ type: 'stabilitymap-progress', id: msg.id, done, total });
      });
      post({ type: 'stabilitymap', id: msg.id, map, ms: performance.now() - t0 });
    } else if (msg.type === 'stability') {
      // Abstand zur Schneeball-Schwelle für den Planeten und die Erde mit derselben Eichung
      const m = snowballMargin(msg.params, undefined, undefined, msg.surface);
      const e = earthMargin(msg.params.model);
      const resp: WorkerResponse = { type: 'stability', id: msg.id, margin: m, earth: e, ms: performance.now() - t0 };
      (self as unknown as Worker).postMessage(resp);
    }
  } catch (e) {
    const resp: WorkerResponse = { type: 'error', id: msg.id, message: e instanceof Error ? e.message : String(e) };
    (self as unknown as Worker).postMessage(resp);
  }
};
