// src/map/brush.ts: cap area, poles, dateline, strokes, smoothing, speed.
import { describe, expect, it } from 'vitest';
import { arcDeg, capFootprint, dab, paintStroke, slerpLatLon, Stroker, type Brush, type PaintTarget } from '../src/map/brush';
import { makeGrid, rowCellArea, type Grid } from '../src/map/grid';

function target(g: Grid, fill = -1000): PaintTarget {
  return { grid: g, elevation: new Int16Array(g.width * g.height).fill(fill), seaLevelM: 0 };
}

function landArea(t: PaintTarget): number {
  const { width: w, height: h } = t.grid;
  let a = 0;
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) if (t.elevation[j * w + i] > t.seaLevelM) a += rowCellArea(t.grid, j);
  return a;
}

/** Deterministic pseudo-random terrain (xorshift). */
function noise(g: Grid, seed = 7): Int16Array {
  let s = seed >>> 0 || 1;
  const e = new Int16Array(g.width * g.height);
  for (let k = 0; k < e.length; k++) {
    s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0;
    e[k] = (s % 6000) - 3000;
  }
  return e;
}

/** Column roll: out[j][(i + s) mod w] = a[j][i]. */
function roll(g: Grid, a: Int16Array, s: number): Int16Array {
  const out = new Int16Array(a.length), w = g.width;
  for (let j = 0; j < g.height; j++) for (let i = 0; i < w; i++) out[j * w + (((i + s) % w) + w) % w] = a[j * w + i];
  return out;
}

