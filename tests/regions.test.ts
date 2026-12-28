// src/map/regions.ts: slugs, free indices, centroid (dateline, pole, C shape), areas, brush, fill.
import { describe, expect, it } from 'vitest';
import { capFootprint } from '../src/map/brush';
import { composeImage, drawRegions, regionLut } from '../src/map/compose';
import { cellAt, colLon, makeGrid, rowCellArea, rowLat, type Grid } from '../src/map/grid';
import { freeRegionIndex, regionDab, regionFill, regionSlug, regionStats, RegionStroker, type RegionTarget } from '../src/map/regions';

const D2R = Math.PI / 180;

function target(g: Grid, elevation = -1000): RegionTarget & { elevation: Int16Array } {
  const n = g.width * g.height;
  return { grid: g, regions: new Uint16Array(n), elevation: new Int16Array(n).fill(elevation), seaLevelM: 0 };
}

/** Sets cells (i, j) for which f(lat, lon) holds to v. */
function paint(t: RegionTarget, v: number, f: (lat: number, lon: number) => boolean): void {
  const { width: w, height: h } = t.grid;
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) if (f(rowLat(t.grid, j), colLon(t.grid, i))) t.regions[j * w + i] = v;
}

const lonDiff = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);

describe('regionSlug', () => {
  it('transliterates, strips and suffixes taken slugs', () => {
    expect(regionSlug('Großes Ödland', new Set())).toBe('grosses-oedland');
    expect(regionSlug('  Île-de-Brume!! ', new Set())).toBe('ile-de-brume');
    expect(regionSlug('???', new Set())).toBe('region');
    expect(regionSlug('Testland', new Set(['testland', 'testland-2']))).toBe('testland-3');
    const long = regionSlug('x'.repeat(100), new Set(['x'.repeat(64)]));
    expect(long.length).toBeLessThanOrEqual(64);
    expect(long.endsWith('-2')).toBe(true);
  });
});

describe('freeRegionIndex', () => {
  it('skips indices of the table and of orphan cells', () => {
    const map = new Uint16Array([0, 2, 0, 5]);
    expect(freeRegionIndex([1, 3], map)).toBe(4);
    expect(freeRegionIndex([], new Uint16Array(4))).toBe(1);
  });
});

describe('regionStats', () => {
  const g = makeGrid(360, 180);

  it('centroid of a region across the 180° seam lies on the seam', () => {
    const t = target(g);
    paint(t, 7, (lat, lon) => Math.abs(lat - 20) < 10 && lonDiff(lon, 180) < 15);
    const s = regionStats(g, t.regions).get(7)!;
    expect(Math.abs(s.latDeg - 20)).toBeLessThan(1.5);
    expect(lonDiff(s.lonDeg, 180)).toBeLessThan(1);
    expect(s.radiusDeg).toBeGreaterThan(14);
    expect(s.radiusDeg).toBeLessThan(19);
  });

  it('centroid of a polar cap is at the pole row', () => {
    const t = target(g);
    paint(t, 3, (lat) => lat < -70);
    const s = regionStats(g, t.regions).get(3)!;
    expect(s.latDeg).toBe(rowLat(g, g.height - 1));
    expect(Math.abs(s.radiusDeg - 20)).toBeLessThan(1.5);
  });

  it('centroid of a C shape snaps onto the C', () => {
    const t = target(g);
    // a ring of radius 15–20° around (0°, 0°), open to the east (lon > 0, |lat| < 5)
    paint(t, 4, (lat, lon) => {
      const d = Math.acos(Math.cos(lat * D2R) * Math.cos(lon * D2R)) / D2R;
      return d >= 15 && d <= 20 && !(lon > 0 && Math.abs(lat) < 5);
    });
    const s = regionStats(g, t.regions).get(4)!;
    expect(t.regions[cellAt(g, s.latDeg, s.lonDeg).index]).toBe(4);
    // the mean direction lies in the hole, west of the centre: the snapped cell is the nearest part of the C, on its back
    // (the inner edge is a staircase of 1° cells, so which of its cells is nearest is decided by the discretization)
    expect(Math.abs(s.latDeg)).toBeLessThan(8);
    expect(s.lonDeg).toBeLessThan(-12);
  });

  it('a ring round the planet (no mean direction) falls back to its first cell', () => {
    const t = target(g);
    paint(t, 9, (lat) => Math.abs(lat) < 2);
    const s = regionStats(g, t.regions).get(9)!;
    expect(t.regions[cellAt(g, s.latDeg, s.lonDeg).index]).toBe(9);
  });

  it('areas of painted caps sum to the painted area within 2 %', () => {
    const big = makeGrid(1440, 720);
    const t = target(big);
    const caps: [number, number, number][] = [[10, 170, 8], [-30, -175, 6], [80, 40, 12], [-5, 60, 10]];
    caps.forEach(([lat, lon, r], k) => regionDab(t, lat, lon, { value: k + 1, radiusDeg: r, landOnly: false }));
    const stats = regionStats(big, t.regions);
    let sum = 0, cells = 0;
    for (const s of stats.values()) { sum += s.areaSr; cells += s.cells; }
    const want = caps.reduce((a, [, , r]) => a + 2 * Math.PI * (1 - Math.cos(r * D2R)), 0);
    expect(Math.abs(sum / want - 1)).toBeLessThan(0.02);
    let exact = 0, nonzero = 0;
    for (let j = 0; j < big.height; j++) for (let i = 0; i < big.width; i++) if (t.regions[j * big.width + i]) { exact += rowCellArea(big, j); nonzero++; }
    expect(cells).toBe(nonzero);
    expect(Math.abs(sum - exact)).toBeLessThan(1e-9);
    for (const s of stats.values()) expect(Math.abs(s.share - s.areaSr / (4 * Math.PI))).toBeLessThan(1e-15);
  });
});

