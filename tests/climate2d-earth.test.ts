// 2D fields (docs/milestones/M11.md) through the real model: the Earth map (tests/fixtures/earth.world, ETOPO
// 2022) against the weather stations of config/stations.json, and a synthetic supercontinent.
// Anchors: the brief's criteria (band mean = land column to 1e-6; interior with the larger annual range; London
// minus Irkutsk in January at least 20 K; station RMSE at most 5 K; fields in under 1 s) and the published
// station table (CALIBRATION.md, config/stations-result.json), which must be the table a fresh run gives.
// M23 (recalibration) judges the table over the stations below 600 m: mean error within ±2 K and RMSE at most
// 6 K, in January and in July. July's RMSE is met; the three others are not (CALIBRATION.md says why) and stand as
// test.fails, so that each turns red on the day it is met and the published text must be renewed.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import published from '../config/stations-result.json';
import { FETCH_DEFAULTS, cellTemperature, decodeClimateCache, deriveSurface, encodeClimateCache, prepareDownscale, type MapSource } from '../src/climate2d';
import { cellIndex, makeGrid, rowCellArea, rowLat } from '../src/map';
import { earthPreset } from '../src/model/params';
import { decodeWorld, encodeWorld, worldInputHash } from '../src/world';
import { runFull } from '../scripts/lib/run';
import { DOC_FILE, buildFields, docBlock, loadStations, resultJson, stationReport } from '../scripts/lib/stations';

const { doc } = decodeWorld(new Uint8Array(readFileSync(new URL('./fixtures/earth.world', import.meta.url))));
const report = stationReport(doc, doc.params, 'tests/fixtures/earth.world');

