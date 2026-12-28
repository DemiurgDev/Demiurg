// Tipping-threshold map (src/model/stability.ts) on small grids, against anchor values: the tipping luminosity
// (guest stars off) of Earth, 0.960 at 23.44° (M23 recalibration, CALIBRATION.md, margin table), and of a world with
// a dark ring (the ring preset with transmission 0.55): 1.016 at 26°, 1.009 at 32°, 0.970 at 42°. The ring values
// come from the CLI: `npm run -s sim -- stability --preset ring --set ring.transmission=0.55,planet.obliquityDeg=32
// --values 26,32,42`.
import { describe, expect, test } from 'vitest';
import { earthPreset } from '../src/model/params';
import { ringPreset } from '../src/presets/demo';
import { X_AXES, stabilityMap } from '../src/model/stability';
import { GROUPS } from '../src/ui/schema';

const TOL = 0.004;
// narrow row ranges around the anchors keep this file fast; the full default grid runs in the CLI and the app
const ROWS = { lumFrom: 0.95, lumTo: 1.075 };

/** A ringed world that is frozen at 1 L☉: the ring preset with a much darker ring (T 0.55) and tilt 32°. */
const darkRing = () => {
  const p = ringPreset();
  p.ring.transmission = 0.55;
  p.planet.obliquityDeg = 32;
  return p;
};

describe('stabilityMap', () => {
  test('Earth at 23.44° tips at 0.960 L☉ (M23 calibration)', () => {
    const m = stabilityMap(earthPreset(), { xValues: [23.44], ...ROWS });
    expect(m.columns[0].state).toBe('tip');
    expect(Math.abs(m.columns[0].tipL! - 0.96)).toBeLessThan(TOL);
    expect(m.current.frozen).toBe(false);
    expect(Math.abs(m.current.tipL! - m.columns[0].tipL!)).toBeLessThan(1e-9);
    expect(m.current.bufferPct!).toBeGreaterThan(3);
    expect(m.current.bufferPct!).toBeLessThan(4.5);
  });

  const ringed = stabilityMap(darkRing(), { xValues: [26, 32, 42], ...ROWS });

  test('dark ring: reference thresholds at 26°, 32° and 42°', () => {
    const want = [1.016, 1.009, 0.97]; // see the header
    ringed.columns.forEach((c, k) => {
      expect(c.state).toBe('tip');
      expect(Math.abs(c.tipL! - want[k])).toBeLessThan(TOL);
    });
  });

  test('dark ring: the threshold falls as the tilt rises; worst case is the lowest tilt', () => {
    const t = ringed.columns.map((c) => c.tipL!);
    expect(t[0]).toBeGreaterThan(t[1]);
    expect(t[1]).toBeGreaterThan(t[2]);
    expect(ringed.worst?.x).toBe(26);
  });

  test('current setting (32°, 1.00 L☉) is frozen with a negative buffer', () => {
    expect(ringed.current.frozen).toBe(true);
    expect(ringed.current.state).toBe('tip');
    expect(Math.abs(ringed.current.tipL! - 1.009)).toBeLessThan(TOL);
    expect(ringed.current.bufferPct!).toBeLessThan(0);
  });

  test('the threshold does not depend on the luminosity grid step beyond the bisection tolerance', () => {
    const coarse = stabilityMap(darkRing(), { xValues: [32], lumStep: 0.05, lumFrom: 0.9, lumTo: 1.1 });
    const fine = ringed.columns[1].tipL!;
    // both brackets end narrower than 0.2 % of L, so the midpoints differ by at most that
    expect(Math.abs(coarse.columns[0].tipL! - fine) / fine).toBeLessThan(0.002);
  });

  test('x axes use real parameter paths inside the slider limits', () => {
    const items = new Map<string, { min?: number; max?: number }>();
    for (const g of GROUPS) for (const it of g.items as { path?: string; min?: number; max?: number }[]) if (it.path) items.set(it.path, it);
    for (const ax of Object.values(X_AXES)) {
      const it = items.get(ax.path);
      expect(it, ax.path).toBeDefined();
      expect(ax.min).toBe(it!.min);
      expect(ax.max).toBe(it!.max);
      expect(ax.from).toBeGreaterThanOrEqual(ax.min);
      expect(ax.to).toBeLessThanOrEqual(ax.max);
    }
  });
});
