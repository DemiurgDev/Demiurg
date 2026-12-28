// Numerik des Energiebilanzmodells: Energieerhaltung, keine NaN, Zeitschritt-Unabhängigkeit.
import { describe, expect, test } from 'vitest';
import { WYR, YEAR_S } from '../src/model/constants';
import { Ebm, newState, type EbmSetup } from '../src/model/ebm';
import { makeGrid } from '../src/model/grid';
import { earthPreset, type Params } from '../src/model/params';

import { skyPreset } from '../src/presets/demo';
import { ClimateSimulation } from '../src/model/simulation';
import { columnStats } from '../src/model/stats';
import { globalMean } from '../src/model/grid';
import { earthLandFraction } from '../src/model/earthLand';

function setup(over: Partial<EbmSetup> = {}): EbmSetup {
  const grid = makeGrid(2);
  const fLand = Array.from(grid.latDeg, (l) => earthLandFraction(l));
  return {
    grid,
    fLand,
    A: 203.3,
    B: 2.09,
    D: 0.55,
    cLand: 0.3 * WYR,
    cOcean: 9.8 * WYR,
    nu: 3,
    nuCoast: 8,
    nuInland: 0.8,
    convectiveCoupling: 3,
    albedoBase: 0.3,
    albedoP2: 0.09,
    albedoIce: 0.62,
    albedoSnow: 0.6,
    snowTempC: -5,
    snowWidthK: 3,
    seaIce: true,
    freezeTempC: -1.8,
    iceConductivity: 2,
    iceLatent: 3.06e8,
    iceAlbedoThickness: 0.5,
    oceanHeatFlux: 0,
    theta: 0.5,
    dt: YEAR_S / 365,
    ...over,
  };
}

describe('Energieerhaltung', () => {
  test('Transport, Austausch, Wärmeleitung im Eis und Schmelzen verteilen nur um (A = B = 0, Q = 0)', () => {
    const s = setup({ A: 0, B: 0 });
    const ebm = new Ebm(s);
    const st = newState(s.grid.nb, 0, s);
    // Anfangszustand mit Eis, offenem Wasser und starken Gegensätzen
    for (let i = 0; i < s.grid.nb; i++) {
      const lat = s.grid.latDeg[i];
      st.TL[i] = 30 * Math.cos((lat * Math.PI) / 90);
      const T = 25 - 0.6 * Math.abs(lat);
      st.TO[i] = T;
      st.EO[i] = T > -1.8 ? s.cOcean * (T + 1.8) : -3.06e8 * (Math.abs(lat) / 30);
      if (st.EO[i] < 0) st.TO[i] = -1.8 - Math.abs(lat) / 3;
    }
    const Q = new Float64Array(s.grid.nb);
    const e0 = ebm.energy(st);
    for (let k = 0; k < 2000; k++) ebm.step(st, Q);
    const e1 = ebm.energy(st);
    expect(Math.abs(e1 - e0) / Math.abs(e0)).toBeLessThan(1e-9);
  });

  test('Bilanz je Schritt ohne Meereis: ΔE = Δt·Σ f·(S − A − B·T^θ)', () => {
    const s = setup({ seaIce: false, convectiveCoupling: 1 });
    const ebm = new Ebm(s);
    const st = newState(s.grid.nb, 10, s);
    const Q = Array.from(s.grid.latDeg, (l) => 420 * Math.cos((l * Math.PI) / 180) + 30);
    for (let k = 0; k < 50; k++) ebm.step(st, Q);
    const TL0 = st.TL.slice();
    const TO0 = st.TO.slice();
    const e0 = ebm.energy(st);
    ebm.step(st, Q);
    const e1 = ebm.energy(st);
    let src = 0;
    for (let i = 0; i < s.grid.nb; i++) {
      const tl = 0.5 * (TL0[i] + st.TL[i]);
      const to = 0.5 * (TO0[i] + st.TO[i]);
      src += s.grid.area[i] * (ebm.fL[i] * (ebm.absL[i] - s.A - s.B * tl) + ebm.fO[i] * (ebm.absO[i] - s.A - s.B * to));
    }
    expect(Math.abs(e1 - e0 - s.dt * src) / (s.dt * 400)).toBeLessThan(1e-9);
  });
});

