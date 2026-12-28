// Moisture index (docs/milestones/M18.md) on synthetic maps: the march along the wind, the humidity belts, the
// zone rule. No model run here; the Earth comparison is in tests/moisture-earth.test.ts.
// Anchors: the brief's criteria (a ridge across the westerlies: lee index below half the windward index; the
// index falls monotonically inland on flat land; never negative, no NaN) and the closed forms of the method
// stated in the header of src/climate2d/moisture.ts (flat lowland from a long sea: q = 1 / (1 + x / landKm) and
// F = q²; behind a crest of height h the air holds exp(-h / vapourScaleM)).
import { describe, expect, test } from 'vitest';
import {
  DRY_FULL_C, DRY_ZERO_C, MOISTURE_DEFAULTS, MOISTURE_OCEAN_RANGE, MOIST_ZONE_ORDER, STEPPE_INDEX, ZONE_ORDER, climateZoneField, continentality,
  extratropicalBelt, moistureField, moistureIndex, moistureMarch, oceanShare, oceanShareOk, prepareDownscale, prepareMoisture, rainBelt, steppeLimit,
  zoneField, type BandTables, type HumidityBelts, type MapSource,
} from '../src/climate2d';
import { cellIndex, makeGrid, rowLat } from '../src/map';

const W = 360, H = 180, NB = 90, R = 6371;
const WIND = { hadleyDeg: 30, ferrelDeg: 60, landItczDeg: [0] }; // one season, the winds meet at the equator
// the ITCZ swings 8° around the equator over the 12 periods, that of the land 14°
const BELTS: HumidityBelts = { ...WIND, dryBelt: [22, 37], itczDeg: Array.from({ length: 12 }, (_, m) => 8 * Math.sin((2 * Math.PI * m) / 12)), landItczDeg: Array.from({ length: 12 }, (_, m) => 14 * Math.sin((2 * Math.PI * m) / 12)), rainHalfWidthDeg: 10 };
const NO_MIX = { ...MOISTURE_DEFAULTS, beltBlendDeg: 0, mixDeg: 0, slope: 0 }; // purely zonal, belts with sharp edges
/** The march of the first season. */
const F = (...a: Parameters<typeof moistureMarch>): Float32Array => moistureMarch(...a).f[0];
const grid = makeGrid(W, H);
const J45 = 44; // 45.5° N: westerlies, the air moves east
const J10 = 79; // 10.5° N: trades, the air moves west
const km = (j: number, cells: number): number => cells * R * Math.cos((rowLat(grid, j) * Math.PI) / 180) * ((2 * Math.PI) / W);

function mapOf(rule: (lat: number, lon: number) => number, seaLevelM = 0): MapSource {
  const elevation = new Int16Array(W * H);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) elevation[j * W + i] = rule(rowLat(grid, j), -179.5 + i);
  return { width: W, height: H, elevation, seaLevelM };
}

// flat lowland (1 m) from 60° W to 90° E at all latitudes, sea elsewhere; column 120 is the west coast
const FLAT = mapOf((_lat, lon) => (lon > -60 && lon < 90 ? 1 : -3000));
const WEST = 120, EAST = 269;

