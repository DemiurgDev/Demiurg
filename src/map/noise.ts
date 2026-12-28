// Random terrain: seamless fractal value noise on the sphere, cut at the level that gives a wanted ocean share.
// Contract: pure and deterministic. The same grid, seed and share give the same heights (integer lattice hashing;
// the noise is rounded to 16 bits before anything is decided by it). Sea level is 0 m: a cell is ocean exactly when
// its height is ≤ 0. The ocean share is area-weighted like bands.ts oceanShare and is met to about 0.1 %, limited
// by the 16-bit steps. Two passes, so that the UI can spread the first over frames: noiseRows for all rows, then
// elevationForOcean. randomElevation does both at once.
// Not captured: this is noise, not geology. No plates, mountain belts, rivers or erosion; heights only follow the
// distance from the cut level, so high land lies inland and the deep sea far from land.
import { cellCount, colLon, latLonToVector, rowLat, rowWeights, type Grid } from './grid';

/** What a world file records about terrain from here. Raise `version` when the same seed gives other heights. */
export const NOISE_GENERATOR = { name: 'noise', version: 1 } as const;

export function hash3(x: number, y: number, z: number, seed: number): number {
  let h = Math.imul(x, 0x27d4eb2d) ^ Math.imul(y, 0x165667b1) ^ Math.imul(z, 0x9e3779b1) ^ Math.imul(seed, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

const smooth = (t: number) => t * t * (3 - 2 * t);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Trilinear value noise in 0..1 on the integer lattice. */
export function valueNoise(x: number, y: number, z: number, seed: number): number {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const fx = smooth(x - xi), fy = smooth(y - yi), fz = smooth(z - zi);
  return lerp(
    lerp(
      lerp(hash3(xi, yi, zi, seed), hash3(xi + 1, yi, zi, seed), fx),
      lerp(hash3(xi, yi + 1, zi, seed), hash3(xi + 1, yi + 1, zi, seed), fx),
      fy,
    ),
    lerp(
      lerp(hash3(xi, yi, zi + 1, seed), hash3(xi + 1, yi, zi + 1, seed), fx),
      lerp(hash3(xi, yi + 1, zi + 1, seed), hash3(xi + 1, yi + 1, zi + 1, seed), fx),
      fy,
    ),
    fz,
  );
}

const LEVELS = 65536;
const OCTAVES = 8;
/** Largest land height and sea depth, m, and how heights grow away from the coast (land slowly, sea floor fast). */
const PEAK_M = 6500, DEEP_M = 6000, LAND_EXP = 1.8, SEA_EXP = 0.6;

/** Noise of rows j0 ≤ j < j1 as 16-bit levels into `out` (one value per cell of the grid). */
export function noiseRows(g: Grid, seed: number, out: Uint16Array, j0: number, j1: number): void {
  const base = Math.imul(seed, 1000003); // neighbouring seeds share no octave
  for (let j = j0; j < j1; j++) {
    const lat = rowLat(g, j);
    for (let i = 0; i < g.width; i++) {
      const [x, y, z] = latLonToVector(lat, colLon(g, i));
      let v = 0, amp = 1, f = 2, norm = 0;
      for (let o = 0; o < OCTAVES; o++) {
        v += amp * valueNoise(x * f + 17.1, y * f + 3.7, z * f + 9.3, base + o);
        norm += amp;
        amp *= 0.5;
        f *= 2;
      }
      out[j * g.width + i] = Math.min(LEVELS - 1, Math.floor((v / norm) * LEVELS));
    }
  }
}

/** Heights in metres for the noise levels, with `share` (0..1) of the sphere's area at or below 0 m. */
export function elevationForOcean(g: Grid, levels: Uint16Array, share: number): Int16Array {
  if (!(share >= 0 && share <= 1)) throw new RangeError(`ocean share ${share} is not within 0..1`);
  const w = rowWeights(g);
  const area = new Float64Array(LEVELS);
  let lo = LEVELS - 1, hi = 0;
  for (let j = 0, k = 0; j < g.height; j++)
    for (let i = 0; i < g.width; i++, k++) {
      const q = levels[k];
      area[q] += w[j];
      if (q < lo) lo = q;
      if (q > hi) hi = q;
    }
  // `cut` = the highest ocean level: the one whose ocean area is nearest to the share (lo - 1: no ocean)
  let cut = lo - 1, sum = 0;
  while (cut < hi && Math.abs(sum + area[cut + 1] - share) <= Math.abs(sum - share)) sum += area[++cut];
  const z = new Int16Array(LEVELS);
  for (let q = lo; q <= hi; q++)
    z[q] = q > cut
      ? Math.max(1, Math.round(PEAK_M * Math.pow((q - cut) / (hi - cut), LAND_EXP)))
      : -Math.round(DEEP_M * Math.pow((cut - q) / Math.max(1, cut - lo), SEA_EXP));
  const out = new Int16Array(cellCount(g));
  for (let k = 0; k < out.length; k++) out[k] = z[levels[k]];
  return out;
}

/** Random terrain in one call. */
export function randomElevation(g: Grid, seed: number, share: number): Int16Array {
  const levels = new Uint16Array(cellCount(g));
  noiseRows(g, seed, levels, 0, g.height);
  return elevationForOcean(g, levels, share);
}
