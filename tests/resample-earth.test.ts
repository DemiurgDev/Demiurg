// The Earth fixture on the fine grid, 2880 × 1440 (M24): land per band, the climate the map gives, file size and a
// round trip. Slow (a 4-million-cell world is encoded once and the model runs twice).
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { deriveSurface } from '../src/climate2d';
import { landFractionByBand, makeGrid, refineWorld } from '../src/map';
import { globalWarmStart } from '../src/model/margin';
import { decodeWorld, encodeWorld, fnv1a64, worldInputHash, type WorldDoc } from '../src/world';
import { voronoiRegions } from '../scripts/lib/terrain';

let coarse: WorldDoc, fine: WorldDoc;
beforeAll(() => {
  coarse = decodeWorld(new Uint8Array(readFileSync('tests/fixtures/earth.world'))).doc;
  fine = refineWorld(coarse, 1440);
});

describe('Earth at 2880 × 1440', () => {
  it('land share per 2° band within 0.005 of the coarse world', () => {
    const a = landFractionByBand(makeGrid(1440, 720), coarse.elevation, 0), b = landFractionByBand(makeGrid(2880, 1440), fine.elevation, 0);
    expect(Math.max(...Array.from(a, (v, k) => Math.abs(v - b[k])))).toBeLessThan(0.005);
  });

  it('global mean of a run through the map within 0.05 K of the coarse run', () => {
    const g = (d: WorldDoc) => globalWarmStart(d.params, deriveSurface(d));
    const mean = g(coarse);
    expect(coarse.params.planet.landMode).toBe('map');
    expect(mean).toBeGreaterThan(10); // a warm Earth, not a pair of equal snowballs
    expect(Math.abs(g(fine) - mean)).toBeLessThan(0.05);
  });

  it('with 40 regions the file stays under 6 MB and reads back equal', () => {
    const d = { ...fine, regionMap: new Uint16Array(fine.regionMap.length), regions: [] } as WorldDoc;
    voronoiRegions(d, 40, 3);
    const bytes = encodeWorld(d);
    console.log(`Earth 2880x1440 with 40 regions: ${(bytes.length / (1 << 20)).toFixed(2)} MB`);
    expect(bytes.length).toBeLessThan(6 * 1024 * 1024);
    const r = decodeWorld(bytes), raster = (x: WorldDoc) => fnv1a64(new Uint8Array(x.regionMap.buffer, x.regionMap.byteOffset, x.regionMap.byteLength));
    expect(r.warnings).toEqual([]);
    expect(worldInputHash(r.doc)).toBe(worldInputHash(d));
    expect(raster(r.doc)).toBe(raster(d));
    expect(r.doc.regions).toEqual(d.regions);
  });
});