describe('march along the wind', () => {
  const f = F(FLAT, R, WIND, NO_MIX);

  test('air that has crossed a long sea arrives saturated', () => {
    expect(f[cellIndex(grid, WEST - 1, J45)]).toBeGreaterThan(0.99);
    expect(f[cellIndex(grid, EAST + 1, J10)]).toBeGreaterThan(0.99);
  });

  test('flat lowland: q = 1 / (1 + x / landKm), so F = q² at x km from the windward coast', () => {
    for (const cells of [5, 20, 60, 120]) {
      const x = km(J45, cells + 0.5);
      const want = (1 / (1 + x / MOISTURE_DEFAULTS.landKm)) ** 2;
      expect(Math.abs(f[cellIndex(grid, WEST + cells, J45)] - want)).toBeLessThan(0.03);
    }
  });

  test('zonal winds: the index falls monotonically inland on flat land, in the westerlies and in the trades', () => {
    for (const mix of [NO_MIX, { ...MOISTURE_DEFAULTS, slope: 0 }]) {
      const m = prepareMoisture(FLAT, moistureMarch(FLAT, R, WIND, mix), BELTS, mix);
      for (let i = WEST + 1; i <= EAST; i++) expect(moistureIndex(m, cellIndex(grid, i, J45))).toBeLessThanOrEqual(moistureIndex(m, cellIndex(grid, i - 1, J45)));
      expect(moistureIndex(m, cellIndex(grid, EAST, J45))).toBeLessThan(0.2 * moistureIndex(m, cellIndex(grid, WEST, J45)));
      for (let i = EAST - 1; i >= WEST; i--) expect(moistureIndex(m, cellIndex(grid, i, J10))).toBeLessThanOrEqual(moistureIndex(m, cellIndex(grid, i + 1, J10)));
      expect(moistureIndex(m, cellIndex(grid, WEST, J10))).toBeLessThan(moistureIndex(m, cellIndex(grid, EAST, J10)));
    }
  });

  test('a row without sea has no moisture, a row without land is saturated', () => {
    const land = F(mapOf(() => 100), R, WIND);
    const sea = F(mapOf(() => -100), R, WIND);
    for (const k of [0, 5000, 40000, W * H - 1]) {
      expect(land[k]).toBe(0);
      expect(sea[k]).toBeCloseTo(1, 5);
    }
  });

  test('a closed row meets its own start: turning the map by 97 columns turns the result with it', () => {
    // one small sea per row, so that the air's state after a lap matters everywhere
    const rule = (lat: number, lon: number): number => (Math.abs(lon - 20) < 4 ? -500 : 300 + 250 * Math.sin(lon / 9) * Math.cos(lat / 11));
    const a = F(mapOf(rule), R, WIND);
    const b = F(mapOf((lat, lon) => rule(lat, ((lon + 97 + 180 + 360) % 360) - 180)), R, WIND);
    let worst = 0;
    for (let j = 0; j < H; j += 7) for (let i = 0; i < W; i++) worst = Math.max(worst, Math.abs(a[j * W + ((i + 97) % W)] - b[j * W + i]));
    expect(worst).toBeLessThan(2e-3);
  });

  test('short rows next to the poles reach their periodic state too (720 × 360, a sea inlet in every row)', () => {
    // at 89.75° a lap is 175 km long: plain laps would need hundreds to fill the air up
    const W2 = 720, H2 = 360;
    const make = (shift: number): MapSource => {
      const elevation = new Int16Array(W2 * H2);
      for (let j = 0; j < H2; j++) for (let i = 0; i < W2; i++) elevation[j * W2 + i] = (i + shift) % W2 < 72 ? -500 : 200;
      return { width: W2, height: H2, elevation, seaLevelM: 0 };
    };
    const a = F(make(0), R, WIND, NO_MIX);
    const b = F(make(251), R, WIND, NO_MIX);
    let worst = 0;
    for (const j of [0, 1, 2, 5, 40, H2 - 3, H2 - 1]) for (let i = 0; i < W2; i++) worst = Math.max(worst, Math.abs(a[j * W2 + ((i + 251) % W2)] - b[j * W2 + i]));
    expect(worst).toBeLessThan(1e-4);
    // the air cannot be drier over the inlet's lee shore than a lap without any recharge would leave it
    expect(a[0 * W2 + 80]).toBeGreaterThan(0.1);
  });

  test('the same input gives the same field; bad input throws', () => {
    expect(Array.from(F(FLAT, R, WIND).subarray(20000, 20400))).toEqual(Array.from(F(FLAT, R, WIND).subarray(20000, 20400)));
    expect(() => moistureMarch(FLAT, 0, WIND)).toThrow(RangeError);
    expect(() => moistureMarch({ ...FLAT, elevation: new Int16Array(5) }, R, WIND)).toThrow(RangeError);
    expect(() => moistureMarch(FLAT, R, WIND, { ...MOISTURE_DEFAULTS, landKm: 0 })).toThrow(RangeError);
    expect(() => moistureMarch(FLAT, R, WIND, { ...MOISTURE_DEFAULTS, vapourScaleM: 0 })).toThrow(RangeError);
  });
});

