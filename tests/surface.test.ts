// SurfaceInput (src/model/surface.ts) and deriveSurface (src/climate2d): the map -> model input path without a
// model run, and the land table of the Earth fixture (tests/fixtures/earth.world, built by
// scripts/earth-fixture.ts from ETOPO 2022) against the model's built-in Earth table. Model runs through the map
// are in tests/coupling.test.ts.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { deriveSurface } from '../src/climate2d';
import { landFractionByBand, makeGrid as makeMapGrid } from '../src/map';
import { earthLandFraction } from '../src/model/earthLand';
import { globalMean, makeGrid } from '../src/model/grid';
import { earthPreset } from '../src/model/params';
import { landFractionFor, landFractionOnGrid, surfaceLandShare, surfaceProblem, type SurfaceInput } from '../src/model/surface';
import { createWorld, decodeWorld } from '../src/world';

const D = Math.PI / 180;
/** A map of `height` rows whose cells are land (100 m) where land(lat, lon) holds, else −100 m. */
function mapOf(height: number, land: (lat: number, lon: number) => boolean) {
  const doc = createWorld({ params: earthPreset(), height });
  const w = doc.width;
  for (let j = 0; j < height; j++) {
    const lat = 90 - (j + 0.5) * (180 / height);
    for (let i = 0; i < w; i++) doc.elevation[j * w + i] = land(lat, -180 + (i + 0.5) * (360 / w)) ? 100 : -100;
  }
  return doc;
}

describe('SurfaceInput', () => {
  const cap: SurfaceInput = { bandDeg: 2, landFraction: Array.from({ length: 90 }, (_, b) => (b < 15 ? 1 : b < 30 ? 0.5 : 0)) };

  test('surfaceProblem names what is wrong', () => {
    expect(surfaceProblem(cap)).toBeNull();
    expect(surfaceProblem(null)).toMatch(/not an object/);
    expect(surfaceProblem({ bandDeg: 7, landFraction: [] })).toMatch(/divide 180/);
    expect(surfaceProblem({ bandDeg: 2, landFraction: [0, 1] })).toMatch(/needs 90/);
    expect(surfaceProblem({ bandDeg: 90, landFraction: [0.2, 1.5] })).toMatch(/band 1 must lie in 0\.\.1/);
    expect(surfaceProblem({ bandDeg: 90, landFraction: [0.2, NaN] })).toMatch(/band 1/);
    expect(() => landFractionOnGrid(makeGrid(2), { bandDeg: 2, landFraction: [1] })).toThrow(RangeError);
  });

  test('equal band widths: the values are copied, north-to-south becomes south-to-north', () => {
    const f = landFractionOnGrid(makeGrid(2), cap);
    expect(f.length).toBe(90);
    for (let i = 0; i < 90; i++) expect(f[i]).toBe(cap.landFraction[89 - i]);
    expect(f[89]).toBe(1); // 88..90° N
    expect(f[0]).toBe(0);
  });

  test('other model band widths keep the global land share (conservative remap)', () => {
    const share = surfaceLandShare(cap);
    // cap of 30° around the north pole fully land, the next 30° half land
    expect(share).toBeCloseTo((1 - Math.sin(60 * D)) / 2 + 0.5 * (Math.sin(60 * D) - Math.sin(30 * D)) / 2, 12);
    for (const bandDeg of [1, 2, 3, 4, 5, 10, 30]) {
      const g = makeGrid(bandDeg);
      expect(globalMean(g, landFractionOnGrid(g, cap)), `band width ${bandDeg}`).toBeCloseTo(share, 12);
    }
    // a 10° table on the 2° model grid is piecewise constant
    const coarse: SurfaceInput = { bandDeg: 10, landFraction: Array.from({ length: 18 }, (_, b) => b / 17) };
    const f = landFractionOnGrid(makeGrid(2), coarse);
    for (let i = 0; i < 90; i++) expect(f[i]).toBe(coarse.landFraction[17 - Math.floor(i / 5)]);
  });

  test("landFractionFor: 'map' needs a surface, the other land modes ignore one", () => {
    const g = makeGrid(2), planet = earthPreset().planet;
    expect(Array.from(landFractionFor(g, planet, cap))).toEqual(Array.from(landFractionFor(g, planet)));
    expect(landFractionFor(g, planet)[45]).toBeCloseTo(earthLandFraction(g.latDeg[45]), 12);
    const uniform = { ...planet, landMode: 'uniform' as const, oceanFraction: 0.6 };
    expect(landFractionFor(g, uniform, cap)[10]).toBeCloseTo(0.4, 12);
    const map = { ...planet, landMode: 'map' as const };
    expect(() => landFractionFor(g, map)).toThrow(/keine Karte/);
    expect(landFractionFor(g, map, cap)[89]).toBe(1);
  });
});

