// SUPERSEDED by `npm run -s calibrate -- --search` (scripts/calibrate.ts, M23), which searches against
// config/calibration-targets.json. This file is the search of the first calibration (19.12.2026): its cost
// function knows only the nine targets of the commission and its START values are the old ones. Kept as the
// record of how the first values were found; docs/OPEN.md asks whether to delete it.
// Eichsuche (Nelder-Mead) gegen die Erd-Zielwerte. Läuft nur auf Wunsch:
//   PowerShell:  $env:KALIBRIEREN=1; npx vitest run tests/kalibrierung.test.ts --silent=false
// Das Ergebnis wird von Hand in MODEL_DEFAULTS (src/model/params.ts) übernommen und in
// CALIBRATION.md dokumentiert.
import { test } from 'vitest';
import { earthPreset, type ModelParams } from '../src/model/params';

import { ClimateSimulation } from '../src/model/simulation';
import { columnStats } from '../src/model/stats';
import { interpLat, globalMean } from '../src/model/grid';

interface Metrics {
  eq: number;
  n45: number;
  n60: number;
  npSea: number;
  glob: number;
  in62c: number;
  in62w: number;
  co50c: number;
  co50w: number;
  land71w: number;
}

function metrics(mp: Partial<ModelParams>): Metrics {
  const p = earthPreset();
  Object.assign(p.model, mp);
  p.model.spinupYears = 25;
  const sim = new ClimateSimulation(p);
  sim.run();
  const y = sim.year(sim.yearOfPhase(p.guest.cyclePhase));
  const g = sim.info.grid;
  const nb = g.nb;
  const z = columnStats(y.Tz, y.days, nb);
  const o = columnStats(y.TO, y.days, nb);
  const c = columnStats(y.TC, y.days, nb);
  const l = columnStats(y.TL, y.days, nb);
  const inl = columnStats(y.TI, y.days, nb);
  return {
    eq: interpLat(g, z.annual, 0),
    n45: interpLat(g, z.annual, 45),
    n60: interpLat(g, z.annual, 60),
    npSea: interpLat(g, o.annual, 89),
    glob: globalMean(g, z.annual),
    in62c: interpLat(g, inl.coldest, 62),
    in62w: interpLat(g, inl.warmest, 62),
    co50c: interpLat(g, c.coldest, 50),
    co50w: interpLat(g, c.warmest, 50),
    land71w: interpLat(g, l.warmest, 71),
  };
}

// Zielbereiche (Auftrag) + weiche Ziele (globales Mittel, Landsommer 71° N ~ 8–16 °C)
// Optimiert wird mit 0,5 K Sicherheitsabstand zu den Kanten
const T: [keyof Metrics, number, number, number][] = [
  ['eq', 26.5, 27.5, 0.5],
  ['n45', 8.5, 12.5, 1],
  ['n60', 0.5, 3.5, 1],
  ['npSea', -19.5, -15.5, 1],
  ['in62c', -39.5, -30.5, 2],
  ['in62w', 15.5, 19.5, 1],
  ['co50c', 0.5, 4.5, 1],
  ['co50w', 15.5, 18.5, 1],
  ['glob', 13.5, 15.5, 1],
  ['land71w', 8, 16, 3],
];

function cost(m: Metrics): number {
  let c = 0;
  for (const [k, lo, hi, sc] of T) {
    const v = m[k];
    const out = v < lo ? lo - v : v > hi ? v - hi : 0;
    const mid = (lo + hi) / 2;
    c += (out / sc) ** 2 + 0.02 * ((v - mid) / (hi - lo)) ** 2;
  }
  return c;
}

