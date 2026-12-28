// 2D fields (docs/milestones/M11.md) on synthetic band tables: the continentality sweep, the mean-preserving
// blend, the lapse rate, zones and sea ice. No model run here; the Earth comparison and the runs through the
// real model are in tests/climate2d-earth.test.ts.
// Anchors: the brief's criteria (band mean of sea-level-reduced land cells = land column to 1e-6; a 3000 m
// plateau is 19.5 K colder) and the closed form of the sweep (w = 1 - exp(-x / L) over land from a long sea).
import { describe, expect, test } from 'vitest';
import {
  CACHE_MODEL_VERSION, decodeClimateCache, encodeClimateCache, composeClasses, composeScalar, resampleRgba, COAST_SHADE,
  FETCH_DEFAULTS, LAPSE_K_PER_KM, SEA_ICE_MIN_M, ZONE_ORDER, cellTemperature, continentality, easterlyShare, prepareDownscale,
  seaIceField, stationCell, stationTemperature, temperatureField, zoneField, type BandTables, type MapSource,
} from '../src/climate2d';
import { cellIndex, makeGrid, rowCellArea, rowLat } from '../src/map';
import { createWorld, decodeWorld, encodeWorld, worldInputHash } from '../src/world';

const W = 360, H = 180, NB = 90, R = 6371;
const BELTS = { hadleyDeg: 30, ferrelDeg: 60 };
const NO_MIX = { ...FETCH_DEFAULTS, beltBlendDeg: 0, mixDeg: 0 };
const grid = makeGrid(W, H);

/** A map from a rule per cell (lat, lon in degrees -> metres). */
function mapOf(rule: (lat: number, lon: number) => number, seaLevelM = 0): MapSource {
  const elevation = new Int16Array(W * H);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) elevation[j * W + i] = rule(rowLat(grid, j), -179.5 + i);
  return { width: W, height: H, elevation, seaLevelM };
}

/** Smooth made-up columns: warm equator, seasons opposite in the hemispheres, inland with the larger annual range. */
function tables(): BandTables {
  const latDeg = Array.from({ length: NB }, (_, b) => -89 + 2 * b);
  const mk = (amp: number, shift: number): Float64Array => {
    const v = new Float64Array(12 * NB);
    for (let m = 0; m < 12; m++) {
      for (let b = 0; b < NB; b++) {
        const lat = latDeg[b];
        const season = -Math.cos((2 * Math.PI * (m + 0.5)) / 12) * Math.sin((lat * Math.PI) / 180);
        v[m * NB + b] = 28 - 50 * Math.sin((lat * Math.PI) / 180) ** 2 + amp * season + shift;
      }
    }
    return v;
  };
  const ice = new Float64Array(12 * NB);
  for (let m = 0; m < 12; m++) for (let b = 0; b < NB; b++) ice[m * NB + b] = latDeg[b] > 70 ? 1.5 : latDeg[b] > 66 ? 0.02 : 0;
  return { nb: NB, periods: 12, latDeg, land: mk(14, 0), sea: mk(4, 2), coast: mk(8, 1), inland: mk(22, -1), ice };
}

// a continent 20..70° N, 60° W..90° E, with a few islands and a ragged south coast
const continent = (lat: number, lon: number): number =>
  (lat > 20 + 3 * Math.sin(lon / 7) && lat < 70 && lon > -60 && lon < 90) || (Math.abs(lat + 30) < 6 && Math.abs(lon - 140) < 12) ? 200 : -3000;