describe('brush', () => {
  const g = makeGrid(1440, 720);

  it('painted cap area matches 2π(1 − cos ρ) within 2 % at latitude 0, 60 and 89.9', () => {
    // radii from 20 cells up (smaller caps carry the pixel-count error, see the brush header);
    // centres on, between and off the cell centres
    for (const rho of [5, 10, 20])
      for (const lat of [0, 60, 89.9])
        for (const [dLat, lon] of [[0, 33.3], [0.125, 0], [0.07, -179.96], [-0.11, 90.125]]) {
          const t = target(g);
          dab(t, Math.min(90, lat + dLat), lon, { op: 'land', radiusDeg: rho });
          const want = 2 * Math.PI * (1 - Math.cos((rho * Math.PI) / 180));
          expect(Math.abs(landArea(t) / want - 1), `rho ${rho} lat ${lat + dLat} lon ${lon}`).toBeLessThan(0.02);
        }
    expect(() => dab(target(g), 0, 0, { op: 'land', radiusDeg: 0 })).toThrow(RangeError);
    expect(() => dab(target(g), 0, 0, { op: 'land', radiusDeg: 91 })).toThrow(RangeError);
    expect(() => dab(target(g), 95, 0, { op: 'land', radiusDeg: 3 })).toThrow(RangeError);
    expect(() => dab(target(g), NaN, 0, { op: 'land', radiusDeg: 3 })).toThrow(RangeError);
    expect(() => dab(target(g), 0, 0, { op: 'raise', radiusDeg: 3, strength: NaN })).toThrow(RangeError);
    expect(() => dab(target(g), 0, 0, { op: 'foo' as 'raise', radiusDeg: 3 })).toThrow(RangeError);
    expect(() => dab({ ...target(g), elevation: new Int16Array(10) }, 0, 0, { op: 'raise', radiusDeg: 3 })).toThrow(RangeError);
    expect(() => dab({ ...target(g), seaLevelM: NaN }, 0, 0, { op: 'raise', radiusDeg: 3 })).toThrow(RangeError);
    expect(() => dab(target({ width: 100, height: 30 }), 0, 0, { op: 'raise', radiusDeg: 3 })).toThrow(RangeError);
    // stroke points are checked like dab centres; a huge longitude wraps instead of looping forever
    const st = new Stroker(target(g), { op: 'land', radiusDeg: 3 });
    st.to(0, 0);
    expect(() => st.to(NaN, 10)).toThrow(RangeError);
    expect(() => st.to(95, 0)).toThrow(RangeError);
    expect(() => st.to(0, Infinity)).toThrow(RangeError);
    const far = makeGrid(360, 180);
    const a1 = target(far), a2 = target(far);
    dab(a1, 0, 0.5 + 360 * 1e12, { op: 'land', radiusDeg: 3 });
    dab(a2, 0, 0.5, { op: 'land', radiusDeg: 3 });
    expect(a1.elevation).toEqual(a2.elevation);
    expect(dab(target(far), 0, 1e20, { op: 'land', radiusDeg: 3 })).toBeGreaterThan(0);
  });

  it('a cap containing a pole takes whole rows; a dab at the pole itself is a round cap', () => {
    const spans = capFootprint(g, 89.9, 0, 5);
    expect(spans[0]).toEqual({ j: 0, k0: 0, n: g.width });
    const full = spans.filter((s) => s.n === g.width).map((s) => s.j);
    // rows whose centre is within 5° − 0.1° of the pole are whole rows
    expect(full.length).toBeGreaterThanOrEqual(Math.floor(((5 - 0.1) * 720) / 180) - 1);
    const t = target(g);
    dab(t, 90, 0, { op: 'land', radiusDeg: 5 });
    const want = 2 * Math.PI * (1 - Math.cos((5 * Math.PI) / 180));
    expect(Math.abs(landArea(t) / want - 1)).toBeLessThan(0.02);
    for (const s of capFootprint(g, 90, 0, 5)) expect(s.n).toBe(g.width);
    // south pole is the mirror image
    const ts = target(g);
    dab(ts, -90, 0, { op: 'land', radiusDeg: 5 });
    expect(landArea(ts)).toBeCloseTo(landArea(t), 12);
  });

  it('a dab across the dateline equals the shifted dab (land, raise, smooth)', () => {
    const base = noise(g);
    const brushes: Brush[] = [
      { op: 'land', radiusDeg: 5 },
      { op: 'ocean', radiusDeg: 5 },
      { op: 'raise', radiusDeg: 5, amountM: 500, hardness: 0.2 },
      { op: 'lower', radiusDeg: 7, amountM: 300, strength: 0.5 },
      { op: 'smooth', radiusDeg: 5, strength: 0.8 },
    ];
    for (const b of brushes)
      for (const lat of [30, -70, 88]) {
        // centre at 179° (cap straddles the seam) and at 89° (90° = 360 columns further west)
        const a: PaintTarget = { grid: g, elevation: base.slice(), seaLevelM: 0 };
        dab(a, lat, 179, b);
        const s: PaintTarget = { grid: g, elevation: roll(g, base, -360), seaLevelM: 0 };
        dab(s, lat, 89, b);
        expect(roll(g, s.elevation, 360), `${b.op} lat ${lat}`).toEqual(a.elevation);
        expect(a.elevation).not.toEqual(base);
      }
    // the seam spans wrap: the 179° cap reaches columns on both sides of the seam
    const sp = capFootprint(g, 0, 179, 5).find((x) => x.j === 359)!;
    expect(sp.k0 + sp.n).toBeGreaterThan(g.width);
  });

  it('land and ocean only flip cells of the other kind', () => {
    const t = target(makeGrid(360, 180), 0);
    t.elevation.set([500, -500, 0], 90 * 360 + 180);
    dab(t, 0, 0.5, { op: 'land', radiusDeg: 3, landM: 50 });
    expect(Array.from(t.elevation.subarray(90 * 360 + 180, 90 * 360 + 183))).toEqual([500, 50, 50]);
    dab(t, 0, 0.5, { op: 'ocean', radiusDeg: 3, oceanM: 80 });
    expect(Array.from(t.elevation.subarray(90 * 360 + 180, 90 * 360 + 183))).toEqual([-80, -80, -80]);
    // a fractional sea level still yields land above and ocean below it
    const f = { ...target(makeGrid(360, 180), 0), seaLevelM: 10.5 };
    dab(f, 0, 0, { op: 'land', radiusDeg: 1, landM: 0 });
    expect(f.elevation[90 * 360 + 180]).toBeGreaterThan(10.5);
  });

  it('land and ocean leave the map alone when no Int16 value lies across the sea level', () => {
    const g2 = makeGrid(360, 180);
    const hi = { ...target(g2, -1000), seaLevelM: 32767 };
    expect(dab(hi, 0, 0, { op: 'land', radiusDeg: 3 })).toBe(0);
    expect(hi.elevation.every((v) => v === -1000)).toBe(true);
    const lo = { ...target(g2, 1000), seaLevelM: -40000 };
    expect(dab(lo, 0, 0, { op: 'ocean', radiusDeg: 3 })).toBe(0);
  });

  it('a stroke between antipodes follows one great circle with even spacing', () => {
    for (const [a, b] of [[[0, 0], [0, 180]], [[30, 0], [-30, 180]], [[12.3, -77], [-12.3, 103]], [[90, 0], [-90, 0]]] as const) {
      let prev = slerpLatLon(a, b, 0);
      expect(arcDeg(prev, a)).toBeLessThan(1e-6);
      for (let k = 1; k <= 8; k++) {
        const p = slerpLatLon(a, b, k / 8);
        expect(arcDeg(prev, p), `${a} -> ${b} step ${k}`).toBeCloseTo(22.5, 6);
        expect(arcDeg(a, p)).toBeCloseTo(22.5 * k, 6);
        prev = p;
      }
      expect(arcDeg(prev, b)).toBeLessThan(1e-6);
    }
  });

  it('raise follows the fall-off and clamps to Int16', () => {
    const g2 = makeGrid(360, 180);
    const t = target(g2, 0);
    dab(t, 0.5, 0.5, { op: 'raise', radiusDeg: 10, amountM: 1000, hardness: 0 });
    const c = 89 * 360 + 180;
    expect(t.elevation[c]).toBeGreaterThan(990);
    expect(t.elevation[c + 5]).toBeGreaterThan(t.elevation[c + 8]);
    expect(t.elevation[c + 11]).toBe(0);
    const h = target(g2, 32000);
    dab(h, 0, 0, { op: 'raise', radiusDeg: 3, amountM: 5000 });
    expect(Math.max(...h.elevation)).toBe(32767);
  });

  it('smooth with metric weights: a constant field stays, a spike flattens, the pole row is one cell', () => {
    const g2 = makeGrid(360, 180);
    const flat = target(g2, 1234);
    dab(flat, 0, 0, { op: 'smooth', radiusDeg: 10 });
    dab(flat, 90, 0, { op: 'smooth', radiusDeg: 10 });
    expect(flat.elevation.every((v) => v === 1234)).toBe(true);
    const sp = target(g2, 0);
    sp.elevation[90 * 360 + 180] = 9000;
    dab(sp, -0.5, 0.5, { op: 'smooth', radiusDeg: 3 });
    expect(sp.elevation[90 * 360 + 180]).toBe(1000); // 3×3 mean of one spike, near-equal areas at the equator
    // pole: a north pole row with one high cell becomes uniform (one cell), pulled toward row 1
    const p = target(g2, 0);
    p.elevation[17] = 3600;
    dab(p, 90, 0, { op: 'smooth', radiusDeg: 3 });
    const row0 = Array.from(p.elevation.subarray(0, 360));
    expect(new Set(row0).size).toBe(1);
    expect(row0[0]).toBeGreaterThan(0);
    expect(row0[0]).toBeLessThan(10); // row mean 10, partly blended with the zero ring
    // the pole row is one cell: uniform at factor 1 (pole inside the hard core, strength 1) ...
    for (const lat of [90, 87.6, -88]) {
      const q = target(g2, 0);
      q.elevation[17] = 3600;
      q.elevation[179 * 360 + 40] = -3600;
      dab(q, lat, 10, { op: 'smooth', radiusDeg: 5 });
      const j = lat > 0 ? 0 : 179;
      const row = new Set(q.elevation.subarray(j * 360, (j + 1) * 360));
      expect(row.size, `lat ${lat}`).toBe(1);
      expect(Math.abs([...row][0])).toBeLessThanOrEqual(10);
    }
    // ... and below it every cell moves by the same factor: strength 0.5 halves the spread
    const half = target(g2, 0);
    half.elevation[17] = 3600;
    dab(half, 90, 0, { op: 'smooth', radiusDeg: 5, strength: 0.5 });
    const r0 = Array.from(half.elevation.subarray(0, 360));
    expect(Math.max(...r0) - Math.min(...r0)).toBeGreaterThanOrEqual(1798);
    expect(Math.max(...r0) - Math.min(...r0)).toBeLessThanOrEqual(1801);
    // continuous where the pole enters the cap: just inside changes the row only slightly
    const edge = target(g2, 0);
    for (let i = 0; i < 360; i++) edge.elevation[i] = i * 10;
    dab(edge, 85.01, 0, { op: 'smooth', radiusDeg: 5 });
    for (let i = 0; i < 360; i++) expect(Math.abs(edge.elevation[i] - i * 10)).toBeLessThanOrEqual(1);
    // a cap that holds the pole but no row-0 centre still smooths the polar cell
    const coarse = target(makeGrid(72, 36), 0);
    coarse.elevation[3] = 720;
    expect(dab(coarse, 90, 0, { op: 'smooth', radiusDeg: 2 })).toBeGreaterThan(0);
    // a cap that reaches the pole row but not the pole leaves the row alone, and so does strength 0
    const ramp = target(g2, 0);
    for (let i = 0; i < 360; i++) ramp.elevation[i] = i;
    const before = ramp.elevation.slice(0, 360);
    expect(capFootprint(g2, 86, 0, 3.8).some((x) => x.j === 0)).toBe(true);
    dab(ramp, 86, 0, { op: 'smooth', radiusDeg: 3.8 });
    expect(ramp.elevation.slice(0, 360)).toEqual(before);
    expect(dab(ramp, 90, 0, { op: 'smooth', radiusDeg: 3, strength: 0 })).toBe(0);
    expect(dab(ramp, 0, 0, { op: 'smooth', radiusDeg: 90, strength: 0 })).toBe(0);
  });

  it('strokes place a dab every ρ/3 along the great circle, carrying over between segments', () => {
    const t = target(makeGrid(360, 180));
    const s = new Stroker(t, { op: 'land', radiusDeg: 3 });
    s.to(0, 0);
    s.to(0, 10);
    expect(s.dabs).toBe(11);
    s.to(0, 10.5);
    expect(s.dabs).toBe(11);
    s.to(0, 11);
    expect(s.dabs).toBe(12);
    // a stroke over the pole follows the great circle, not the map
    const p = target(makeGrid(360, 180));
    paintStroke(p, [[80, 0], [80, 180]], { op: 'land', radiusDeg: 1 });
    expect(p.elevation[0 * 360 + 180]).toBeGreaterThan(0); // row 0 near lon 0 was crossed
    expect(p.elevation[10 * 360 + 270]).toBeLessThan(0); // lon 90 at 80° N was not
  });

  it('a 5° stamp takes under 5 ms on the default 1440×720 grid', () => {
    const t: PaintTarget = { grid: g, elevation: noise(g), seaLevelM: 0 };
    for (const op of ['raise', 'smooth', 'land'] as const) {
      const b: Brush = { op, radiusDeg: 5 };
      for (let k = 0; k < 10; k++) dab(t, 40, k, b);
      const times: number[] = [];
      for (let k = 0; k < 21; k++) {
        const t0 = performance.now();
        dab(t, 40 + k / 10, k * 3, b);
        times.push(performance.now() - t0);
      }
      times.sort((a, b2) => a - b2);
      expect(times[10], op).toBeLessThan(5);
    }
  });
});
