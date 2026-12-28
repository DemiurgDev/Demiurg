// Goldens: a fresh run of every preset must match tests/golden/<preset>.json: readable values within one unit of the
// last stored digit (0.001 °C, m, W/m², degrees), discrete results (spin-up years, ice and snow lines) exactly, and the
// checksum of every other result field (scripts/lib/golden.ts states what is pinned and what is not).
// This file never writes. Intended changes of model output: npm run -s golden -- --update.
import { describe, expect, test } from 'vitest';
import { cloneParams } from '../src/model/params';
import { DIGEST_SKIP, GOLDEN_PRESETS, PROSE_KEYS, diffGolden, fingerprint, goldenOf, readGolden, snapshot } from '../scripts/lib/golden';
import { PRESETS, runFull } from '../scripts/lib/run';

/** A clearly different number: +1 below 1, doubled above (adding 1 to a mass in kg would change nothing). */
const other = (x: number): number => (Math.abs(x) < 1 ? x + 1 : x * 2);

/** A copy of a result field with one pinned leaf changed: the last number, else the first flag, null or category. */
function changed(value: unknown): unknown {
  if (typeof value === 'number') return other(value);
  const copy = structuredClone(value);
  let last: (() => void) | null = null, mark: (() => void) | null = null;
  const walk = (v: unknown, put: (x: unknown) => void): void => {
    if (typeof v === 'number') last = () => put(other(v));
    else if (typeof v === 'boolean') mark ??= () => put(!v);
    else if (v === null) mark ??= () => put(0);
    else if (typeof v === 'string') mark ??= () => put(v + 'x');
    else if (ArrayBuffer.isView(v)) { const a = v as unknown as number[]; if (a.length) last = () => { a[a.length - 1] = other(a[a.length - 1]); }; }
    else if (Array.isArray(v)) v.forEach((x, i) => walk(x, (y) => { v[i] = y; }));
    else if (v && typeof v === 'object') { const o = v as Record<string, unknown>; for (const k of Object.keys(o)) if (!PROSE_KEYS.includes(k)) walk(o[k], (y) => { o[k] = y; }); }
  };
  walk(copy, () => {});
  ((last ?? mark) as (() => void) | null)?.();
  return copy;
}

describe('goldens', () => {
  for (const name of GOLDEN_PRESETS) {
    test(`${name}: fresh run equals tests/golden/${name}.json`, () => {
      const d = diffGolden(readGolden(name), goldenOf(name));
      if (d.length) {
        const head = `${d.length} difference${d.length === 1 ? '' : 's'} (details: npm run -s golden; intended change: npm run -s golden -- --update)`;
        throw new Error([head, ...d.slice(0, 3)].join('\n'));
      }
    });
  }

  test('the comparison notices a 1 % change of albedoIce (earth)', () => {
    const p = cloneParams(PRESETS.earth());
    p.model.albedoIce *= 1.01;
    const d = diffGolden(readGolden('earth'), snapshot('earth', p));
    expect(d.some((l) => l.startsWith('scalars.globalMeanC'))).toBe(true);
    expect(d.some((l) => l.startsWith('bands.zonalAnnualC'))).toBe(true);
  });

  test('the comparison notices a 0.1 % change of the coast, inland and Hadley constants (earth)', () => {
    const p = cloneParams(PRESETS.earth());
    p.model.nuCoast *= 1.001;
    p.model.nuInland *= 1.001;
    p.model.hadleyEarthDeg *= 1.001;
    const d = diffGolden(readGolden('earth'), snapshot('earth', p));
    for (const key of ['bands.coastColdestC', 'bands.inlandColdestC', 'scalars.hadleyDeg', 'digest.stats', 'digest.daily']) {
      expect(d.some((l) => l.startsWith(key)), key).toBe(true);
    }
  });

  test('every field of the result is pinned, text and timing aside (sky: ring, guests and moons, so no field is empty)', () => {
    const p = cloneParams(PRESETS.sky());
    const { r } = runFull(p, { ringLight: true });
    const fields = r as unknown as Record<string, unknown>;
    const base = fingerprint('sky', r, p);
    expect(diffGolden(base, fingerprint('sky', r, p))).toEqual([]);
    const unpinned: string[] = [];
    for (const key of Object.keys(fields)) {
      if (key === 'nb' || key === 'days') continue; // the grid size: stored in `exact`; a wrong one breaks every table
      const copy = { ...fields, [key]: changed(fields[key]) } as unknown as typeof r;
      if (!diffGolden(base, fingerprint('sky', copy, p)).length) unpinned.push(key);
    }
    // Exactly the documented exceptions. A field added to ClimateResult later is pinned without touching golden.ts.
    expect(unpinned.sort()).toEqual(['name', 'timingMs', 'warnings']);
    expect(DIGEST_SKIP).toContain('timingMs');
  });
});
