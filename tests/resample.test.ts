// refineWorld (src/map/resample.ts) on synthetic worlds: hand-computed heights, the date line and the poles, coasts,
// regions across both, composition of factors, bad row counts. The Earth fixture is in resample-earth.test.ts.
import { describe, expect, it } from 'vitest';
import { cellIndex, makeGrid, refineFactor, refineWorld, regionStats, rowLandFractions } from '../src/map';
import { createWorld, encodeWorld, decodeWorld, type WorldDoc } from '../src/world';
import { noiseTerrain } from '../scripts/lib/terrain';

/** Noise terrain with one region across the 180° seam (index 3) and one over the north pole (index 700). */
function world(height = 90): WorldDoc {
  const d = createWorld({ height, seaLevelM: 40 });
  noiseTerrain(d, 5);
  const w = d.width, near = Math.round(w / 12);
  for (let j = 0; j < height; j++) for (let i = 0; i < w; i++) {
    if (j < height / 15) d.regionMap[j * w + i] = 700;
    else if (Math.abs(j - height / 2) < height / 9 && (i < near || i >= w - near)) d.regionMap[j * w + i] = 3;
  }
  d.regions = [{ index: 3, id: 'seam', name: 'Seam', color: '#aa3300' }, { index: 700, id: 'polar', name: 'Polar', color: '#0033aa', kind: 'ice' }];
  d.retiredRegionIds = ['gone', 'polar-2'];
  d.cache = { inputHash: 'x' };
  return d;
}

describe('refineWorld', () => {
  it('interpolates bilinearly between cell centres: weights 9/16, 3/16, 3/16, 1/16 at factor 2', () => {
    const d = createWorld({ height: 4, fill: 160, seaLevelM: 0 }), g = makeGrid(8, 4);
    d.elevation[cellIndex(g, 3, 1)] = 1760;
    const f = refineWorld(d, 8), at = (i: number, j: number) => f.elevation[j * 16 + i];
    // cell (3, 1) splits into columns 6, 7 and rows 2, 3; the bump of 1600 above 160 fades by those weights
    expect([at(6, 2), at(7, 3)]).toEqual([1060, 1060]);
    expect([at(5, 2), at(8, 3), at(6, 1), at(7, 4)]).toEqual([460, 460, 460, 460]);
    expect([at(5, 1), at(8, 4)]).toEqual([260, 260]);
    expect([at(4, 2), at(9, 2), at(6, 0)]).toEqual([160, 160, 160]);
  });

  it('wraps at the date line and reaches across a pole to the same row half a turn round', () => {
    const d = createWorld({ height: 4, fill: 160, seaLevelM: 0 }), g = makeGrid(8, 4);
    d.elevation[cellIndex(g, 0, 2)] = 1760; // at the seam
    d.elevation[cellIndex(g, 1, 0)] = 1760; // at the north pole
    const f = refineWorld(d, 8), at = (i: number, j: number) => f.elevation[j * 16 + i];
    expect(at(15, 4)).toBe(460); // easternmost column, beside column 0
    expect([at(2, 0), at(3, 1)]).toEqual([1060, 1060]); // the bump itself
    expect([at(10, 0), at(11, 0), at(10, 1)]).toEqual([460, 460, 160]); // column 1 + 4, across the pole
  });

  it('has no step along the date line: the seam columns differ no more than others do', () => {
    const d = world(), f = refineWorld(d, 180), w = f.width;
    const jump = (e: Int16Array, wd: number, h: number, i: number) => {
      let s = 0;
      for (let j = 0; j < h; j++) s += Math.abs(e[j * wd + i] - e[j * wd + ((i + 1) % wd)]);
      return s / h;
    };
    // fine columns 1|2, 3|4, ... lie between two coarse cells, like the seam w−1|0
    const between = Array.from({ length: w / 2 - 1 }, (_, k) => jump(f.elevation, w, 180, 2 * k + 1));
    expect(jump(f.elevation, w, 180, w - 1)).toBeLessThan(Math.max(...between));
    expect(jump(f.elevation, w, 180, w - 1)).toBeLessThan(0.75 * jump(d.elevation, d.width, 90, d.width - 1));
  });

  it('keeps every cell on its side of the sea level: one-cell islands and lakes survive, land shares are equal', () => {
    const d = createWorld({ height: 6, fill: -3800, seaLevelM: 12.5 }), g = makeGrid(12, 6);
    d.elevation[cellIndex(g, 5, 2)] = 13;
    d.elevation[cellIndex(g, 0, 5)] = 5000;
    for (const rows of [12, 18, 24]) {
      const f = refineWorld(d, rows), n = rows / 6;
      for (let j = 0; j < rows; j++) for (let i = 0; i < 2 * rows; i++) {
        const parent = d.elevation[cellIndex(g, Math.floor(i / n), Math.floor(j / n))];
        expect(f.elevation[j * 2 * rows + i] > 12.5).toBe(parent > 12.5);
      }
    }
    const a = world(), fa = rowLandFractions(makeGrid(180, 90), a.elevation, 40), b = refineWorld(a, 180);
    const fb = rowLandFractions(makeGrid(360, 180), b.elevation, 40);
    expect(Array.from(fb)).toEqual(Array.from({ length: 180 }, (_, j) => fa[j >> 1]));
  });

  it('refining twice by 2 equals refining once by 4', () => {
    const d = world(), twice = refineWorld(refineWorld(d, 180), 360), once = refineWorld(d, 360);
    expect(twice.elevation).toEqual(once.elevation);
    expect(twice.regionMap).toEqual(once.regionMap);
    expect([once.width, once.height]).toEqual([720, 360]);
  });

  it('regions keep area, place, ids, table and retired ids; the climate cache goes; the source stays as it was', () => {
    const d = world(), before = encodeWorld(d), f = refineWorld(d, 270);
    expect(encodeWorld(d)).toEqual(before);
    const a = regionStats(makeGrid(d.width, d.height), d.regionMap), b = regionStats(makeGrid(f.width, f.height), f.regionMap);
    expect([...b.keys()].sort()).toEqual([...a.keys()].sort());
    for (const [v, s] of a) {
      expect(b.get(v)!.areaSr / s.areaSr).toBeCloseTo(1, 9);
      expect(b.get(v)!.cells).toBe(9 * s.cells);
    }
    expect(Math.abs(b.get(3)!.lonDeg)).toBeGreaterThan(178);
    expect(b.get(700)!.latDeg).toBeGreaterThan(88);
    expect(f.regions).toEqual(d.regions);
    expect(f.retiredRegionIds).toEqual(d.retiredRegionIds);
    expect(f.params).toEqual(d.params);
    expect(f.seaLevelM).toBe(40);
    expect(f.cache).toBeUndefined();
    expect(decodeWorld(encodeWorld(f)).doc.regions).toEqual(d.regions);
  });

  it('refuses a row count that is no whole multiple, the same size, or a grid beyond the limit', () => {
    expect([refineFactor(720, 1440), refineFactor(180, 1440), refineFactor(720, 720), refineFactor(720, 1000), refineFactor(1440, 720), refineFactor(1440, 5760)]).toEqual([2, 8, 0, 0, 0, 0]);
    const d = createWorld({ height: 4 });
    for (const rows of [4, 6, 2, 0, NaN, 4324]) expect(() => refineWorld(d, rows)).toThrow(RangeError);
  });
});