const R: [keyof ModelParams, number, number][] = [
  ['albedoBase', 0.26, 0.36],
  ['albedoP2', 0, 0.15],
  ['D', 0.3, 0.8],
  ['DP2', -0.7, 0.7],
  ['snowTempC', -12, 0],
  ['albedoSnow', 0.35, 0.7],
  ['albedoIce', 0.5, 0.75],
  ['nu', 1, 15],
  ['nuCoast', 3, 30],
  ['nuInland', 0.3, 4],
  ['cLand', 0.15, 1.0],
  ['convectiveCoupling', 1, 8],
  ['oceanHeatFlux', 1, 12],
];

const START: Partial<ModelParams> = {"albedoBase":0.295,"albedoP2":0.01,"D":0.463,"DP2":-0.1,"snowTempC":-6.3,"albedoSnow":0.42,"albedoIce":0.70,"nu":4,"nuCoast":11.6,"nuInland":1.81,"cLand":0.2,"convectiveCoupling":5.0,"oceanHeatFlux":6.8};

function toParams(u: number[]): Partial<ModelParams> {
  const mp: Record<string, number> = {};
  R.forEach(([k, lo, hi], j) => (mp[k] = lo + (hi - lo) * Math.min(1, Math.max(0, u[j]))));
  return mp as Partial<ModelParams>;
}
function toU(mp: Partial<ModelParams>): number[] {
  return R.map(([k, lo, hi]) => (((mp as Record<string, number>)[k] ?? (lo + hi) / 2) - lo) / (hi - lo));
}

function fmt(m: Metrics) {
  return Object.entries(m)
    .map(([k, v]) => `${k}=${(v as number).toFixed(1)}`)
    .join(' ');
}

test.skipIf(!(globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.KALIBRIEREN)('Eichsuche', { timeout: 900000 }, () => {
  const f = (u: number[]) => {
    const pen = u.reduce((s, x) => s + (x < 0 ? -x : x > 1 ? x - 1 : 0), 0) * 50;
    return cost(metrics(toParams(u))) + pen;
  };
  // Nelder-Mead im normierten Raum
  const n = R.length;
  const x0 = toU(START);
  let simplex = [x0];
  for (let j = 0; j < n; j++) {
    const x = x0.slice();
    x[j] += x[j] > 0.5 ? -0.12 : 0.12;
    simplex.push(x);
  }
  let vals = simplex.map(f);
  for (let it = 0; it < 480; it++) {
    const idx = vals
      .map((v, i) => [v, i])
      .sort((a, b) => a[0] - b[0])
      .map((a) => a[1]);
    simplex = idx.map((i) => simplex[i]);
    vals = idx.map((i) => vals[i]);
    const cen = new Array(n).fill(0);
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) cen[j] += simplex[i][j] / n;
    const worst = simplex[n];
    const xr = cen.map((c, j) => c + (c - worst[j]));
    const fr = f(xr);
    if (fr < vals[0]) {
      const xe = cen.map((c, j) => c + 2 * (c - worst[j]));
      const fe = f(xe);
      if (fe < fr) {
        simplex[n] = xe;
        vals[n] = fe;
      } else {
        simplex[n] = xr;
        vals[n] = fr;
      }
    } else if (fr < vals[n - 1]) {
      simplex[n] = xr;
      vals[n] = fr;
    } else {
      const xc = cen.map((c, j) => c + 0.5 * (worst[j] - c));
      const fc = f(xc);
      if (fc < vals[n]) {
        simplex[n] = xc;
        vals[n] = fc;
      } else {
        for (let i = 1; i <= n; i++) {
          simplex[i] = simplex[i].map((x, j) => simplex[0][j] + 0.5 * (x - simplex[0][j]));
          vals[i] = f(simplex[i]);
        }
      }
    }
    if (it % 60 === 0) console.log(`it ${it} best ${vals[0].toFixed(3)}`);
  }
  const bi = vals.indexOf(Math.min(...vals));
  const best = toParams(simplex[bi]);
  console.log('BEST cost', vals[bi].toFixed(3));
  console.log(JSON.stringify(best));
  console.log('Erde  ', fmt(metrics(best)));
});