describe('winds across the latitude (M26)', () => {
  const SLANT = { ...NO_MIX, slope: 0.5 };
  const row = (v: ArrayLike<number>, j: number): number[] => Array.from({ length: EAST - WEST + 1 }, (_, i) => v[cellIndex(grid, WEST + i, j)]);

  test('slanted wind: the path to a coast of constant longitude is longer by sqrt(1 + slope²), in the trades', () => {
    // the trades start at 30° N; at 10.5° N they have come from the east coast along a slanted path
    const f = F(FLAT, R, WIND, SLANT);
    for (const cells of [5, 10, 20]) {
      const x = km(J10, cells + 0.5) * Math.hypot(1, 0.5);
      const want = (1 / (1 + x / MOISTURE_DEFAULTS.landKm)) ** 2;
      expect(Math.abs(f[cellIndex(grid, EAST - cells, J10)] - want)).toBeLessThan(0.015); // zonal wind would be off by 0.035 or more
    }
  });

  test('the index falls monotonically from both coasts to one driest place in the interior', () => {
    for (const belts of [{ ...BELTS, landItczDeg: new Array(12).fill(0) }, BELTS]) {
      const m = prepareMoisture(FLAT, moistureMarch(FLAT, R, belts), belts);
      for (const j of [J45, 54, 64]) {
        const v = row(moistureField(m), j);
        const lo = v.indexOf(Math.min(...v));
        expect(lo).toBeGreaterThan(5);
        expect(lo).toBeLessThan(v.length - 6);
        for (let i = 1; i < v.length; i++) expect(i <= lo ? v[i] - v[i - 1] : v[i - 1] - v[i]).toBeLessThan(1e-6);
      }
    }
  });

  test('the east side of a continent in the subtropics is moist, the west side dry (25.5° N)', () => {
    const v = row(moistureField(prepareMoisture(FLAT, moistureMarch(FLAT, R, BELTS), BELTS)), 64);
    expect(v[v.length - 5]).toBeGreaterThan(STEPPE_INDEX);
    expect(v[4]).toBeLessThan(STEPPE_INDEX);
    // with zonal winds in one season and no lift of the dry belt this coast could not pass the dry floor of 0.3
    expect(v[v.length - 5]).toBeGreaterThan(MOISTURE_DEFAULTS.dryFloor);
  });

  test('monsoon: with the land ITCZ at 14° N the wind at 5.5° N comes from the west, with it at 14° S from the east', () => {
    const m = moistureMarch(FLAT, R, BELTS, SLANT);
    expect(m.itczDeg[0]).toBeCloseTo(-14, 9);
    expect(m.itczDeg[1]).toBeCloseTo(14, 9);
    const j = 84;
    const at = (s: 0 | 1, i: number): number => m.f[s][cellIndex(grid, i, j)];
    // the west coast is the windward one in the northern season only
    expect(at(1, WEST + 3)).toBeGreaterThan(5 * at(0, WEST + 3));
    expect(at(1, WEST + 3)).toBeGreaterThan(2 * at(1, EAST - 40));
    expect(at(0, EAST - 3)).toBeGreaterThan(0.8);
    expect(at(0, EAST - 3)).toBeGreaterThan(2 * at(0, WEST + 40));
  });

  test('mirroring the map and the seasons at the equator mirrors the result', () => {
    const rule = (lat: number, lon: number): number => Math.round(900 * Math.sin(lon / 11 + lat / 9) + 500 * Math.cos(lon / 4 - lat / 6));
    const south = moistureMarch(mapOf((lat, lon) => rule(-lat, lon)), R, { ...WIND, landItczDeg: [-12, 5] });
    const north = moistureMarch(mapOf(rule), R, { ...WIND, landItczDeg: [-5, 12] });
    let worst = 0;
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i += 3) worst = Math.max(worst, Math.abs(north.f[1][j * W + i] - south.f[0][(H - 1 - j) * W + i]));
    expect(worst).toBeLessThan(1e-5);
  });

  test('the winds of all belts share every row fully, for any belts a run can have: air over a world of sea is saturated', () => {
    const sea = mapOf(() => -100);
    for (const [hadleyDeg, ferrelDeg, itcz] of [[30, 60, 14], [12, 30, 30], [60, 85, 45], [10, 20, -45], [8, 18, 20], [60, 70, 0], [30, 60, 85], [30, 60, -80], [60, 85, 80]]) {
      for (const beltBlendDeg of [0, 5]) {
        const v = F(sea, R, { hadleyDeg, ferrelDeg, landItczDeg: [itcz] }, { ...MOISTURE_DEFAULTS, mixDeg: 0, beltBlendDeg });
        let off = 0;
        for (const x of v) off = Math.max(off, Math.abs(x - 1));
        expect(off).toBeLessThan(1e-4);
      }
    }
  });
});

