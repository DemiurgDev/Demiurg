// The two exchange terms of the M23 recalibration (src/model/ebm.ts): the land column's exchange grows with
// narrower land (nuLandExp, q) and the inland column's exchange has a latitude shape (nuInlandP2).
// Anchors are the definitions in EbmSetup, not what a run returns: the exchange only moves heat between the
// land and the sea of a band (energy), q has no effect at half land, the coast column is never coupled less
// than the land column, and the inland shape is 1 + b2 * P2(sin lat) with a floor of 0.05.
import { describe, expect, test } from 'vitest';
import { YEAR_S, WYR } from '../src/model/constants';
import { Ebm, newState, type EbmSetup } from '../src/model/ebm';
import { makeGrid } from '../src/model/grid';
import { earthPreset, type Params } from '../src/model/params';
import { ClimateSimulation } from '../src/model/simulation';

function setup(fLand: number[] | number, over: Partial<EbmSetup> = {}): EbmSetup {
  const grid = makeGrid(2);
  return {
    grid, fLand: typeof fLand === 'number' ? new Array(grid.nb).fill(fLand) : fLand,
    A: 203.3, B: 2.09, D: 0.55, cLand: 0.3 * WYR, cOcean: 9.8 * WYR, nu: 3, nuCoast: 8, nuInland: 0.8, convectiveCoupling: 3,
    albedoBase: 0.3, albedoP2: 0.09, albedoIce: 0.62, albedoSnow: 0.6, snowTempC: -5, snowWidthK: 3, seaIce: true, freezeTempC: -1.8,
    iceConductivity: 2, iceLatent: 3.06e8, iceAlbedoThickness: 0.5, oceanHeatFlux: 0, theta: 0.5, dt: YEAR_S / 365, ...over,
  };
}

describe('narrow land (nuLandExp)', () => {
  test.each([0, 0.35, 1])('q = %s: with no radiation and no sun the exchange only moves heat (relative energy error < 1e-9)', (q) => {
    const grid = makeGrid(2);
    const fLand = Array.from(grid.latDeg, (l) => 0.02 + 0.9 * Math.abs(Math.sin((3 * l * Math.PI) / 180))); // 2 % to 92 % land
    const s = setup(fLand, { A: 0, B: 0, nuLandExp: q });
    const ebm = new Ebm(s);
    const st = newState(grid.nb, 10, s);
    for (let i = 0; i < grid.nb; i++) {
      st.TL[i] = 30 * Math.cos((grid.latDeg[i] * Math.PI) / 180) - 20; // land colder than sea at the poles, warmer at the equator
      st.TO[i] = 5 + 0.1 * grid.latDeg[i];
      st.EO[i] = s.cOcean * (st.TO[i] - s.freezeTempC);
    }
    const e0 = ebm.energy(st);
    const zero = new Float64Array(grid.nb);
    for (let d = 0; d < 400; d++) ebm.step(st, zero);
    expect(Math.abs(ebm.energy(st) - e0) / Math.abs(e0)).toBeLessThan(1e-9);
  });

  test('the factor is (0.5 / f)^q on both sides: none at half land, and land and sea sides stay in the ratio (1 - f) : f', () => {
    for (const f of [0.03, 0.2, 0.5, 0.8]) {
      const plain = new Ebm(setup(f));
      const narrow = new Ebm(setup(f, { nuLandExp: 0.35 }));
      const factor = Math.pow(0.5 / f, 0.35);
      expect(narrow.xL[10]).toBeCloseTo(plain.xL[10] * factor, 12);
      expect(narrow.xO[10]).toBeCloseTo(plain.xO[10] * factor, 12);
      expect(plain.xL[10]).toBeCloseTo(1 - f, 12);
      expect(plain.xO[10]).toBeCloseTo(f, 12);
    }
    expect(new Ebm(setup(0.5, { nuLandExp: 1 })).xL[10]).toBeCloseTo(0.5, 12);
  });

  test('the coast column is never coupled less than the land column, and keeps nuCoast where land is wide', () => {
    const wide = new Ebm(setup(0.5, { nu: 8.73, nuCoast: 11.7, nuLandExp: 0.35 }));
    expect(wide.nuC[10]).toBe(11.7);
    const narrow = new Ebm(setup(0.03, { nu: 8.73, nuCoast: 11.7, nuLandExp: 0.35 }));
    expect(narrow.nuC[10]).toBeCloseTo(8.73 * 0.97 * Math.pow(0.5 / 0.03, 0.35), 9);
    expect(narrow.nuC[10]).toBeGreaterThan(11.7);
  });

  // the defect the M23 verification found: at 3 % land the land mean had a milder winter than the "coast"
  test('Earth: wherever land is colder than the sea, the coast column is not colder than the land column', () => {
    const sim = new ClimateSimulation(earthPreset());
    sim.run();
    const y = sim.year(0);
    let worst = 0;
    for (let d = 0; d < y.days; d++) {
      for (let i = 0; i < y.nb; i++) {
        const k = d * y.nb + i;
        // land colder than sea: the coast must not be colder than the land mean (0.5 K for the daily lag of the columns)
        if (y.TL[k] < y.TO[k] - 2) worst = Math.max(worst, y.TL[k] - y.TC[k]);
      }
    }
    expect(worst).toBeLessThan(0.5);
  });
});