describe('continentality sweep', () => {
  test('wind belts: easterly in the trades and near the poles, westerly between', () => {
    expect(easterlyShare(10, BELTS, 5)).toBe(1);
    expect(easterlyShare(-45, BELTS, 5)).toBe(0);
    expect(easterlyShare(80, BELTS, 5)).toBe(1);
    expect(easterlyShare(30, BELTS, 5)).toBeCloseTo(0.5, 12);
    expect(easterlyShare(-60, BELTS, 5)).toBeCloseTo(0.5, 12);
    expect(easterlyShare(29.9, BELTS, 0)).toBe(1);
    expect(easterlyShare(30.1, BELTS, 0)).toBe(0);
  });

  test('over land w follows 1 - exp(-x / L) from the windward coast, and decays over the sea behind it', () => {
    const src = mapOf((_lat, lon) => (lon > -60 && lon < 60 ? 100 : -100));
    const w = continentality(src, R, BELTS, NO_MIX);
    const j = 44; // 45.5° N, westerlies: the air enters at 60° W
    const dx = R * Math.cos((rowLat(grid, j) * Math.PI) / 180) * ((2 * Math.PI) / W);
    const first = 120; // column of the first land cell (lon -59.5); the last one is first + 119
    for (const n of [1, 10, 60, 119]) {
      const upwindSea = 240 * dx; // the row's sea stretch before the coast
      const start = Math.exp(-upwindSea / FETCH_DEFAULTS.seaKm); // what is left of the last crossing: nothing to 1e-6
      expect(start).toBeLessThan(1e-6);
      expect(w[cellIndex(grid, first + n - 1, j)]).toBeCloseTo(1 - Math.exp((-n * dx) / FETCH_DEFAULTS.landKm), 5);
    }
    const lee = w[cellIndex(grid, first + 119, j)];
    expect(w[cellIndex(grid, first + 119 + 10, j)]).toBeCloseTo(lee * Math.exp((-10 * dx) / FETCH_DEFAULTS.seaKm), 5);
    // trades (10.5° N): the air comes from the east, so the east coast is the maritime one
    const jt = 79;
    expect(w[cellIndex(grid, first + 119, jt)]).toBeLessThan(0.1);
    expect(w[cellIndex(grid, first, jt)]).toBeGreaterThan(0.9);
  });

  test('all land gives 1, all sea 0, also in the tiny rows at the poles', () => {
    const land = continentality(mapOf(() => 10), R, BELTS);
    const sea = continentality(mapOf(() => -10), R, BELTS);
    for (const k of [0, W * 90 + 7, W * H - 1]) {
      expect(land[k]).toBeCloseTo(1, 6);
      expect(sea[k]).toBe(0);
    }
  });

  test('the field is deterministic, within 0..1, and continuous across the date line', () => {
    const src = mapOf((lat, lon) => (Math.abs(lon) > 150 && Math.abs(lat) < 60 ? 50 : -50));
    const a = continentality(src, R, BELTS);
    const b = continentality(src, R, BELTS);
    expect(Array.from(a)).toEqual(Array.from(b));
    for (let k = 0; k < a.length; k++) expect(a[k] >= 0 && a[k] <= 1).toBe(true);
    const j = 44;
    expect(Math.abs(a[cellIndex(grid, 0, j)] - a[cellIndex(grid, W - 1, j)])).toBeLessThan(0.08);
  });

  test('bad input is a RangeError', () => {
    const src = mapOf(() => 1);
    expect(() => continentality(src, 0, BELTS)).toThrow(RangeError);
    expect(() => continentality({ ...src, elevation: new Int16Array(5) }, R, BELTS)).toThrow(RangeError);
    expect(() => continentality(src, R, BELTS, { ...FETCH_DEFAULTS, landKm: 0 })).toThrow(RangeError);
  });
});

