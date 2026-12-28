// Band aggregation: land fraction per latitude band (2° by default) and the global ocean share.
// Contract: pure; land is elevation > seaLevelM (src/world/types.ts); a grid that is not 2:1, an
// elevation of the wrong length or a non-finite sea level is a RangeError. Bands run north to south,
// band b covering latitudes [90 − (b+1)·bandDeg, 90 − b·bandDeg]. Statistics are area-weighted:
// a cell's weight is its area on the sphere, and a map row that straddles a band boundary (a grid
// whose rows do not divide into the bands, for example 5° rows of a 72×36 grid) contributes to each
// band with the area of its overlap, assuming its land share is uniform over its latitude extent.
// The pole row (one cell around the pole, docs/milestones/M4.md) enters by its land share times its
// area, which is the same as one cell holding that share, so it needs no special case here.
// Not captured: where in a band the land sits (longitude, coast length); the model sees one number
// per band.

import { gridProblem, rowCellArea, type Grid } from './grid';

export const BAND_DEG = 2;

const D2R = Math.PI / 180;

/** Centre latitude of band b, degrees. */
export function bandLat(b: number, bandDeg = BAND_DEG): number {
  return 90 - (b + 0.5) * bandDeg;
}

/** Number of bands of width bandDeg; bandDeg must divide 180. */
export function bandCount(bandDeg = BAND_DEG): number {
  const n = 180 / bandDeg;
  if (!(bandDeg > 0) || !Number.isFinite(bandDeg) || n < 1 || n > 1e6 || Math.abs(n - Math.round(n)) > 1e-9) throw new RangeError(`band width must divide 180°, got ${bandDeg}`);
  return Math.round(n);
}

/** Land cells per row as a share of the row (0..1), length height. */
export function rowLandFractions(g: Grid, elevation: ArrayLike<number>, seaLevelM: number): Float64Array {
  const gp = gridProblem(g.width, g.height);
  if (gp) throw new RangeError(gp);
  if (elevation.length !== g.width * g.height) throw new RangeError(`elevation has ${elevation.length} cells, grid needs ${g.width * g.height}`);
  if (!Number.isFinite(seaLevelM)) throw new RangeError(`sea level must be finite, got ${seaLevelM}`);
  const f = new Float64Array(g.height), w = g.width;
  for (let j = 0; j < g.height; j++) {
    let n = 0;
    for (let i = 0, o = j * w; i < w; i++) if (elevation[o + i] > seaLevelM) n++;
    f[j] = n / w;
  }
  return f;
}

/** Land fraction per band (area-weighted), length 180 / bandDeg, north to south. */
export function landFractionByBand(g: Grid, elevation: ArrayLike<number>, seaLevelM: number, bandDeg = BAND_DEG): Float64Array {
  return bandsOfRows(g, rowLandFractions(g, elevation, seaLevelM), bandDeg);
}

/** Land fraction per band from the land share per row (rowLandFractions), length 180 / bandDeg, north to south. */
function bandsOfRows(g: Grid, rf: Float64Array, bandDeg: number): Float64Array {
  const nb = bandCount(bandDeg);
  const land = new Float64Array(nb), area = new Float64Array(nb);
  const rowDeg = 180 / g.height;
  for (let j = 0; j < g.height; j++) {
    const top = 90 - j * rowDeg, bot = 90 - (j + 1) * rowDeg;
    const bA = Math.max(0, Math.floor((90 - top) / bandDeg)), bB = Math.min(nb - 1, Math.floor((90 - bot) / bandDeg));
    for (let b = bA; b <= bB; b++) {
      const bt = 90 - b * bandDeg, bb = 90 - (b + 1) * bandDeg;
      const hi = Math.min(top, bt), lo = Math.max(bot, bb);
      if (hi <= lo) continue;
      const a = Math.sin(hi * D2R) - Math.sin(lo * D2R); // overlap area / (2π)
      land[b] += rf[j] * a;
      area[b] += a;
    }
  }
  for (let b = 0; b < nb; b++) land[b] = area[b] > 0 ? land[b] / area[b] : 0;
  return land;
}

/** Share of the sphere's area that is ocean (elevation ≤ sea level), 0..1. */
export function oceanShare(g: Grid, elevation: ArrayLike<number>, seaLevelM: number): number {
  return oceanOfRows(g, rowLandFractions(g, elevation, seaLevelM));
}

/** oceanShare and landFractionByBand (2° bands) together, reading the raster once (the editor's live statistics). */
export function landStats(g: Grid, elevation: ArrayLike<number>, seaLevelM: number): { ocean: number; bands: Float64Array } {
  const rf = rowLandFractions(g, elevation, seaLevelM);
  return { ocean: oceanOfRows(g, rf), bands: bandsOfRows(g, rf, BAND_DEG) };
}

function oceanOfRows(g: Grid, rf: Float64Array): number {
  let land = 0;
  for (let j = 0; j < g.height; j++) land += rf[j] * rowCellArea(g, j) * g.width;
  return Math.min(1, Math.max(0, 1 - land / (4 * Math.PI)));
}
