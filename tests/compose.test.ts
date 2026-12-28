// src/map/compose: hash snapshot on the v1 fixture, tint and hillshade rules, seam and pole symmetry, dirty rows,
// display resampling.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  EARTH_RADIUS_M, SHADE_MAX, planetRadiusM, SHADE_MIN, affectedRows, composeImage, composeRows, displayHeight, displayRowsFor,
  makeGrid, resampleElevation, type ComposeOptions, type ComposeSource,
} from '../src/map';
import { terrainPalette } from '../src/ui/colors';
import { decodeWorld, fnv1a64 } from '../src/world';

const FIXTURE = new URL('./fixtures/v1-mini.world', import.meta.url);
const palette = terrainPalette();
const opts: ComposeOptions = { palette };
const px = (d: Uint8Array, k: number) => [d[4 * k], d[4 * k + 1], d[4 * k + 2], d[4 * k + 3]];
const lut = (r: { lut: ArrayLike<number> }, i: number) => [r.lut[3 * i], r.lut[3 * i + 1], r.lut[3 * i + 2], 255];

/** Elevation field from a function of latitude and longitude (degrees) on an h-row grid. */
function field(h: number, f: (lat: number, lon: number) => number): ComposeSource {
  const grid = makeGrid(2 * h, h), e = new Int16Array(2 * h * h);
  for (let j = 0; j < h; j++) for (let i = 0; i < 2 * h; i++) e[j * 2 * h + i] = Math.round(f(90 - (j + 0.5) * (180 / h), -180 + (i + 0.5) * (180 / h)));
  return { grid, elevation: e, seaLevelM: 0 };
}

describe('compositor', () => {
  it('fixture: hash snapshot of the RGBA image (pins palette, tint and hillshade)', () => {
    const { doc } = decodeWorld(new Uint8Array(readFileSync(FIXTURE)));
    const img = composeImage({ grid: makeGrid(doc.width, doc.height), elevation: doc.elevation, seaLevelM: doc.seaLevelM },
      { palette, radiusM: doc.params.planet.radiusRE * EARTH_RADIUS_M });
    expect([img.width, img.height, img.data.length]).toEqual([72, 36, 72 * 36 * 4]);
    expect(fnv1a64(img.data)).toBe('dea3b19f02b02984');
  });

  it('tint: ocean by depth, land by height, flat land unshaded, ramps clamped', () => {
    const grid = makeGrid(8, 4);
    for (const [z, sea, want] of [
      [-4000, 0, lut(palette.ocean, palette.ocean.index(4000))],
      [0, 0, lut(palette.ocean, 0)], // at sea level: ocean
      [3000, 0, lut(palette.land, palette.land.index(3000))],
      [2000, 1000, lut(palette.land, palette.land.index(1000))],
      [-20000, 0, lut(palette.ocean, palette.ocean.n - 1)],
      [20000, 0, lut(palette.land, palette.land.n - 1)],
    ] as const) {
      const img = composeImage({ grid, elevation: new Int16Array(32).fill(Math.max(-32768, Math.min(32767, z))), seaLevelM: sea }, opts);
      for (let k = 0; k < 32; k++) expect(px(img.data, k)).toEqual(want);
    }
  });

  it('a uniform map is one colour everywhere, also across 180° and at the poles', () => {
    for (const z of [-3800, 1200]) {
      const s = field(90, () => z);
      const d = composeImage(s, opts).data;
      const first = px(d, 0);
      for (let k = 0; k < 180 * 90; k++) if (px(d, k).join() !== first.join()) throw new Error(`cell ${k} differs`);
    }
  });

  it('turning the map by half a turn turns the image the same way (no seam at 180°, poles symmetric)', () => {
    const h = 36, w = 72;
    const s = field(h, (lat, lon) => 3000 * Math.cos(((lon - 170) * Math.PI) / 60) * Math.cos((lat * Math.PI) / 180) + 500 * Math.sin((lat * Math.PI) / 30));
    const turned = new Int16Array(w * h);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) turned[j * w + ((i + w / 2) % w)] = s.elevation[j * w + i] as number;
    const a = composeImage(s, opts).data, b = composeImage({ ...s, elevation: turned }, opts).data;
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) expect(px(b, j * w + ((i + w / 2) % w))).toEqual(px(a, j * w + i));
  });

  it('hillshade: a slope facing north-west is lighter, one facing south-east darker; factor clamped', () => {
    const h = 90, w = 180;
    // rising to the south-east: the slope faces north-west, towards the light; and the reverse
    const facesNw = field(h, (lat, lon) => 2000 + Math.max(-1500, Math.min(1500, 300 * (lon - lat))));
    const facesSe = field(h, (lat, lon) => 2000 + Math.max(-1500, Math.min(1500, 300 * (lat - lon))));
    const k = 45 * w + 90; // just south of the equator, lon 1°
    const flat = (s: ComposeSource) => lut(palette.land, palette.land.index(s.elevation[k] as number));
    const light = px(composeImage(facesNw, opts).data, k), dark = px(composeImage(facesSe, opts).data, k);
    expect(light[2]).toBeGreaterThan(flat(facesNw)[2]);
    expect(dark[2]).toBeLessThan(flat(facesSe)[2]);
    // a cliff: shading saturates at SHADE_MIN
    const cliff = field(h, (_lat, lon) => (lon < 0 ? 100 : 6000));
    const d = composeImage(cliff, { palette, exaggeration: 1e6 }).data;
    const row = 45 * w, c = lut(palette.land, palette.land.index(100));
    // column 0 (lon -179°) is low, its west neighbour across 180° the cliff top: a wall facing east, away from the light
    const i0 = row;
    expect(px(d, i0).slice(0, 3)).toEqual(c.slice(0, 3).map((v) => Math.round(v * SHADE_MIN)));
    expect(SHADE_MAX).toBeGreaterThan(1);
  });

  it('metric: the same slope in metres shades the same at 60° as at the equator (cos-latitude cell width)', () => {
    const h = 180, w = 360, R = EARTH_RADIUS_M, D = Math.PI / 180;
    // rising eastwards by 4 m per km at longitude 0 on every latitude (faces west, half towards the light) at longitude 0 on every latitude: z = 0.004 R cos(lat) sin(lon)
    const s = field(h, (lat, lon) => 1000 + 0.004 * R * Math.cos(lat * D) * Math.sin(lon * D));
    const d = composeImage(s, opts).data;
    const ratio = (lat: number) => {
      const k = Math.floor((90 - lat) / (180 / h)) * w + w / 2;
      return px(d, k)[2] / lut(palette.land, palette.land.index(s.elevation[k] as number))[2];
    };
    expect(ratio(0)).toBeGreaterThan(1.03);
    expect(ratio(60)).toBeCloseTo(ratio(0), 2);
    expect(ratio(-60)).toBeCloseTo(ratio(0), 2);
  });

  it('dirty rows: recomposing affectedRows after an edit equals a fresh image', () => {
    const s = field(36, (lat, lon) => 2500 * Math.sin((lon * Math.PI) / 50) * Math.cos((lat * Math.PI) / 180));
    const img = composeImage(s, opts);
    const e = s.elevation as Int16Array;
    for (const [j0, j1] of [[0, 1], [10, 13], [35, 36]]) {
      for (let k = j0 * 72; k < j1 * 72; k++) e[k] = (e[k] * 7 + 1500) % 4000;
      const [a, b] = affectedRows(s.grid, j0, j1);
      composeRows(s, opts, img.data, a, b);
      expect(fnv1a64(img.data)).toBe(fnv1a64(composeImage(s, opts).data));
    }
    expect(affectedRows(s.grid, 0, 1)).toEqual([0, 2]);
    expect(affectedRows(s.grid, 35, 36)).toEqual([34, 36]);
  });

  it('planetRadiusM: Earth radii to metres, Earth when the value is not a positive number', () => {
    expect(planetRadiusM(1)).toBe(EARTH_RADIUS_M);
    expect(planetRadiusM(0.5)).toBe(EARTH_RADIUS_M / 2);
    for (const r of [0, -1, NaN, Infinity]) expect(planetRadiusM(r)).toBe(EARTH_RADIUS_M);
  });

  it('refuses wrong lengths, non-finite ranges and bad options', () => {
    const s = field(4, () => 0);
    expect(() => composeRows(s, opts, new Uint8Array(3), 0, 4)).toThrow(RangeError);
    expect(() => composeRows({ ...s, elevation: new Int16Array(5) }, opts, new Uint8Array(128), 0, 4)).toThrow(RangeError);
    expect(() => composeRows(s, opts, new Uint8Array(128), NaN, 4)).toThrow(RangeError);
    expect(() => composeImage(s, { palette, radiusM: 0 })).toThrow(RangeError);
    expect(() => composeImage(s, { palette, altitudeDeg: 0 })).toThrow(RangeError);
  });
});

