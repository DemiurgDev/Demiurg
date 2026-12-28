// Coupling stage A (docs/milestones/M10.md): model runs whose land comes from a map. Anchors: the Earth table run
// (the calibration reference), the brief's 0.5 K, and finiteness for the extreme worlds. The land tables
// themselves are tested in tests/surface.test.ts.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import checkpoints from '../config/pruefpunkte.json';
import { deriveSurface } from '../src/climate2d';
import { analyze, type CheckpointConfig } from '../src/model/analysis';
import { earthLandFraction } from '../src/model/earthLand';
import { SNOWBALL_C, globalWarmStart, snowballMargin } from '../src/model/margin';
import { earthPreset, type Params } from '../src/model/params';
import { ClimateSimulation } from '../src/model/simulation';
import { stabilityMap } from '../src/model/stability';
import type { SurfaceInput } from '../src/model/surface';
import { decodeWorld } from '../src/world';
import { warningText } from '../src/ui/model-text';

const mapEarth = (): Params => {
  const p = earthPreset();
  p.planet.landMode = 'map';
  return p;
};
const constant = (f: number): SurfaceInput => ({ bandDeg: 2, landFraction: new Array(90).fill(f) });
const bandLat = (b: number) => 89 - 2 * b; // centre of band b of a 2° table, north to south

const { doc } = decodeWorld(new Uint8Array(readFileSync(new URL('./fixtures/earth.world', import.meta.url))));
const etopo = deriveSurface(doc);
const tableRun = globalWarmStart(earthPreset());
const mapRun = globalWarmStart(doc.params, etopo);

describe('model runs from a surface', () => {
  test("land mode 'map' without a surface is an error, not a fallback", () => {
    expect(() => new ClimateSimulation(mapEarth())).toThrow(/keine Karte/);
  });

  test('the Earth table fed through a surface gives the table run exactly', () => {
    const table: SurfaceInput = { bandDeg: 2, landFraction: Array.from({ length: 90 }, (_, b) => earthLandFraction(bandLat(b))) };
    expect(globalWarmStart(mapEarth(), table)).toBe(tableRun);
  });

  test('a surface is ignored unless the land mode is map', () => {
    expect(globalWarmStart(earthPreset(), constant(1))).toBe(tableRun);
  });

  test('all-ocean and all-land worlds give finite results', () => {
    for (const f of [0, 1]) {
      const sim = new ClimateSimulation(mapEarth(), constant(f));
      sim.run();
      const y = sim.year(0);
      for (const field of [y.Tz, y.TL, y.TO, y.TC, y.TI, y.iceH]) for (let k = 0; k < field.length; k++) if (!Number.isFinite(field[k])) throw new Error(`land ${f}: non-finite value at ${k}`);
      const g = globalWarmStart(mapEarth(), constant(f));
      expect(g, `land ${f}`).toBeGreaterThan(-80);
      expect(g, `land ${f}`).toBeLessThan(60);
    }
  });

  test('more ocean or less changes the climate: uniform land 0 %, 30 %, 60 % give three different global means', () => {
    const g = [0, 0.3, 0.6].map((f) => globalWarmStart(mapEarth(), constant(f)));
    expect(Math.abs(g[0] - g[1])).toBeGreaterThan(0.1);
    expect(Math.abs(g[1] - g[2])).toBeGreaterThan(0.1);
    // the same table through the land mode 'uniform' is the same run
    const u = earthPreset();
    u.planet.landMode = 'uniform';
    u.planet.oceanFraction = 0.7;
    expect(g[1]).toBeCloseTo(globalWarmStart(u), 9);
  });

  test('a map outside 40–90 % ocean carries a warning; the Earth map does not', () => {
    const warningsOf = (s: SurfaceInput) => {
      const p = mapEarth(), sim = new ClimateSimulation(p, s);
      sim.run();
      return analyze(p, sim, sim.year(0), { checkpoints: checkpoints as CheckpointConfig, ringLight: null }).warnings.map(warningText).filter((w) => /Ozean-Reglers/.test(w));
    };
    expect(warningsOf(constant(0))).toHaveLength(1);
    expect(warningsOf(constant(0))[0]).toMatch(/100,0 % Ozean/);
    expect(warningsOf(constant(0.7))[0]).toMatch(/30,0 % Ozean/);
    expect(warningsOf(constant(0.3))).toHaveLength(0);
    expect(warningsOf(etopo)).toHaveLength(0);
  });

  test('the snowball margin and the stability map read the surface', () => {
    const m = snowballMargin(doc.params, 3, 20, etopo);
    expect(m.warm).toBe(mapRun);
    expect(m.frozen).toBe(false);
    expect(m.marginPct).toBeGreaterThan(1);
    expect(m.marginPct).toBeLessThan(8); // Earth table run: 4.0 % (CALIBRATION.md, M23 calibration)
    const sm = stabilityMap(doc.params, { x: 'tilt', xValues: [23.44], lumFrom: 1, lumTo: 1, surface: etopo });
    expect(sm.current.globalC).toBeCloseTo(mapRun, 9);
    expect(() => stabilityMap(doc.params, { x: 'tilt', xValues: [23.44], lumFrom: 1, lumTo: 1 })).toThrow(/keine Karte/);
  });
});

describe('Earth through the map (ETOPO 2022 fixture) against the table run', () => {
  // anchor: the observed global mean reduced to sea level, 15.5 ± 0.5 °C (config/calibration-targets.json,
  // target global.seaLevel; the M23 calibration gives 15.8 °C, CALIBRATION.md)
  test('the table run is the calibrated Earth (15.0 to 16.0 °C at sea level) and the map run is no snowball', () => {
    expect(tableRun).toBeGreaterThan(15);
    expect(tableRun).toBeLessThan(16);
    expect(mapRun).toBeGreaterThan(SNOWBALL_C + 20);
  });

  // M23: the land table is rebuilt from the same ETOPO fixture (npm run -s fixture:land), so the map run and
  // the table run differ only by the table's 10° bands against the map's 2° bands. Criterion of the M23 brief:
  // within 0.3 K (the M10 brief asked for 0.5 K and missed it by the old table's error at 60–70° S).
  test('M23 criterion: the map run is within 0.3 K of the table run in the global mean', () => {
    expect(Math.abs(mapRun - tableRun)).toBeLessThanOrEqual(0.3);
  });
});
