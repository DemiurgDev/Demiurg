// Tipping-threshold map: the fallback when the monotonicity assumption fails. The climate run is replaced by a
// fake global mean that depends only on the luminosity, with a warm island below a frozen band, so the test is
// fast and the fallback path is exercised on purpose (the real model is monotone, see stability-rules.test.ts).
import { describe, expect, test, vi } from 'vitest';
import type { Params } from '../src/model/params';

let fake: (L: number) => number = () => 15;
vi.mock('../src/model/margin', () => ({ SNOWBALL_C: -10, globalWarmStart: (p: Params) => fake(p.sun.luminosity) }));

const { stabilityMap } = await import('../src/model/stability');
const { ringPreset } = await import('../src/presets/demo');

const world = () => {
  const p = ringPreset();
  p.sun.luminosity = 1;
  return p;
};

describe('stabilityMap fallback', () => {
  test('monotone fake: rows below the confirmed frozen cells are filled without runs', () => {
    fake = (L) => (L >= 1.01 ? 10 : -40);
    const m = stabilityMap(world(), { xValues: [30] });
    expect(m.columns[0].monotone).toBe(true);
    expect(m.globalC[0].filter((g) => g === null).length).toBeGreaterThan(0);
    expect(Math.abs(m.columns[0].tipL! - 1.01)).toBeLessThan(0.003);
  });

  test('warm cell directly below the highest frozen one: full evaluation, flagged', () => {
    fake = (L) => (L >= 1.01 || L < 0.99 ? 10 : -40); // frozen only at 1.000
    const m = stabilityMap(world(), { xValues: [30] });
    const c = m.columns[0];
    expect(c.monotone).toBe(false);
    expect(m.globalC[0].every((g) => g !== null)).toBe(true);
    expect(Math.abs(c.tipL! - 1.01)).toBeLessThan(0.003);
  });

  test('warm island at the bottom of the rows: caught by the bottom probe, full evaluation, flagged', () => {
    fake = (L) => (L >= 1.03 || L < 0.96 ? 10 : -40); // frozen 0.975..1.025, warm below 0.96
    const m = stabilityMap(world(), { xValues: [30] });
    const c = m.columns[0];
    expect(c.monotone).toBe(false);
    expect(m.globalC[0].every((g) => g !== null)).toBe(true);
    const bottom = m.lums.findIndex((L) => L < 0.96);
    expect(m.frozen[0][bottom]).toBe(false);
    expect(Math.abs(c.tipL! - 1.03)).toBeLessThan(0.003);
  });
});