describe('display resampling', () => {
  it('displayHeight fits 2h under the texture limit', () => {
    expect(displayHeight(4320, 8192)).toBe(4096);
    expect(displayHeight(720, 8192)).toBe(720);
    expect(displayHeight(4320, 16384)).toBe(4320);
    expect(displayHeight(4320, 1)).toBe(2); // smallest valid grid
  });

  it('resampleElevation: nearest cell; a partial update equals a full one; displayRowsFor is exact', () => {
    const g = makeGrid(2 * 37, 37), e = new Int16Array(g.width * g.height);
    for (let k = 0; k < e.length; k++) e[k] = (k * 37) % 5000;
    const full = resampleElevation(g, e, 16);
    expect([full.grid.width, full.grid.height]).toEqual([32, 16]);
    expect(full.elevation[0]).toBe(e[Math.floor((0.5 * 37) / 16) * 74 + Math.floor((0.5 * 74) / 32)]);
    for (const [j0, j1] of [[0, 1], [5, 9], [36, 37], [0, 37]]) {
      const [a, b] = displayRowsFor(37, 16, j0, j1);
      for (let jd = 0; jd < 16; jd++) {
        const src = Math.floor(((jd + 0.5) * 37) / 16);
        expect(jd >= a && jd < b).toBe(src >= j0 && src < j1);
      }
      const e2 = e.slice();
      for (let k = j0 * 74; k < j1 * 74; k++) e2[k] = -e2[k] - 1;
      const part = resampleElevation(g, e, 16);
      resampleElevation(g, e2, 16, part, a, b);
      expect(part.elevation).toEqual(resampleElevation(g, e2, 16).elevation);
    }
    expect(displayRowsFor(36, 36, 3, 7)).toEqual([3, 7]);
  });
});
