// src/map/grid.ts: conventions, area weights, lookups.
import { describe, expect, it } from 'vitest';
import {
  cellAt, cellIndex, cellVector, colLon, gridProblem, latLonToVector, makeGrid, rowCellAreas, rowLat, rowWeights,
} from '../src/map/grid';

describe('grid', () => {
  it('cell areas sum to 4 pi within 1e-6 (several sizes)', () => {
    for (const h of [2, 3, 36, 180, 720, 4320]) {
      const g = makeGrid(2 * h, h);
      const a = rowCellAreas(g);
      const sum = a.reduce((s, x) => s + x, 0) * g.width;
      expect(Math.abs(sum - 4 * Math.PI), `height ${h}`).toBeLessThan(1e-6);
      expect(rowWeights(g).reduce((s, x) => s + x, 0) * g.width).toBeCloseTo(1, 9);
      // symmetric about the equator, largest at the equator
      expect(a[0]).toBeCloseTo(a[h - 1], 12);
      expect(a[Math.floor(h / 2)]).toBeGreaterThanOrEqual(a[0]);
    }
  });

  it('row 0 is north, column 0 starts at -180', () => {
    const g = makeGrid(72, 36);
    expect(rowLat(g, 0)).toBeCloseTo(87.5, 12);
    expect(rowLat(g, 35)).toBeCloseTo(-87.5, 12);
    expect(colLon(g, 0)).toBeCloseTo(-177.5, 12);
    expect(colLon(g, 71)).toBeCloseTo(177.5, 12);
    expect(cellIndex(g, 3, 2)).toBe(2 * 72 + 3);
  });

  it('cellAt inverts the cell centres, wraps longitude and clamps the poles', () => {
    const g = makeGrid(360, 180);
    for (let j = 0; j < 180; j += 7)
      for (let i = 0; i < 360; i += 11) expect(cellAt(g, rowLat(g, j), colLon(g, i))).toEqual({ i, j, index: j * 360 + i });
    expect(cellAt(g, 0.5, 180).i).toBe(0);
    expect(cellAt(g, 0.5, -180).i).toBe(0);
    expect(cellAt(g, 0.5, 539.5).i).toBe(359);
    expect(cellAt(g, 0.5, -0.5).i).toBe(179);
    expect(cellAt(g, 90, 0).j).toBe(0);
    expect(cellAt(g, -90, 0).j).toBe(179);
    expect(cellAt(g, 120, 0).j).toBe(0);
  });

  it('unit vectors: y up, lon 0 is +x, lon +90 is -z, length 1', () => {
    const near = (v: number[], w: number[]) => v.forEach((x, k) => expect(x).toBeCloseTo(w[k], 12));
    near(latLonToVector(0, 0), [1, 0, 0]);
    near(latLonToVector(90, 0), [0, 1, 0]);
    near(latLonToVector(0, 90), [0, 0, -1]);
    const g = makeGrid(72, 36);
    for (let j = 0; j < 36; j += 5)
      for (let i = 0; i < 72; i += 7) expect(Math.hypot(...cellVector(g, i, j))).toBeCloseTo(1, 12);
  });

  it('only width = 2 * height within limits is a valid grid', () => {
    expect(gridProblem(72, 36)).toBeNull();
    expect(gridProblem(4, 2)).toBeNull();
    expect(gridProblem(73, 36)).toMatch(/twice/);
    expect(gridProblem(2, 1)).toMatch(/between/);
    expect(gridProblem(17280, 8640)).toMatch(/between/);
    expect(gridProblem(7.5, 3.75)).toMatch(/integers/);
    expect(() => makeGrid(10, 4)).toThrow(RangeError);
  });
});