describe('a ridge across the westerlies', () => {
  // lowland 100 m; a ridge 2500 m high, 10° wide at its foot, with its crest at 0° E (columns 175..185)
  const ridge = (lon: number): number => Math.max(0, 1 - Math.abs(lon) / 5.5);
  const src = mapOf((_lat, lon) => (lon > -60 && lon < 90 ? 100 + 2400 * ridge(lon) : -3000));
  const CREST = 180, WINDWARD = 176, FOOT_W = 172, LEE = 186, FAR_LEE = 200;

  test('lee index below half the windward index (brief), with and without the meridional mean', () => {
    for (const o of [NO_MIX, MOISTURE_DEFAULTS]) {
      const m = prepareMoisture(src, moistureMarch(src, R, WIND, o), BELTS, o);
      const at = (i: number): number => moistureIndex(m, cellIndex(grid, i, J45));
      expect(at(LEE)).toBeLessThan(0.5 * at(WINDWARD));
      expect(at(FAR_LEE)).toBeLessThan(0.5 * at(WINDWARD));
      expect(at(LEE)).toBeLessThan(0.5 * at(FOOT_W));
    }
  });

  test('uplift: the windward slope is wetter than the lowland before it', () => {
    // far inland the air is no longer saturated: it only comes closer to saturation as it rises
    const f = F(src, R, WIND, NO_MIX);
    expect(f[cellIndex(grid, WINDWARD, J45)]).toBeGreaterThan(f[cellIndex(grid, FOOT_W, J45)] + 0.05);
    // the same ridge 350 km behind the windward coast: saturated air is forced to rain, the index reaches 1
    const coastal = mapOf((_lat, lon) => (lon > -10 && lon < 90 ? 100 + 2400 * ridge(lon) : -3000));
    const g = F(coastal, R, WIND, NO_MIX);
    expect(g[cellIndex(grid, WINDWARD, J45)]).toBe(1);
    expect(g[cellIndex(grid, FOOT_W, J45)]).toBeLessThan(0.95);
    expect(g[cellIndex(grid, LEE, J45)]).toBeLessThan(0.1);
  });

  test('lee drying: behind the crest the air holds exp(-crest height / scale height) and is unsaturated in the lowland', () => {
    const f = F(src, R, WIND, NO_MIX);
    const c = (h: number): number => Math.exp(-h / MOISTURE_DEFAULTS.vapourScaleM);
    // F = q² / c(100 m) with q = c(2281 m), the highest cell (the crest lies between two), less the little that rains out on the way down
    const want = c(2281) ** 2 / c(100);
    expect(f[cellIndex(grid, LEE, J45)]).toBeLessThanOrEqual(want);
    expect(f[cellIndex(grid, LEE, J45)]).toBeGreaterThan(0.8 * want);
    // without a sea the air stays dry: far behind the ridge it is drier than on the same land without the ridge
    const flat = F(mapOf((_lat, lon) => (lon > -60 && lon < 90 ? 100 : -3000)), R, WIND, NO_MIX);
    expect(f[cellIndex(grid, FAR_LEE, J45)]).toBeLessThan(0.75 * flat[cellIndex(grid, FAR_LEE, J45)]);
  });

  test('in the trades the same ridge dries its west side', () => {
    const m = prepareMoisture(src, moistureMarch(src, R, WIND), BELTS);
    expect(moistureIndex(m, cellIndex(grid, CREST - 7, J10))).toBeLessThan(moistureIndex(m, cellIndex(grid, CREST + 4, J10)));
  });

  test('a high plateau behind its rim is dry: the air holds what the rim let through', () => {
    const plateau = mapOf((_lat, lon) => (lon > -60 && lon < 90 ? (lon > 0 ? 4000 : 100) : -3000));
    const f = F(plateau, R, WIND, NO_MIX);
    const c = Math.exp(-4000 / MOISTURE_DEFAULTS.vapourScaleM);
    // on the plateau q = c / (1 + x / landKm) and the saturation is q / c, so F = c / (1 + x / landKm)², x from the rim (column 180)
    const want = c / (1 + km(J45, 20.5) / MOISTURE_DEFAULTS.landKm) ** 2;
    expect(Math.abs(f[cellIndex(grid, 200, J45)] - want)).toBeLessThan(0.1 * want);
    expect(f[cellIndex(grid, 200, J45)]).toBeLessThan(0.1);
  });
});

