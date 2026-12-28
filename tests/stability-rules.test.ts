// Tipping-threshold map, the two shortcuts (src/model/stability.ts): the monotonicity assumption that saves runs,
// and widening the rows when the current column shows no threshold. Split from stability.test.ts so that both
// slow files run in parallel. Anchor values as there (Earth 0.960; dark ring 1.016 / 1.009 / 0.970 at 26 / 32 / 42°).
import { describe, expect, test } from 'vitest';
import { earthPreset } from '../src/model/params';
import { ringPreset } from '../src/presets/demo';
import { stabilityMap } from '../src/model/stability';

const TOL = 0.004;
const ROWS = { lumFrom: 0.95, lumTo: 1.075 };

/** A ringed world that is frozen at 1 L☉: the ring preset with a much darker ring (T 0.55) and tilt 32°. */
const darkRing = () => {
  const p = ringPreset();
  p.ring.transmission = 0.55;
  p.planet.obliquityDeg = 32;
  return p;
};

describe('stabilityMap shortcuts', () => {
  test('monotonicity holds: full evaluation finds no warm cell below a frozen one, same thresholds', () => {
    const full = stabilityMap(darkRing(), { xValues: [26, 42], monotone: false, ...ROWS });
    for (const [k, c] of full.columns.entries()) {
      expect(c.monotone).toBe(true);
      const fr = full.frozen[k];
      const top = fr.lastIndexOf(true);
      for (let r = 0; r <= top; r++) expect(fr[r]).toBe(true);
      expect(full.globalC[k].every((g) => g !== null)).toBe(true);
      expect(Math.abs(c.tipL! - [1.016, 0.97][k])).toBeLessThan(TOL);
    }
  });

  test('rows are widened when the current column would show no threshold', () => {
    const bright = earthPreset();
    bright.sun.luminosity = 1.3; // default rows 1.17..1.50, threshold 0.960 below
    const w = stabilityMap(bright, { xValues: [] });
    expect(w.lums[0]).toBeLessThan(0.96);
    expect(Math.abs(w.current.tipL! - 0.96)).toBeLessThan(TOL);
    const dark = darkRing();
    dark.sun.luminosity = 0.85; // default rows 0.765..0.9775, threshold 1.009 above
    const d = stabilityMap(dark, { xValues: [] });
    expect(d.lums[d.lums.length - 1]).toBeGreaterThan(1.009);
    expect(Math.abs(d.current.tipL! - 1.009)).toBeLessThan(TOL);
  });

});