describe('mean-preserving downscaling', () => {
  const src = mapOf(continent);
  const w = continentality(src, R, BELTS);
  const t = tables();
  const d = prepareDownscale(src, w, t);

  test('band mean of the sea-level-reduced land cells equals the land column to 1e-6, every band and month', () => {
    let bands = 0;
    for (let b = 0; b < NB; b++) {
      if (!d.landCells[b]) continue;
      bands++;
      for (let m = 0; m < 12; m++) {
        let sum = 0, area = 0;
        for (let j = 0; j < H; j++) {
          if (d.rowBand[j] !== b) continue;
          const a = rowCellArea(grid, j);
          for (let i = 0; i < W; i++) {
            const k = j * W + i;
            if (src.elevation[k] > src.seaLevelM) {
              sum += a * cellTemperature(d, m, k, true);
              area += a;
            }
          }
        }
        expect(Math.abs(sum / area - t.land[m * NB + b])).toBeLessThan(1e-6);
      }
    }
    expect(bands).toBeGreaterThan(25);
  });

  test('a row belongs to the band that holds its centre: band b of the tables is 2 rows of a 180-row map', () => {
    // row 0 is 89.5° N -> the northernmost band (index 89); rows 178 and 179 -> band 0
    expect(d.rowBand[0]).toBe(89);
    expect(d.rowBand[1]).toBe(89);
    expect(d.rowBand[2]).toBe(88);
    expect(d.rowBand[179]).toBe(0);
  });

  test('a 3000 m plateau is 19.5 K colder than the same land at sea level', () => {
    const flat = mapOf((lat, lon) => (continent(lat, lon) > 0 ? 1 : -3000));
    const high = mapOf((lat, lon) => (continent(lat, lon) > 0 ? (lat > 40 && lat < 50 && lon > 0 && lon < 30 ? 3001 : 1) : -3000));
    const dFlat = prepareDownscale(flat, continentality(flat, R, BELTS), t);
    const dHigh = prepareDownscale(high, continentality(high, R, BELTS), t);
    const k = cellIndex(grid, 180 + 15, 44); // 45.5° N, 15.5° E: on the plateau
    const out = cellIndex(grid, 180 + 60, 44); // same row, off the plateau
    for (const m of [0, 6]) {
      expect(cellTemperature(dFlat, m, k) - cellTemperature(dHigh, m, k)).toBeCloseTo(19.5, 9);
      expect(cellTemperature(dHigh, m, out)).toBeCloseTo(cellTemperature(dFlat, m, out), 9);
      expect(cellTemperature(dHigh, m, k, true) - cellTemperature(dHigh, m, k)).toBeCloseTo((LAPSE_K_PER_KM * 3001) / 1000, 9);
    }
  });

  test('height counts from the sea level, and a cell at or below it is sea', () => {
    const raised = { ...src, elevation: Int16Array.from(src.elevation, (z) => (z > 0 ? z + 500 : z)), seaLevelM: 500 };
    const dr = prepareDownscale(raised, continentality(raised, R, BELTS), t);
    const k = cellIndex(grid, 180 + 15, 44);
    expect(cellTemperature(dr, 0, k)).toBeCloseTo(cellTemperature(d, 0, k), 9);
    const seaCell = cellIndex(grid, 20, 44);
    expect(cellTemperature(d, 3, seaCell)).toBeCloseTo(t.sea[3 * NB + d.rowLo[44]] + d.rowF[44] * (t.sea[3 * NB + d.rowLo[44] + 1] - t.sea[3 * NB + d.rowLo[44]]), 12);
  });

  test('the interior of the continent has the larger annual range than its windward coast', () => {
    const j = 44; // westerlies: windward coast in the west
    const range = (k: number): number => {
      const v = Array.from({ length: 12 }, (_, m) => cellTemperature(d, m, k));
      return Math.max(...v) - Math.min(...v);
    };
    const coast = cellIndex(grid, 180 - 59, j);
    const interior = cellIndex(grid, 180 + 60, j);
    expect(w[interior]).toBeGreaterThan(w[coast] + 0.5);
    expect(range(interior)).toBeGreaterThan(range(coast) + 5);
  });

  test('the Float32 field agrees with the per-cell value', () => {
    const f = temperatureField(d, 6);
    for (const k of [0, 5000, cellIndex(grid, 200, 44), W * H - 1]) expect(f[k]).toBeCloseTo(cellTemperature(d, 6, k), 4);
    expect(() => temperatureField(d, 12)).toThrow(RangeError);
  });

  test('zones: sea is 0, land carries the zone of its coldest and warmest month', () => {
    const z = zoneField(d);
    expect(z[cellIndex(grid, 20, 44)]).toBe(0);
    const k = cellIndex(grid, 180 + 15, 44);
    const v = Array.from({ length: 12 }, (_, m) => cellTemperature(d, m, k));
    const cold = Math.min(...v), warm = Math.max(...v);
    const want = warm < 0 ? 'eis' : warm < 10 ? 'tundra' : cold >= 18 ? 'tropisch' : cold < -3 ? 'kaltkontinental' : 'gemaessigt';
    expect(ZONE_ORDER[z[k] - 1]).toBe(want);
    const seen = new Set(z);
    expect(seen.size).toBeGreaterThan(3); // the continent spans several zones
  });

  test('sea ice: thickness on sea cells, 0 below the threshold, NaN on land', () => {
    const ice = seaIceField(d, 0);
    expect(ice[cellIndex(grid, 20, 5)]).toBeCloseTo(1.5, 6); // 84.5° N, sea
    expect(ice[cellIndex(grid, 20, 22)]).toBe(0); // 67.5° N: 0.02 m is below SEA_ICE_MIN_M
    expect(SEA_ICE_MIN_M).toBe(0.05);
    expect(ice[cellIndex(grid, 20, 44)]).toBe(0);
    expect(Number.isNaN(ice[cellIndex(grid, 180 + 15, 44)])).toBe(true);
  });

  test('tables or rasters that do not fit are a RangeError', () => {
    expect(() => prepareDownscale(src, new Float32Array(3), t)).toThrow(RangeError);
    expect(() => prepareDownscale(src, w, { ...t, land: new Float64Array(7) })).toThrow(RangeError);
    const nan = t.sea.slice();
    nan[3] = NaN;
    expect(() => prepareDownscale(src, w, { ...t, sea: nan })).toThrow(RangeError);
  });
});

