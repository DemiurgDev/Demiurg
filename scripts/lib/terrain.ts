// Synthetic test terrain for world files: seamless fractal value noise on the sphere and Voronoi
// regions on land. For the world CLI (`new --terrain noise`) and tests only; not a terrain model.
// Deterministic for a given seed on every host (integer hashing via Math.imul).
import { colLon, rowLat, latLonToVector, makeGrid } from '../../src/map/grid';
import { hash3, valueNoise } from '../../src/map/noise';
import { SERIES } from '../../src/ui/colors';
import type { Region, WorldDoc } from '../../src/world';

/** Fractal noise in metres, roughly -8000..+5000, about 22 % of the area above 0. Writes doc.elevation. */
export function noiseTerrain(doc: WorldDoc, seed = 1): void {
  const g = makeGrid(doc.width, doc.height);
  for (let j = 0; j < g.height; j++) {
    for (let i = 0; i < g.width; i++) {
      const [x, y, z] = latLonToVector(rowLat(g, j), colLon(g, i));
      let v = 0, amp = 1, f = 2, norm = 0;
      for (let o = 0; o < 7; o++) {
        v += amp * valueNoise(x * f + 17.1, y * f + 3.7, z * f + 9.3, seed + o);
        norm += amp;
        amp *= 0.5;
        f *= 2;
      }
      const t = v / norm - 0.56; // shift: about 22 % land
      doc.elevation[j * g.width + i] = Math.max(-11000, Math.min(8800, Math.round(t * 22000)));
    }
  }
}

/** `n` Voronoi regions over the land cells (elevation above sea level); fills doc.regions and doc.regionMap. */
export function voronoiRegions(doc: WorldDoc, n: number, seed = 1): void {
  const g = makeGrid(doc.width, doc.height);
  const seeds: [number, number, number][] = [];
  for (let k = 0; k < n; k++) {
    const lat = Math.asin(2 * hash3(k, 1, 0, seed) - 1) * (180 / Math.PI), lon = 360 * hash3(k, 2, 0, seed) - 180;
    seeds.push(latLonToVector(lat, lon));
  }
  doc.regions = Array.from({ length: n }, (_, k): Region => ({
    index: k + 1, id: `region-${k + 1}`, name: `Region ${k + 1}`, color: SERIES[k % SERIES.length],
  }));
  doc.regionMap.fill(0);
  for (let j = 0; j < g.height; j++) {
    for (let i = 0; i < g.width; i++) {
      const c = j * g.width + i;
      if (doc.elevation[c] <= doc.seaLevelM || !n) continue;
      const [x, y, z] = latLonToVector(rowLat(g, j), colLon(g, i));
      let best = 0, bd = -2;
      for (let k = 0; k < n; k++) {
        const d = x * seeds[k][0] + y * seeds[k][1] + z * seeds[k][2];
        if (d > bd) { bd = d; best = k; }
      }
      doc.regionMap[c] = best + 1;
    }
  }
}
