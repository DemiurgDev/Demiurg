// src/map/noise.ts: random terrain with a wanted ocean share (docs/milestones/M17.md).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { oceanShare } from '../src/map/bands';
import { makeGrid } from '../src/map/grid';
import { elevationForOcean, noiseRows, randomElevation } from '../src/map/noise';
import { earthPreset } from '../src/model/params';
import { createWorld, worldInputHash } from '../src/world';

describe('random terrain', () => {
  it('seed 1, target 70 % on the normal grid: within 1 %, and the same world hash twice', () => {
    const g = makeGrid(1440, 720);
    const make = () => {
      const doc = createWorld({ params: earthPreset(), height: 720 });
      doc.elevation = randomElevation(g, 1, 0.7);
      return doc;
    };
    const a = make(), b = make();
    expect(Math.abs(oceanShare(g, a.elevation, 0) - 0.7)).toBeLessThan(0.01);
    expect(worldInputHash(a)).toBe(worldInputHash(b));
  });

  it('meets every target within 0.5 % and orders the oceans: a cell that is sea at 40 % is sea at 70 %', () => {
    const g = makeGrid(360, 180);
    for (const seed of [0, 1, 2, 77, 123456789])
      for (const share of [0.05, 0.4, 0.7, 0.95]) expect(Math.abs(oceanShare(g, randomElevation(g, seed, share), 0) - share), `${seed} ${share}`).toBeLessThan(0.005);
    const a = randomElevation(g, 1, 0.4), b = randomElevation(g, 1, 0.7);
    expect(a.every((z, k) => z > 0 || b[k] <= 0)).toBe(true);
  });

  it('the ends of the range: 0 is all land, 1 is all sea, anything else is refused', () => {
    const g = makeGrid(180, 90);
    expect(oceanShare(g, randomElevation(g, 3, 0), 0)).toBeCloseTo(0, 12);
    expect(oceanShare(g, randomElevation(g, 3, 1), 0)).toBeCloseTo(1, 12);
    for (const bad of [-0.1, 1.1, NaN]) expect(() => randomElevation(g, 1, bad)).toThrow(RangeError);
  });

  it('another seed is another world, and slices of rows give the same noise as one pass', () => {
    const g = makeGrid(180, 90);
    const whole = new Uint16Array(180 * 90), parts = new Uint16Array(180 * 90);
    noiseRows(g, 5, whole, 0, 90);
    for (let j = 0; j < 90; j += 7) noiseRows(g, 5, parts, j, Math.min(90, j + 7));
    expect(parts).toEqual(whole);
    expect(elevationForOcean(g, whole, 0.6)).toEqual(randomElevation(g, 5, 0.6));
    expect(randomElevation(g, 6, 0.6)).not.toEqual(randomElevation(g, 5, 0.6));
  });

  it('is seamless at 180° and stays within plausible heights', () => {
    const g = makeGrid(1440, 720), e = randomElevation(g, 1, 0.7);
    let jump = 0, inner = 0, lo = 0, hi = 0;
    for (let j = 0; j < 720; j++) {
      jump += Math.abs(e[j * 1440] - e[j * 1440 + 1439]);
      inner += Math.abs(e[j * 1440 + 700] - e[j * 1440 + 701]);
    }
    for (const z of e) [lo, hi] = [Math.min(lo, z), Math.max(hi, z)];
    expect(jump).toBeLessThan(2 * inner);
    expect([lo, hi]).toEqual([-6000, 6500]);
  });
});

it('the example Earth of the app is the Earth fixture, byte for byte', () => {
  const read = (f: string) => readFileSync(new URL(f, import.meta.url));
  expect(read('../config/example-earth.world').equals(read('./fixtures/earth.world'))).toBe(true);
});