describe('stations', () => {
  const src = mapOf(continent);
  const d = prepareDownscale(src, continentality(src, R, BELTS), tables());

  test('a station on land uses its own cell and its own height', () => {
    const c = stationCell(d, { lat: 45.5, lon: 15.5, elevM: 1200 }, R);
    expect(c.index).toBe(cellIndex(grid, 180 + 15, 44));
    expect(c.movedKm).toBe(0);
    expect(c.cellElevM).toBe(200);
    expect(stationTemperature(d, 0, c, 1200)).toBeCloseTo(cellTemperature(d, 0, c.index, true) - 7.8, 9);
  });

  test('the station height counts from the map\'s sea level', () => {
    const raised = { ...src, elevation: Int16Array.from(src.elevation as Int16Array, (z) => (z > 0 ? z + 500 : z)), seaLevelM: 500 };
    const dr = prepareDownscale(raised, continentality(raised, R, BELTS), tables());
    const c = stationCell(dr, { lat: 45.5, lon: 15.5, elevM: 1700 }, R);
    expect(c.cellElevM).toBe(200);
    expect(stationTemperature(dr, 0, c, 1700)).toBeCloseTo(cellTemperature(dr, 0, c.index, true) - 7.8, 9);
  });

  test('a station on a sea cell takes the nearest land cell, and none when land is out of reach', () => {
    const c = stationCell(d, { lat: 45.5, lon: -60.6, elevM: 0 }, R); // one cell west of the coast
    expect(c.index).toBe(cellIndex(grid, 180 - 60, 44));
    expect(c.movedKm).toBeGreaterThan(50);
    expect(c.movedKm).toBeLessThan(120);
    const far = stationCell(d, { lat: 0, lon: -150, elevM: 0 }, R);
    expect(far.index).toBe(-1);
    expect(Number.isNaN(stationTemperature(d, 0, far, 0))).toBe(true);
  });
});

describe('climate cache (cache/climate.json)', () => {
  const src = mapOf(continent);
  const w = continentality(src, R, BELTS);
  const d = prepareDownscale(src, w, tables());
  const meta = { inputHash: 'abc', belts: BELTS, fetch: FETCH_DEFAULTS };
  const cache = JSON.parse(JSON.stringify(encodeClimateCache(d, meta))) as Record<string, unknown>;
  const expectOk = { inputHash: 'abc', width: W, height: H };

  test('a round trip through JSON gives the fields back: w to 1/255, temperatures to 0.15 K, band means kept', () => {
    const back = decodeClimateCache(cache, expectOk);
    expect(back).not.toBeNull();
    let dw = 0;
    for (let k = 0; k < w.length; k++) dw = Math.max(dw, Math.abs(back!.w[k] - w[k]));
    expect(dw).toBeLessThanOrEqual(0.5 / 255 + 1e-6);
    expect(back!.belts).toEqual(BELTS);
    const d2 = prepareDownscale(src, back!.w, back!.tables);
    let dt = 0;
    for (const m of [0, 6]) for (let k = 0; k < w.length; k += 7) dt = Math.max(dt, Math.abs(cellTemperature(d2, m, k) - cellTemperature(d, m, k)));
    expect(dt).toBeLessThan(0.15);
    // the mean of a band is the cached (rounded) land column
    const b = d2.rowBand[44];
    let sum = 0, area = 0;
    for (let j = 0; j < H; j++) {
      if (d2.rowBand[j] !== b) continue;
      for (let i = 0; i < W; i++) if (src.elevation[j * W + i] > 0) { sum += rowCellArea(grid, j) * cellTemperature(d2, 0, j * W + i, true); area += rowCellArea(grid, j); }
    }
    expect(Math.abs(sum / area - back!.tables.land[b])).toBeLessThan(1e-6);
  });

  test('another input, grid or version, or damaged content, is not used', () => {
    expect(decodeClimateCache(cache, { ...expectOk, inputHash: 'other' })).toBeNull();
    expect(decodeClimateCache(cache, { ...expectOk, width: 720, height: 360 })).toBeNull();
    expect(decodeClimateCache({ ...cache, modelVersion: CACHE_MODEL_VERSION + 1 }, expectOk)).toBeNull();
    expect(decodeClimateCache({ ...cache, version: 99 }, expectOk)).toBeNull();
    expect(decodeClimateCache(undefined, expectOk)).toBeNull();
    expect(decodeClimateCache({ ...cache, w: { ...(cache.w as object), data: 'AAAA' } }, expectOk)).toBeNull();
    expect(decodeClimateCache({ ...cache, w: { ...(cache.w as object), data: (cache.w as { data: string }).data.replace(/^./, '*') } }, expectOk)).toBeNull();
    const bands = cache.bands as Record<string, unknown>;
    expect(decodeClimateCache({ ...cache, bands: { ...bands, land: [1, 2, 3] } }, expectOk)).toBeNull();
    expect(decodeClimateCache({ ...cache, bands: { ...bands, sea: (bands.sea as number[]).map((x, i) => (i === 5 ? 'x' : x)) } }, expectOk)).toBeNull();
  });

  test('the cache survives the world container and is keyed by the world input hash', () => {
    const world = createWorld({ height: H });
    world.elevation.set(src.elevation as Int16Array);
    const hash = worldInputHash(world);
    world.cache = encodeClimateCache(prepareDownscale(world, continentality(world, R, BELTS), tables()), { ...meta, inputHash: hash });
    const bytes = encodeWorld(world);
    const read = decodeWorld(bytes);
    expect(read.warnings).toEqual([]);
    const back = decodeClimateCache(read.doc.cache, { inputHash: worldInputHash(read.doc), width: read.doc.width, height: read.doc.height });
    expect(back).not.toBeNull();
    // one more metre of sea level is another input: the cache no longer applies
    read.doc.seaLevelM += 1;
    expect(decodeClimateCache(read.doc.cache, { inputHash: worldInputHash(read.doc), width: W, height: H })).toBeNull();
  });
});