describe('deriveSurface', () => {
  test('all ocean, all land', () => {
    const ocean = deriveSurface(mapOf(90, () => false)), land = deriveSurface(mapOf(90, () => true));
    expect(ocean.bandDeg).toBe(2);
    expect(ocean.landFraction).toEqual(new Array(90).fill(0));
    expect(land.landFraction).toEqual(new Array(90).fill(1));
    expect(surfaceProblem(ocean)).toBeNull();
    expect(surfaceLandShare(land)).toBeCloseTo(1, 12);
  });

  test('a northern cap and half the longitudes: band values and global share', () => {
    const s = deriveSurface(mapOf(180, (lat, lon) => lat > 40 && lon < 0));
    for (let b = 0; b < 90; b++) expect(s.landFraction[b], `band ${b}`).toBeCloseTo(90 - 2 * b - 1 > 40 ? 0.5 : 0, 12);
    expect(surfaceLandShare(s)).toBeCloseTo(0.5 * (1 - Math.sin(40 * D)) / 2, 12);
  });

  test('the sea level decides: a basin below it is ocean wherever it lies, a lake above it is land', () => {
    const doc = mapOf(90, () => true); // all land at 100 m
    const w = doc.width, row = 45 * w; // the row just south of the equator
    for (let i = 0; i < w / 4; i++) doc.elevation[row + i] = -400; // an inland depression, not connected to any sea
    const s = deriveSurface(doc);
    expect(s.landFraction[45]).toBeCloseTo(0.75, 12);
    expect(s.landFraction[44]).toBe(1);
    doc.seaLevelM = 100; // nothing is above 100 m now
    expect(deriveSurface(doc).landFraction).toEqual(new Array(90).fill(0));
    doc.seaLevelM = -500;
    expect(deriveSurface(doc).landFraction).toEqual(new Array(90).fill(1));
  });

  test('a map whose rows do not divide into 2° bands (36 rows of 5°) keeps the global share', () => {
    const doc = mapOf(36, (lat) => lat > 0);
    expect(surfaceLandShare(deriveSurface(doc))).toBeCloseTo(0.5, 12);
  });
});

describe('Earth fixture (ETOPO 2022) against the built-in Earth table', () => {
  const { doc, warnings } = decodeWorld(new Uint8Array(readFileSync(new URL('./fixtures/earth.world', import.meta.url))));
  const g = makeMapGrid(doc.width, doc.height);
  const b10 = landFractionByBand(g, doc.elevation, doc.seaLevelM, 10);
  const lat10 = (b: number) => 85 - 10 * b;

  test('the fixture is a 1440 × 720 world with land mode map and sea level 0', () => {
    expect([doc.width, doc.height, doc.seaLevelM, doc.params.planet.landMode, warnings]).toEqual([1440, 720, 0, 'map', []]);
  });

  test('global land share 0.29 ± 0.01', () => {
    const share = surfaceLandShare(deriveSurface(doc));
    expect(share).toBeGreaterThan(0.28);
    expect(share).toBeLessThan(0.3);
  });

  test('the built-in table is within 0.02 of the fixture in every one of the 18 ten-degree bands', () => {
    expect(b10.length).toBe(18);
    for (let b = 0; b < 18; b++) {
      expect(Math.abs(b10[b] - earthLandFraction(lat10(b))), `band centre ${lat10(b)}°: map ${b10[b].toFixed(3)}, table ${earthLandFraction(lat10(b))}`).toBeLessThanOrEqual(0.02);
    }
  });

  test('60–70° S: the table follows ETOPO 2022 (0.097), not the old hand-typed 0.18', () => {
    expect(Math.abs(b10[15] - earthLandFraction(-65))).toBeLessThanOrEqual(0.002);
    expect(earthLandFraction(-65)).toBeLessThan(0.11);
  });
});