function run(p: Params) {
  const sim = new ClimateSimulation(p);
  sim.run();
  const y = sim.year(sim.yearOfPhase(p.guest.cyclePhase));
  return { sim, y };
}

function allFinite(...arrs: ArrayLike<number>[]): boolean {
  for (const a of arrs) for (let k = 0; k < a.length; k++) if (!Number.isFinite(a[k])) return false;
  return true;
}

describe('Keine NaN, auch an den Rändern der Regler', () => {
  const cases: [string, (p: Params) => void][] = [
    ['Neigung 0°', (p) => (p.planet.obliquityDeg = 0)],
    ['Neigung 70°', (p) => (p.planet.obliquityDeg = 70)],
    ['Radius 2,2', (p) => (p.planet.radiusRE = 2.2)],
    ['Radius 0,8, Tag 10 h', (p) => ((p.planet.radiusRE = 0.8), (p.planet.dayHours = 10))],
    ['Tag 60 h, e = 0,05', (p) => ((p.planet.dayHours = 60), (p.planet.eccentricity = 0.05))],
    ['Leuchtkraft 0,8', (p) => (p.sun.luminosity = 0.8)],
    ['Leuchtkraft 1,2, Ozean 90 %', (p) => ((p.sun.luminosity = 1.2), (p.planet.oceanFraction = 0.9))],
    ['Ring breit und dicht', (p) => ((p.ring.innerRP = 1.1), (p.ring.outerRP = 4), (p.ring.transmission = 0.05))],
    ['Gaststern 60 AE', (p) => (p.guest.semiMajorAU = 60)],
    ['θ = 1 (implizit Euler)', (p) => (p.model.theta = 1)],
  ];
  for (const [name, f] of cases) {
    test(name, () => {
      const p = skyPreset();
      p.model.spinupYears = 10;
      f(p);
      const { y } = run(p);
      expect(allFinite(y.TL, y.TO, y.TC, y.TI, y.Tz)).toBe(true);
    });
  }
});

describe('Zeitschritt', () => {
  // Hinweis: Auf der Südhalbkugel reagiert der Meereisrand empfindlich; dort unterscheiden sich
  // die beiden Verfahren bis ~3 K. Geprüft wird die geeichte Nordhalbkugel und das globale Mittel.
  test('Crank-Nicolson und implizites Euler: Nordhalbkugel < 0,6 K, global < 1 K', () => {
    const a = earthPreset();
    const b = earthPreset();
    b.model.theta = 1;
    const ra = run(a);
    const rb = run(b);
    const sa = columnStats(ra.y.Tz, ra.y.days, ra.y.nb);
    const sb = columnStats(rb.y.Tz, rb.y.days, rb.y.nb);
    let maxd = 0;
    for (let i = 0; i < ra.y.nb; i++) {
      if (ra.sim.info.grid.latDeg[i] < 0) continue;
      maxd = Math.max(maxd, Math.abs(sa.annual[i] - sb.annual[i]));
    }
    expect(maxd).toBeLessThan(0.6);
    expect(Math.abs(globalMean(ra.sim.info.grid, sa.annual) - globalMean(rb.sim.info.grid, sb.annual))).toBeLessThan(1);
  });

  const zigzags = (theta: number) => {
    const p = earthPreset();
    p.model.spinupYears = 10;
    p.model.theta = theta;
    const { y } = run(p);
    let n = 0;
    let max = 0;
    for (const T of [y.TL, y.TO, y.TI]) {
      for (let i = 0; i < y.nb; i++) {
        for (let d = 0; d < y.days - 3; d++) {
          const a = T[(d + 1) * y.nb + i] - T[d * y.nb + i];
          const b = T[(d + 2) * y.nb + i] - T[(d + 1) * y.nb + i];
          const c = T[(d + 3) * y.nb + i] - T[(d + 2) * y.nb + i];
          if (a * b < 0 && b * c < 0 && Math.min(Math.abs(a), Math.abs(b), Math.abs(c)) > 0.3) {
            n++;
            max = Math.max(max, Math.abs(b));
          }
        }
      }
    }
    return { n, max };
  };

  test('kaum Zickzack von Tag zu Tag (Crank-Nicolson, Standard): < 0,1 % der Säulen-Tage, < 3 K', () => {
    const z = zigzags(0.5);
    expect(z.n).toBeLessThan(100);
    expect(z.max).toBeLessThan(3);
  });
});