describe('region brush', () => {
  const g = makeGrid(720, 360);

  it('paints exactly the cap footprint and announces every write', () => {
    const t = target(g);
    const spans: [number, number, number][] = [];
    const n = regionDab(t, 0, 179, { value: 2, radiusDeg: 5, landOnly: false }, (j, k0, k) => spans.push([j, k0, k]));
    const foot = capFootprint(g, 0, 179, 5).reduce((a, s) => a + s.n, 0);
    expect(n).toBe(foot);
    expect(spans.reduce((a, s) => a + s[2], 0)).toBe(foot);
    expect(regionDab(t, 0, 179, { value: 2, radiusDeg: 5, landOnly: false })).toBe(0);
    expect(regionDab(t, 0, 179, { value: 0, radiusDeg: 5, landOnly: true })).toBe(foot); // erasing ignores landOnly
  });

  it('land only leaves the sea alone', () => {
    const t = target(g);
    for (let k = 0; k < t.elevation.length; k++) if (colLon(g, k % g.width) < 0) t.elevation[k] = 200;
    const s = new RegionStroker(t, { value: 5, radiusDeg: 4, landOnly: true });
    s.to(0, -20);
    s.to(0, 20);
    for (let k = 0; k < t.regions.length; k++) if (t.regions[k]) expect(t.elevation[k]).toBeGreaterThan(0);
    expect(t.regions.some((v) => v === 5)).toBe(true);
  });
});

describe('regionFill', () => {
  const g = makeGrid(360, 180);

  it('does not cross the sea when land only is on', () => {
    const t = target(g);
    // two continents separated by a sea strait at lon 0
    for (let k = 0; k < t.elevation.length; k++) {
      const lon = colLon(g, k % g.width), lat = rowLat(g, Math.floor(k / g.width));
      if (Math.abs(lat) < 40 && Math.abs(lon) > 2 && Math.abs(lon) < 60) t.elevation[k] = 300;
    }
    const r = regionFill(t, 10, 30, 1, true);
    expect(r.cells).toBeGreaterThan(0);
    for (let k = 0; k < t.regions.length; k++) if (t.regions[k] === 1) expect(colLon(g, k % g.width)).toBeGreaterThan(0);
    expect(regionFill(t, 70, 0, 2, true).cells).toBe(0); // a sea seed fills nothing
    // without the lock the fill spreads over the sea to everything unassigned
    const all = regionFill(t, 70, 0, 2, false);
    expect(all.cells).toBe(t.regions.length - r.cells);
  });

  it('wraps across the 180° seam and across a pole', () => {
    const t = target(g, 300);
    // everything is region 9 except a corridor of free cells: a meridian strip at 179.5° E going north, the polar
    // row cells at 179.5° E and 0.5° W ... only reachable across the pole, and a strip at -179.5° (across the seam)
    t.regions.fill(9);
    const free = (lat: number, lon: number) => {
      t.regions[cellAt(g, lat, lon).index] = 0;
    };
    for (let lat = 60.5; lat < 90; lat++) free(lat, 179.5); // up to the pole at 179.5° E
    for (let lat = 60.5; lat < 90; lat++) free(lat, -0.5); // down from the pole at 0.5° W (half a turn round)
    free(60.5, -179.5); // across the seam from the first strip
    const r = regionFill(t, 70.5, 179.5, 4, true);
    expect(r.cells).toBe(30 + 30 + 1);
    expect(t.regions[cellAt(g, 70.5, -0.5).index]).toBe(4);
    expect(t.regions[cellAt(g, 60.5, -179.5).index]).toBe(4);
    expect(r.rows).toEqual([0, 30]);
  });
});