describe('humidity belts and the index', () => {
  test('rain belt: 1 at the ITCZ, 0.5 one half-width away, nearly 0 three away', () => {
    expect(rainBelt(5, 5, 10)).toBe(1);
    expect(rainBelt(15, 5, 10)).toBeCloseTo(0.5, 12);
    expect(rainBelt(-5, 5, 10)).toBeCloseTo(0.5, 12);
    expect(rainBelt(35, 5, 10)).toBeLessThan(0.01);
  });

  test('outside the rain belt: the dry floor, rising to 1 across ±5° around the dry belt\'s poleward edge, the same in both hemispheres', () => {
    expect(extratropicalBelt(0, BELTS)).toBe(MOISTURE_DEFAULTS.dryFloor);
    expect(extratropicalBelt(30, BELTS)).toBe(MOISTURE_DEFAULTS.dryFloor);
    expect(extratropicalBelt(32, BELTS)).toBe(MOISTURE_DEFAULTS.dryFloor);
    expect(extratropicalBelt(42, BELTS)).toBe(1);
    expect(extratropicalBelt(37, BELTS)).toBeCloseTo((1 + MOISTURE_DEFAULTS.dryFloor) / 2, 12);
    expect(extratropicalBelt(50, BELTS)).toBe(1);
    expect(extratropicalBelt(85, BELTS)).toBe(1);
    expect(extratropicalBelt(-50, BELTS)).toBe(extratropicalBelt(50, BELTS));
  });

  test('without any moisture from the wind the rain belt still gives its convergent share, the dry belt nothing', () => {
    const land = mapOf(() => 100);
    const m = prepareMoisture(land, moistureMarch(land, R, WIND), { ...BELTS, itczDeg: new Array(12).fill(0.5), landItczDeg: new Array(12).fill(0.5) });
    expect(moistureIndex(m, cellIndex(grid, 10, 89))).toBeCloseTo(MOISTURE_DEFAULTS.convergentShare, 6); // 0.5° N
    expect(moistureIndex(m, cellIndex(grid, 10, 60))).toBeLessThan(0.01); // 29.5° N
    expect(moistureIndex(m, cellIndex(grid, 10, J45))).toBeLessThan(1e-5);
  });

  test('never negative, never above 1, no NaN on land and NaN on sea, on rugged terrain', () => {
    // deterministic rough terrain with seas, peaks to 6000 m and basins below sea level
    const rough = mapOf((lat, lon) => Math.round(1500 * Math.sin(lon / 13 + lat / 7) + 2500 * Math.sin(lon / 3.1) * Math.cos(lat / 4.3) + 1200 * Math.sin(lon * lat / 300)));
    for (const o of [MOISTURE_DEFAULTS, NO_MIX, { ...MOISTURE_DEFAULTS, upliftKm: 5000 }]) {
      const m = prepareMoisture(rough, moistureMarch(rough, R, WIND, o), BELTS, o);
      for (const period of [undefined, 0, 5, 11]) {
        const v = moistureField(m, period);
        let land = 0;
        for (let k = 0; k < v.length; k++) {
          if (rough.elevation[k] > 0) {
            land++;
            expect(v[k] >= 0 && v[k] <= 1).toBe(true);
          } else expect(Number.isNaN(v[k])).toBe(true);
        }
        expect(land).toBeGreaterThan(20000);
      }
    }
  });

  test('the annual index is the mean of the periods; moistureField and moistureIndex agree', () => {
    const m = prepareMoisture(FLAT, moistureMarch(FLAT, R, WIND), BELTS);
    const annual = moistureField(m);
    const months = Array.from({ length: 12 }, (_, p) => moistureField(m, p));
    for (const k of [cellIndex(grid, 130, J45), cellIndex(grid, 200, J10), cellIndex(grid, 150, 95), cellIndex(grid, 260, 62)]) {
      expect(annual[k]).toBeCloseTo(months.reduce((a, v) => a + v[k], 0) / 12, 6);
      expect(moistureIndex(m, k)).toBeCloseTo(annual[k], 6);
      expect(moistureIndex(m, k, 3)).toBeCloseTo(months[3][k], 6);
    }
    expect(Number.isNaN(moistureIndex(m, cellIndex(grid, 10, J45)))).toBe(true);
  });

  test('the rain belt follows the ITCZ through the year', () => {
    const m = prepareMoisture(FLAT, moistureMarch(FLAT, R, WIND), BELTS);
    const north = cellIndex(grid, 200, 77); // 12.5° N
    expect(moistureIndex(m, north, 3)).toBeGreaterThan(moistureIndex(m, north, 9) + 0.2); // ITCZ at 8° N against 8° S
  });

  test('inputs that do not fit together throw', () => {
    const f = moistureMarch(FLAT, R, WIND);
    expect(() => prepareMoisture(FLAT, moistureMarch({ width: 8, height: 4, elevation: new Int16Array(32), seaLevelM: 0 }, R, WIND), BELTS)).toThrow(RangeError);
    expect(() => prepareMoisture(FLAT, f, { ...BELTS, itczDeg: [] })).toThrow(RangeError);
    expect(() => prepareMoisture(FLAT, f, { ...BELTS, itczDeg: [NaN], landItczDeg: [0] })).toThrow(RangeError);
    expect(() => prepareMoisture(FLAT, f, { ...BELTS, rainHalfWidthDeg: 0 })).toThrow(RangeError);
    expect(() => prepareMoisture(FLAT, f, BELTS, { ...MOISTURE_DEFAULTS, dryFloor: 1.5 })).toThrow(RangeError);
    const m = prepareMoisture(FLAT, f, BELTS);
    expect(() => moistureField(m, 12)).toThrow(RangeError);
    expect(() => moistureIndex(m, cellIndex(grid, 130, J45), -1)).toThrow(RangeError);
  });
});

