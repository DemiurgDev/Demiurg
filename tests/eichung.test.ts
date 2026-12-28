// Earth calibration (mandatory): with the preset "Erde (Eichung)" the model must meet the documented targets.
// Every target comes from config/calibration-targets.json (value, tolerance, weight, source) and is measured by
// scripts/lib/calibration.ts, the same code the fit tool uses (`npm run -s calibrate -- --report`); nothing here
// is pinned to what the code returns. A target with weight 0 is reported by the tool and not asserted. A target
// marked `"expect": "missed"` is a documented miss (CALIBRATION.md): it stands as test.fails, so it turns red on the
// day the model meets it and the mark has to go.
import { describe, expect, test } from 'vitest';
import { analyze } from '../src/model/analysis';
import { MODEL_DEFAULTS, earthPreset } from '../src/model/params';
import { ClimateSimulation } from '../src/model/simulation';
import checkpoints from '../config/pruefpunkte.json';
import type { CheckpointConfig } from '../src/model/analysis';
import { evaluate, loadTargets } from '../scripts/lib/calibration';

const p = earthPreset();
const sim = new ClimateSimulation(p);
sim.run();
const y = sim.year(0);
const r = analyze(p, sim, y, { checkpoints: checkpoints as CheckpointConfig, ringLight: null });

const file = loadTargets();
const result = evaluate(MODEL_DEFAULTS, file.targets, { margin: true });

describe('Erd-Eichung', () => {
  test('Einschwingen konvergiert', () => expect(r.spinup.converged).toBe(true));
  test('Wendekreise 23,44°, Polarkreise 66,56°', () => {
    expect(r.tropicDeg).toBeCloseTo(23.44, 2);
    expect(r.polarCircleDeg).toBeCloseTo(66.56, 2);
  });
  test('Hadley-Grenze der Erde bei 30°', () => expect(r.hadleyDeg).toBeCloseTo(30, 6));
  test('keine NaN in den Ergebnissen', () => {
    for (const c of Object.values(r.daily)) for (const v of c) expect(Number.isFinite(v)).toBe(true);
  });
});

describe('Eichziele aus config/calibration-targets.json', () => {
  test('the file is complete: value, tolerance, weight and a known source for every target', () => {
    expect(file.targets.length).toBeGreaterThan(20);
    for (const t of file.targets) {
      expect(Number.isFinite(t.value) && t.tol > 0 && t.weight >= 0, t.id).toBe(true);
      expect(file.sources[t.source], `${t.id}: source ${t.source}`).toBeDefined();
    }
    expect(new Set(file.targets.map((t) => t.id)).size).toBe(file.targets.length);
  });

  // the nine targets of the original commission stay, with their ranges (value ± tol)
  test('the targets of the commission are all there and none is marked as missed', () => {
    const ranges: Record<string, [number, number]> = {
      'equator.annual': [26, 28], 'lat45N.annual': [8, 13], 'lat60N.annual': [0, 4], 'northPole.sea.annual': [-20, -15],
      'inland62N.coldest': [-40, -30], 'inland62N.warmest': [15, 20], 'coast50N.coldest': [0, 5], 'coast50N.warmest': [15, 19],
      'global.annual': [13, 16],
    };
    for (const [id, [lo, hi]] of Object.entries(ranges)) {
      const t = file.targets.find((x) => x.id === id);
      expect(t, id).toBeDefined();
      expect([t!.value - t!.tol, t!.value + t!.tol], id).toEqual([lo, hi]);
      expect(t!.weight, id).toBeGreaterThan(0);
      expect(t!.expect, id).toBeUndefined();
    }
  });

  // M23: land and inland columns in winter and summer at 30-50 degrees, both hemispheres (inland only where
  // the land of the band spans enough of the continentality weight: not in the southern hemisphere)
  test('the new targets cover land in January and July at 35 and 45 degrees, north and south', () => {
    const ids = new Set(file.targets.filter((t) => t.weight > 0).map((t) => t.id));
    for (const band of ['35N', '45N', '35S', '45S']) for (const m of ['jan', 'jul']) expect(ids.has(`cru.land.${m}.${band}`), `${m} ${band}`).toBe(true);
    for (const band of ['35N', '45N']) for (const m of ['jan', 'jul']) expect(ids.has(`cru.inland.${m}.${band}`), `inland ${m} ${band}`).toBe(true);
  });

  for (const row of result.rows) {
    const t = row.target;
    if (t.weight === 0 && t.quantity.stat !== 'margin') continue;
    const name = `${t.id}: ${t.label}, ${t.value} ± ${t.tol} (${t.source})`;
    const check = () => expect(Math.abs(row.model - t.value), `model ${row.model.toFixed(2)}`).toBeLessThanOrEqual(t.tol);
    if (t.expect === 'missed') test.fails(`documented miss: ${name}`, check);
    else test(name, check);
  }
});
