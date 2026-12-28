// Refinement of a world onto a finer grid (docs/milestones/M24.md): every cell is split into factor × factor cells.
// Contract: pure; refineWorld returns a new doc and leaves the given one alone. Grid conventions: src/map/grid.ts.
// - Factor: rows / doc.height, an integer ≥ 2. It is done in prime steps, smallest first (4 = 2 then 2), so refining
//   twice by 2 is exactly refining once by 4.
// - Elevation: bilinear between the cell centres, rounded to whole metres. Longitude wraps; beyond a pole lies the
//   same row half a turn round. Every new cell stays on its parent's side of the sea level (land at least the first
//   whole metre above it, ocean at most the last one at or below it). Without that a coast would move by the depth of
//   the sea beside it (land at +100 m next to −3800 m loses its shore, a one-cell island vanishes); with it the land
//   share of every row, and so what the climate reads, is exactly that of the coarse world.
// - Regions: a new cell carries its parent's index. Region table, retired ids, sea level, parameters and unknown file
//   content stay. The climate cache is dropped: it belongs to the old raster.
// - Price of both: heights are smoothed. Peaks get lower (Earth 7108 -> 6449 m), and land next to deep sea ends 1 m above
//   it: an island of one 30 km dab (100 m high) keeps its outline but only about a quarter of its mean height.
// Not captured: no detail is invented. Coasts and borders keep their shape, in cells of the old size, until they are
// painted anew; at a sea level other than the one it was refined at, a coast follows the interpolated heights.
import { gridProblem, makeGrid, type Grid } from './grid';
import type { WorldDoc } from '../world/types';

/** The integer factor (≥ 2) from a grid of `height` rows to one of `rows` rows, or 0 when there is none. */
export function refineFactor(height: number, rows: number): number {
  const f = rows / height;
  return Number.isInteger(f) && f >= 2 && gridProblem(2 * height, height) === null && gridProblem(2 * rows, rows) === null ? f : 0;
}

/** Prime factors of n ≥ 2, smallest first. */
function primeSteps(n: number): number[] {
  const out: number[] = [];
  for (let p = 2; n > 1; p++) while (n % p === 0) { out.push(p); n /= p; }
  return out;
}

/** One bilinear step by the factor f; new cells stay on their parent's side of `seaLevelM`. */
function refineElevation(g: Grid, e: Int16Array, seaLevelM: number, f: number): Int16Array {
  const { width: w, height: h } = g, half = w / 2, wf = w * f;
  const out = new Int16Array(wf * h * f);
  const oceanMax = Math.floor(seaLevelM), landMin = oceanMax + 1;
  for (let j = 0; j < h; j++) {
    const row = j * w;
    for (let r = 0; r < f; r++) {
      const ty = (r + 0.5) / f - 0.5, wy = Math.abs(ty);
      const jn = ty < 0 ? j - 1 : j + 1, across = jn < 0 || jn >= h; // beyond the pole: this row, half a turn round
      const rowN = across ? row : jn * w, shift = across ? half : 0;
      const o = (j * f + r) * wf;
      for (let s = 0; s < f; s++) {
        const tx = (s + 0.5) / f - 0.5, wx = Math.abs(tx), di = tx < 0 ? w - 1 : 1;
        const pa = (1 - wy) * (1 - wx), pb = (1 - wy) * wx, pc = wy * (1 - wx), pd = wy * wx;
        for (let i = 0; i < w; i++) {
          let i1 = i + di, i2 = i + shift;
          if (i1 >= w) i1 -= w;
          if (i2 >= w) i2 -= w;
          let i3 = i1 + shift;
          if (i3 >= w) i3 -= w;
          const a = e[row + i];
          let v = Math.round(pa * a + pb * e[row + i1] + pc * e[rowN + i2] + pd * e[rowN + i3]);
          if (a > seaLevelM) { if (v < landMin) v = landMin; } else if (v > oceanMax) v = oceanMax;
          out[o + i * f + s] = v;
        }
      }
    }
  }
  return out;
}

/** Every cell's index passed on to its f × f new cells. */
function refineRegions(g: Grid, m: Uint16Array, f: number): Uint16Array {
  const { width: w, height: h } = g, wf = w * f;
  const out = new Uint16Array(wf * h * f);
  for (let j = 0; j < h; j++) {
    const o = j * f * wf;
    for (let i = 0; i < w; i++) {
      const v = m[j * w + i];
      if (v) out.fill(v, o + i * f, o + (i + 1) * f);
    }
    for (let r = 1; r < f; r++) out.copyWithin(o + r * wf, o, o + wf);
  }
  return out;
}

/** `doc` on a grid of `rows` rows (see the header). Throws RangeError unless rows is an integer multiple (≥ 2) of doc.height. */
export function refineWorld(doc: WorldDoc, rows: number): WorldDoc {
  const factor = refineFactor(doc.height, rows);
  if (!factor) throw new RangeError(`cannot refine ${doc.height} rows to ${rows}: the new row count must be an integer multiple (at least 2) and a valid grid`);
  let g = makeGrid(doc.width, doc.height), elevation = doc.elevation;
  for (const f of primeSteps(factor)) {
    elevation = refineElevation(g, elevation, doc.seaLevelM, f);
    g = makeGrid(g.width * f, g.height * f);
  }
  const out: WorldDoc = {
    ...doc,
    width: g.width,
    height: g.height,
    params: JSON.parse(JSON.stringify(doc.params)) as WorldDoc['params'],
    regions: doc.regions.map((r) => ({ ...r })),
    elevation,
    regionMap: refineRegions(makeGrid(doc.width, doc.height), doc.regionMap, factor),
  };
  if (doc.retiredRegionIds) out.retiredRegionIds = [...doc.retiredRegionIds];
  delete out.cache;
  return out;
}