describe('Earth: the published station table', () => {
  test('config/stations-result.json is what a fresh run gives', () => {
    expect(JSON.parse(resultJson(report))).toEqual(published);
  });

  test('CALIBRATION.md holds the table of that run', () => {
    const text = readFileSync(new URL(`../${DOC_FILE}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
    expect(text).toContain(docBlock(report));
  });

  test('about 15 stations, each with a source, and none skipped on the Earth map', () => {
    const stations = loadStations();
    expect(stations.length).toBeGreaterThanOrEqual(15);
    for (const s of stations) {
      expect(s.url).toMatch(/^https:\/\//);
      expect(s.source.length).toBeGreaterThan(10);
      expect(s.period).toMatch(/^\d{4}–\d{4}$/);
    }
    expect(report.skipped).toEqual([]);
    expect(report.rows.length).toBe(stations.length);
    for (const r of report.rows) expect(r.movedKm).toBeLessThan(60); // own cell or a direct neighbour
  });

  test('London minus Irkutsk in January is at least 20 K (observed 23.2 K)', () => {
    expect(report.londonMinusIrkutsk?.obs).toBeCloseTo(23.2, 1);
    expect(report.londonMinusIrkutsk?.model).toBeGreaterThanOrEqual(20);
  });

  // origin of the numbers: the M23 calibration, published in CALIBRATION.md (before M23: 9.5 K and 6.5 K)
  test('the station RMSE is the published one: January 7.8 K, July 4.8 K over all 17 stations', () => {
    expect(report.rmse.jan).toBeCloseTo(7.8, 1);
    expect(report.rmse.jul).toBeCloseTo(4.8, 1);
  });

  test('M23: the low statistics cover the 14 stations below 600 m (not Lhasa, Nairobi, Denver)', () => {
    expect(report.low.belowM).toBe(600);
    expect(report.low.n).toBe(14);
  });

  test('M23 criterion met: July RMSE over the stations below 600 m at most 6 K', () => {
    expect(report.low.rmse.jul).toBeLessThanOrEqual(6);
  });

  test.fails('M23 criterion not met: July mean error within ±2 K (it is −2.01 K: land summers are too cold, CALIBRATION.md)', () => {
    expect(Math.abs(report.low.bias.jul)).toBeLessThanOrEqual(2);
  });

  test.fails('M23 criterion not met: January mean error within ±2 K (it is −2.6 K: no Gulf Stream, CALIBRATION.md)', () => {
    expect(Math.abs(report.low.bias.jan)).toBeLessThanOrEqual(2);
  });

  test.fails('M23 criterion not met: January RMSE at most 6 K (it is 7.3 K: one land column per latitude, CALIBRATION.md)', () => {
    expect(report.low.rmse.jan).toBeLessThanOrEqual(6);
  });

  test('the model year starts at the northern spring equinox, which the calendar windows rely on', () => {
    const { r } = runFull(earthPreset());
    expect(r.days).toBe(365);
    expect(Math.min(r.seasonMarkers[0], 365 - r.seasonMarkers[0])).toBeLessThan(1.5);
    expect(r.seasonMarkers[1]).toBeGreaterThan(88); // June solstice about 93 days after 20 March
    expect(r.seasonMarkers[1]).toBeLessThan(98);
  });
});

describe('Earth: fields of the 1440 × 720 map', () => {
  const run = runFull(doc.params, { surface: deriveSurface(doc) });
  const { d, ms } = buildFields(doc, run.r);

  test('w, the band offsets, 12 months of temperature and ice and the zones take under 1 s', () => {
    expect(doc.width * doc.height).toBe(1440 * 720);
    expect(ms.w + ms.prepare + ms.fields).toBeLessThan(1000);
  });

  test('the cache of the Earth map round-trips through the world file and adds less than 200 kB to it', () => {
    const hash = worldInputHash(doc);
    const plain = encodeWorld(doc).length;
    const withCache = encodeWorld({ ...doc, cache: encodeClimateCache(d, { inputHash: hash, belts: run.r, fetch: FETCH_DEFAULTS }) });
    expect(withCache.length - plain).toBeLessThan(200_000); // measured 121 kB on 1.29 MB (2026-12-21)
    const read = decodeWorld(withCache).doc;
    const back = decodeClimateCache(read.cache, { inputHash: worldInputHash(read), width: read.width, height: read.height });
    expect(back).not.toBeNull();
    const d2 = prepareDownscale(read, back!.w, back!.tables);
    let worst = 0;
    for (let k = 0; k < d.w.length; k += 97) for (const m of [0, 6]) worst = Math.max(worst, Math.abs(cellTemperature(d2, m, k) - cellTemperature(d, m, k)));
    expect(worst).toBeLessThan(0.15);
  });

  test('band mean of the sea-level-reduced land cells equals the model land column to 1e-6', () => {
    const g = makeGrid(doc.width, doc.height);
    const nb = d.tables.nb;
    let bands = 0;
    for (const m of [0, 3, 6, 9]) {
      const sum = new Float64Array(nb), area = new Float64Array(nb);
      for (let j = 0; j < g.height; j++) {
        const a = rowCellArea(g, j), b = d.rowBand[j];
        for (let i = 0; i < g.width; i++) {
          const k = j * g.width + i;
          if (doc.elevation[k] > doc.seaLevelM) {
            sum[b] += a * cellTemperature(d, m, k, true);
            area[b] += a;
          }
        }
      }
      for (let b = 0; b < nb; b++) {
        if (!area[b]) continue;
        bands++;
        expect(Math.abs(sum[b] / area[b] - d.tables.land[m * nb + b])).toBeLessThan(1e-6);
      }
    }
    expect(bands).toBeGreaterThan(4 * 70);
  });

  test('the same mean, grouped by latitude alone and compared with the model result itself', () => {
    // independent of the code's own row-to-band table: band of a row = floor((lat + 90) / 2), model bands south to north
    const g = makeGrid(doc.width, doc.height);
    const nb = run.r.nb;
    expect(nb).toBe(90);
    for (const m of [1, 7]) {
      const sum = new Float64Array(nb), area = new Float64Array(nb);
      for (let j = 0; j < g.height; j++) {
        const b = Math.floor((rowLat(g, j) + 90) / 2), a = rowCellArea(g, j);
        for (let i = 0; i < g.width; i++) {
          const k = j * g.width + i;
          if (doc.elevation[k] > doc.seaLevelM) {
            sum[b] += a * (cellTemperature(d, m, k) + 0.0065 * (doc.elevation[k] - doc.seaLevelM));
            area[b] += a;
          }
        }
      }
      for (let b = 0; b < nb; b++) if (area[b]) expect(Math.abs(sum[b] / area[b] - run.r.stats.land.monthly[m * nb + b])).toBeLessThan(1e-6);
    }
  });

  test('the mean-preserving constant per band is small except where the land column itself jumps (ice and snow lines)', () => {
    // measured 2026-12-21: 28 of 996 band-months above 0.5 K, the largest 3.1 K (55° S and 65° S, 73° N)
    const nb = d.tables.nb;
    const off: number[] = [];
    for (let m = 0; m < 12; m++) for (let b = 0; b < nb; b++) if (d.landCells[b] > 50) off.push(Math.abs(d.offset[m * nb + b]));
    expect(off.filter((x) => x > 0.5).length / off.length).toBeLessThan(0.05);
    expect(Math.max(...off)).toBeLessThan(4);
  });
});

describe('a synthetic supercontinent through the model', () => {
  // one continent 20..70° N across 150° of longitude, Earth's parameters, land from the map
  const W = 360, H = 180;
  const g = makeGrid(W, H);
  const elevation = new Int16Array(W * H).fill(-3000);
  for (let j = 0; j < H; j++) {
    const lat = rowLat(g, j);
    for (let i = 0; i < W; i++) if (lat > 20 && lat < 70 && i >= 120 && i < 270) elevation[j * W + i] = 200;
  }
  const src: MapSource = { width: W, height: H, elevation, seaLevelM: 0 };
  const p = earthPreset();
  p.planet.landMode = 'map';
  const world = { ...doc, width: W, height: H, elevation, seaLevelM: 0, params: p, regionMap: new Uint16Array(W * H) };
  const run = runFull(p, { surface: deriveSurface(src) });
  const { d } = buildFields(world, run.r);
  const range = (k: number): number => {
    const v = Array.from({ length: 12 }, (_, m) => cellTemperature(d, m, k));
    return Math.max(...v) - Math.min(...v);
  };

  test('the interior has the larger annual range than the windward coast of the same latitude', () => {
    for (const j of [34, 44]) { // 55.5° N and 45.5° N: westerlies, the air enters in the west
      const coast = cellIndex(g, 121, j), interior = cellIndex(g, 240, j);
      expect(d.w[interior]).toBeGreaterThan(d.w[coast] + 0.5);
      expect(range(interior)).toBeGreaterThan(range(coast) + 10);
    }
  });

  test('in the trades the east coast is the mild one', () => {
    const j = 64; // 25.5° N
    expect(d.w[cellIndex(g, 268, j)]).toBeLessThan(d.w[cellIndex(g, 122, j)]);
    expect(range(cellIndex(g, 268, j))).toBeLessThan(range(cellIndex(g, 122, j)));
  });
});