describe('rendering fields', () => {
  const src = mapOf((lat, lon) => (Math.abs(lat) < 30 && Math.abs(lon) < 40 ? 100 : -100));
  const ramp = { lut: [0, 0, 0, 100, 100, 100, 200, 200, 200], n: 3, lo: 0, hi: 10 };
  const inland = cellIndex(grid, 180, 90), coast = cellIndex(grid, 140, 90), sea = cellIndex(grid, 20, 90);

  test('a scalar takes the ramp colour, clamped; NaN and values below the limit take flat colours; coast cells are darkened', () => {
    const v = new Float32Array(W * H).fill(5);
    v[sea] = NaN;
    v[sea + 1] = -3;
    v[sea + 2] = 99;
    const img = composeScalar(src, v, { ramp, blank: [9, 8, 7], below: { limit: 0, color: [1, 2, 3] } });
    const px = (k: number): number[] => Array.from(img.data.subarray(4 * k, 4 * k + 4));
    expect(px(inland)).toEqual([100, 100, 100, 255]);
    expect(px(coast)).toEqual([100 * COAST_SHADE, 100 * COAST_SHADE, 100 * COAST_SHADE, 255]);
    expect(px(sea)).toEqual([9, 8, 7, 255]);
    expect(px(sea + 1)).toEqual([1, 2, 3, 255]);
    expect(px(sea + 2)).toEqual([200, 200, 200, 255]);
    expect(() => composeScalar(src, new Float32Array(3), { ramp, blank: [0, 0, 0] })).toThrow(RangeError);
  });

  test('classes take their flat colour, an unknown class the first', () => {
    const c = new Uint8Array(W * H);
    c[inland] = 2;
    c[inland + 1] = 9;
    const img = composeClasses(src, c, [[10, 20, 30], [1, 1, 1], [40, 50, 60]]);
    expect(Array.from(img.data.subarray(4 * inland, 4 * inland + 3))).toEqual([40, 50, 60]);
    expect(Array.from(img.data.subarray(4 * (inland + 1), 4 * (inland + 1) + 3))).toEqual([10, 20, 30]);
  });

  test('resampling to half the rows keeps the picture, the same size returns the image itself', () => {
    const img = composeClasses(src, new Uint8Array(W * H), [[10, 20, 30]]);
    expect(resampleRgba(img, H)).toBe(img);
    const half = resampleRgba(img, H / 2);
    expect([half.width, half.height]).toEqual([W / 2, H / 2]);
    expect(Array.from(half.data.subarray(0, 4))).toEqual([10, 20, 30, 255]);
    expect(half.data[4 * (45 * 180 + 90) + 3]).toBe(255);
  });
});
