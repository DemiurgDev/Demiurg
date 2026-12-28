// src/map/bands.ts: land fraction per 2° band and ocean share on synthetic maps with known answers.
import { describe, expect, it } from 'vitest';
import { bandCount, bandLat, landFractionByBand, oceanShare } from '../src/map/bands';
import { makeGrid, rowLat, type Grid } from '../src/map/grid';

const s = (deg: number) => Math.sin((deg * Math.PI) / 180);

function map(g: Grid, isLand: (lat: number, i: number) => boolean): Int16Array {
  const e = new Int16Array(g.width * g.height);
  for (let j = 0; j < g.height; j++) for (let i = 0; i < g.width; i++) e[j * g.width + i] = isLand(rowLat(g, j), i) ? 100 : -100;
  return e;
}

describe('bands', () => {
  it('90 bands of 2°, north to south', () => {
    expect(bandCount()).toBe(90);
    expect(bandLat(0)).toBe(89);
    expect(bandLat(89)).toBe(-89);
    expect(() => bandCount(7)).toThrow(RangeError);
    expect(() => bandCount(Infinity)).toThrow(RangeError);
    expect(() => landFractionByBand(makeGrid(72, 36), new Int16Array(10), 0)).toThrow(RangeError);
    expect(() => oceanShare(makeGrid(72, 36), new Int16Array(72 * 36), NaN)).toThrow(RangeError);
  });

  it('land north of 30° N gives 1 in bands above 30° and 0 below; ocean share 0.75', () => {
    for (const h of [90, 180, 360, 720]) {
      const g = makeGrid(2 * h, h);
      const e = map(g, (lat) => lat > 30);
      const f = landFractionByBand(g, e, 0);
      for (let b = 0; b < 90; b++) expect(f[b], `h ${h} band ${b}`).toBe(b < 30 ? 1 : 0);
      expect(oceanShare(g, e, 0)).toBeCloseTo(0.75, 12);
    }
  });

  it('a land half (by longitude) gives 0.5 in every band and ocean share 0.5', () => {
    const g = makeGrid(360, 180);
    const e = map(g, (_lat, i) => i < 180);
    const f = landFractionByBand(g, e, 0);
    for (let b = 0; b < 90; b++) expect(f[b]).toBeCloseTo(0.5, 14);
    expect(oceanShare(g, e, 0)).toBeCloseTo(0.5, 14);
  });

  it('rows that straddle band boundaries (72×36, 5° rows) are split by area', () => {
    const g = makeGrid(72, 36);
    // land only in row 1 (80°..85° N), a quarter of its cells
    const e = map(g, (lat, i) => lat > 80 && lat < 85 && i % 4 === 0);
    const f = landFractionByBand(g, e, 0);
    // band 2 covers 84..86: overlap 84..85 with the row
    expect(f[2]).toBeCloseTo((0.25 * (s(85) - s(84))) / (s(86) - s(84)), 14);
    expect(f[3]).toBeCloseTo(0.25, 14); // 82..84 inside the row
    expect(f[4]).toBeCloseTo(0.25, 14); // 80..82 inside the row
    expect(f[1]).toBe(0);
    expect(f[5]).toBe(0);
    expect(oceanShare(g, e, 0)).toBeCloseTo(1 - (0.25 * (s(85) - s(80))) / 2, 14);
  });

  it('band fractions integrate to the land share; sea level decides what is land', () => {
    const g = makeGrid(144, 72);
    const e = new Int16Array(g.width * g.height);
    for (let k = 0; k < e.length; k++) e[k] = ((k * 2654435761) >>> 0) % 2000 - 1000;
    for (const sea of [-500, 0, 333.5]) {
      const f = landFractionByBand(g, e, sea);
      let land = 0;
      for (let b = 0; b < 90; b++) land += f[b] * (s(90 - 2 * b) - s(88 - 2 * b)) / 2;
      expect(land).toBeCloseTo(1 - oceanShare(g, e, sea), 12);
    }
    expect(oceanShare(g, e, 2000)).toBe(1);
    expect(oceanShare(g, e, -2000)).toBe(0);
    for (const h of [45, 100]) expect(oceanShare(makeGrid(2 * h, h), new Int16Array(2 * h * h).fill(5), 0)).toBe(0);
  });
});