describe('region drawing (compose.ts)', () => {
  const g = makeGrid(72, 36);
  const style = (table: { index: number; color: string }[]) => ({ lut: regionLut(table), tint: 0.5, border: [1, 2, 3] as const });
  const isBorder = (out: Uint8Array, k: number) => out[4 * k] === 1 && out[4 * k + 1] === 2 && out[4 * k + 2] === 3;

  it('one-cell borders between regions, tint inside, borders across the seam only where the index changes', () => {
    const t = target(g);
    // region 1 west half, region 2 east half of a band; the seam joins 2 (east end) and 1 (west end)
    paint(t, 1, (lat, lon) => Math.abs(lat) < 20 && lon < 0);
    paint(t, 2, (lat, lon) => Math.abs(lat) < 20 && lon > 0);
    const out = new Uint8Array(g.width * g.height * 4).fill(100);
    drawRegions(g, t.regions, style([{ index: 1, color: '#ff0000' }, { index: 2, color: '#0000ff' }]), out, 0, g.height);
    const j = cellAt(g, 0.5, 0).j, w = g.width;
    const borderCols = [];
    for (let i = 0; i < w; i++) if (isBorder(out, j * w + i)) borderCols.push(i);
    // inside the band: region 2's first column at 0° and its last column at the seam
    expect(borderCols).toEqual([w / 2, w - 1]);
    const inside = cellAt(g, 0.5, -90).index;
    expect([out[4 * inside], out[4 * inside + 1], out[4 * inside + 2]]).toEqual([178, 50, 50]);
    // an orphan index: border, no tint
    const out2 = new Uint8Array(out.length).fill(100);
    drawRegions(g, t.regions, style([]), out2, 0, g.height);
    expect([out2[4 * inside], out2[4 * inside + 1]]).toEqual([100, 100]);
  });

  it('with borderLight the border is light on dark pixels and dark on pale ones', () => {
    const t = target(g);
    paint(t, 1, (lat) => lat > 60);
    const st = { ...style([]), borderLight: [250, 251, 252] as const };
    const k = 4 * cellAt(g, 60.5, 0).index; // southern edge of the cap: a border cell
    const dark = new Uint8Array(g.width * g.height * 4).fill(20);
    drawRegions(g, t.regions, st, dark, 0, g.height);
    expect([dark[k], dark[k + 1], dark[k + 2]]).toEqual([250, 251, 252]);
    const pale = new Uint8Array(g.width * g.height * 4).fill(235);
    drawRegions(g, t.regions, st, pale, 0, g.height);
    expect([pale[k], pale[k + 1], pale[k + 2]]).toEqual([1, 2, 3]);
  });

  it('composeRows draws regions only when both source and style carry them', () => {
    const t = target(g);
    paint(t, 1, (lat) => lat > 60);
    const ramp = { lut: [10, 20, 30], n: 1, lo: 0, hi: 1 };
    const opts = { palette: { ocean: ramp, land: ramp } };
    const plain = composeImage({ grid: g, elevation: t.elevation, seaLevelM: 0 }, opts).data;
    const withRegions = composeImage({ grid: g, elevation: t.elevation, seaLevelM: 0, regions: t.regions }, { ...opts, regions: style([{ index: 1, color: '#ffffff' }]) }).data;
    expect(plain.some((v, k) => v !== withRegions[k])).toBe(true);
    const south = 4 * cellAt(g, -40, 0).index;
    expect(withRegions[south]).toBe(plain[south]);
  });
});