describe('inland exchange by latitude (nuInlandP2)', () => {
  test('the shape is 1 + b2 * P2(sin lat): 1.415 at the equator, about 1 at 35°, 0.445 at 62° for b2 = -0.83', () => {
    const ebm = new Ebm(setup(0.3, { nuInlandP2: -0.83 }));
    const g = ebm.s.grid;
    const at = (lat: number): number => ebm.shI[g.latDeg.findIndex((l) => Math.abs(l - lat) < 1.01)];
    const p2 = (lat: number): number => 0.5 * (3 * Math.sin((lat * Math.PI) / 180) ** 2 - 1);
    for (const lat of [1, 35, 61, -35]) expect(at(lat)).toBeCloseTo(1 - 0.83 * p2(lat), 12);
    expect(at(1)).toBeGreaterThan(1.4);
    expect(Math.abs(at(35) - 1)).toBeLessThan(0.02);
    expect(at(61)).toBeLessThan(0.5);
  });

  test('the floor: the exchange never falls below 0.05 of nuInland, also at the slider limit b2 = -1.5', () => {
    const ebm = new Ebm(setup(0.3, { nuInlandP2: -1.5 }));
    expect(Math.min(...ebm.shI)).toBe(0.05);
    expect(new Ebm(setup(0.3)).shI.every((v) => v === 1)).toBe(true);
  });
});

describe('no NaN at the limits of the two new sliders', () => {
  const cases: [string, (p: Params) => void][] = [
    ['q = 0', (p) => (p.model.nuLandExp = 0)],
    ['q = 1 with the strongest exchange (nu 20, convection 8)', (p) => ((p.model.nuLandExp = 1), (p.model.nu = 20), (p.model.convectiveCoupling = 8))],
    ['q = 1, 90 % ocean, uniform land', (p) => ((p.model.nuLandExp = 1), (p.planet.landMode = 'uniform'), (p.planet.oceanFraction = 0.9))],
    ['b2 = -1.5', (p) => (p.model.nuInlandP2 = -1.5)],
    ['b2 = 0.5', (p) => (p.model.nuInlandP2 = 0.5)],
  ];
  for (const [name, f] of cases) {
    test(name, () => {
      const p = earthPreset();
      f(p);
      const sim = new ClimateSimulation(p);
      sim.run();
      const y = sim.year(0);
      for (const a of [y.TL, y.TO, y.TC, y.TI, y.Tz]) for (let k = 0; k < a.length; k++) expect(Number.isFinite(a[k])).toBe(true);
    });
  }
});