describe('zones with steppe and desert', () => {
  // warm equator, seasons opposite in the hemispheres (as in tests/climate2d.test.ts)
  function tables(): BandTables {
    const latDeg = Array.from({ length: NB }, (_, b) => -89 + 2 * b);
    const mk = (amp: number, shift: number): Float64Array => {
      const v = new Float64Array(12 * NB);
      for (let m = 0; m < 12; m++) {
        for (let b = 0; b < NB; b++) {
          const s = Math.sin((latDeg[b] * Math.PI) / 180);
          v[m * NB + b] = 28 - 50 * s * s - amp * Math.cos((2 * Math.PI * (m + 0.5)) / 12) * s + shift;
        }
      }
      return v;
    };
    return { nb: NB, periods: 12, latDeg, land: mk(14, 0), sea: mk(4, 2), coast: mk(8, 1), inland: mk(22, -1), ice: new Float64Array(12 * NB) };
  }

  test('the dryness limit: none at -7 °C or below, the full limit from 5 °C, linear between', () => {
    expect(DRY_ZERO_C).toBe(-7); // Köppen: 20 mm x (T + 7 K)
    expect(steppeLimit(-20)).toBe(0);
    expect(steppeLimit(DRY_ZERO_C)).toBe(0);
    expect(steppeLimit((DRY_ZERO_C + DRY_FULL_C) / 2)).toBeCloseTo(STEPPE_INDEX / 2, 12);
    expect(steppeLimit(DRY_FULL_C)).toBe(STEPPE_INDEX);
    expect(steppeLimit(30)).toBe(STEPPE_INDEX);
  });

  test('dry cells of the three warm zones become steppe or desert; ice, tundra and the sea stay; wet cells stay', () => {
    const d = prepareDownscale(FLAT, continentality(FLAT, R, WIND), tables());
    const m = prepareMoisture(FLAT, moistureMarch(FLAT, R, WIND), BELTS);
    const thermal = zoneField(d);
    const zones = climateZoneField(d, m);
    const steppe = MOIST_ZONE_ORDER.indexOf('steppe') + 1, desert = MOIST_ZONE_ORDER.indexOf('wueste') + 1;
    expect(MOIST_ZONE_ORDER.slice(0, ZONE_ORDER.length)).toEqual([...ZONE_ORDER]);
    const seen = new Set<number>();
    for (let k = 0; k < zones.length; k++) {
      seen.add(zones[k]);
      if (zones[k] === thermal[k]) continue;
      expect(zones[k] === steppe || zones[k] === desert).toBe(true);
      expect(ZONE_ORDER[thermal[k] - 1] === 'eis' || ZONE_ORDER[thermal[k] - 1] === 'tundra').toBe(false);
    }
    for (const z of [0, steppe, desert, ZONE_ORDER.indexOf('eis') + 1, ZONE_ORDER.indexOf('tropisch') + 1]) expect(seen.has(z)).toBe(true);
    // the windward west coast at 45° N is wet, the far interior of the same row desert
    expect(zones[cellIndex(grid, WEST, J45)]).toBe(thermal[cellIndex(grid, WEST, J45)]);
    expect(zones[cellIndex(grid, (WEST + EAST) >> 1, J45)]).toBe(desert);
    expect(zones[cellIndex(grid, WEST + 2, 64)]).toBe(desert); // 25.5° N, 150° of land upwind
  });

  test('fields of different maps are refused', () => {
    const d = prepareDownscale(FLAT, continentality(FLAT, R, WIND), tables());
    const small: MapSource = { width: 8, height: 4, elevation: new Int16Array(32), seaLevelM: 0 };
    expect(() => climateZoneField(d, prepareMoisture(small, moistureMarch(small, R, WIND), BELTS))).toThrow(RangeError);
  });
});

describe('share of sea', () => {
  test('by area, and the range the method was made for is 30 to 95 %', () => {
    expect(oceanShare(mapOf(() => -10))).toBe(1);
    expect(oceanShare(mapOf(() => 10))).toBe(0);
    expect(oceanShare(mapOf((_lat, lon) => (lon < 0 ? 10 : -10)))).toBeCloseTo(0.5, 12);
    // polar caps of land poleward of 60° are 13.4 % of the sphere: 1 - sin 60°
    expect(oceanShare(mapOf((lat) => (Math.abs(lat) > 60 ? 10 : -10)))).toBeCloseTo(Math.sin(Math.PI / 3), 3);
    expect(MOISTURE_OCEAN_RANGE).toEqual([0.3, 0.95]);
    expect(oceanShareOk(0.71)).toBe(true);
    expect(oceanShareOk(0.29)).toBe(false);
    expect(oceanShareOk(0.96)).toBe(false);
  });
});
