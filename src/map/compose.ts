// Compositor: elevation raster -> RGBA pixels (hypsometric tint, metric hillshade), whole images or a dirty row range.
// Contract: pure (no DOM, no colours of its own: the caller passes the ramps, the app takes them from src/ui/colors.ts).
// Pixels follow src/map/grid.ts (row 0 north, column 0 starts at -180°, row-major RGBA, alpha 255), which is what the
// GlobeViewer's map layer expects.
// - Tint: land (elevation > sea level) by height above sea level on `palette.land`, ocean by depth below it on
//   `palette.ocean`; both ramps are clamped at their ends.
// - Hillshade, land cells only (the sea surface is flat): slopes in metres per metre from central differences over
//   the real cell size on a sphere of radius `radiusM` (east-west cell width R cos(lat) dLon: cells narrow towards the
//   poles, so the same step in metres there is a steeper slope, as on the real sphere). Longitude wraps; the
//   neighbour across a pole is the same row, half a turn round.
//   Elevations below sea level count as sea level, so coasts shade like a beach, not a cliff.
//   Vertical exaggeration `exaggeration` (default HILLSHADE_EXAGGERATION): real slopes on degree-sized cells are a
//   few tenths of a degree and would be invisible. Light from `azimuthDeg` (clockwise from north) at `altitudeDeg`.
//   A flat cell keeps its tint exactly; the factor is clamped to [SHADE_MIN, SHADE_MAX].
// - Regions (optional, `src.regions` with `opts.regions`): a cell of a region in the table is blended towards the
//   region's colour by `tint` (0..1); a border cell gets the border colour. A cell is a border cell when it belongs
//   to a region (index ≠ 0) and a 4-neighbour (longitude wraps, across a pole the cell half a turn round) carries
//   no region or a smaller index: one cell wide between two regions, on the region's side at a coast. Cells of an
//   index the table does not know get a border but no tint. drawRegions does the same on any RGBA image (the
//   climate layers, which get borders only).
// - Not captured: shading of the sea floor, cast shadows, atmospheric haze, anything finer than one cell.
// Dirty rows: the pixels of row j depend on rows j-1..j+1, so after editing rows [j0, j1) recompose
// affectedRows(grid, j0, j1). Display size: grids wider than the GPU texture limit go through resampleElevation
// (nearest cell) onto a smaller grid; displayRowsFor maps a dirty source range onto it.
import { makeGrid, rowLat, type Grid } from './grid';

/** A colour ramp; src/ui/colors.ts `Scale` fits this shape. `lut` holds n RGB triples for values lo..hi. */
export interface ColorRamp {
  readonly lut: ArrayLike<number>;
  readonly n: number;
  readonly lo: number;
  readonly hi: number;
}

export interface TerrainPalette {
  /** By depth below sea level, metres (positive down). */
  ocean: ColorRamp;
  /** By height above sea level, metres. */
  land: ColorRamp;
}

export interface ComposeSource {
  grid: Grid;
  /** Whole metres in the Int16 range (tints are looked up per value), row-major from the north-west corner, length width * height. */
  elevation: ArrayLike<number>;
  seaLevelM: number;
  /** Region index per cell (0 = none); drawn when opts.regions is given. */
  regions?: ArrayLike<number>;
}

/**
 * How regions are drawn: `lut` from regionLut, tint share 0..1, border colour RGB 0..255. With `borderLight` a
 * border cell whose pixel underneath is dark (Rec. 709 luma below 128) gets `borderLight` instead, so borders stay
 * visible on dark and on pale colours alike.
 */
export interface RegionStyle {
  lut: Uint8Array;
  tint: number;
  border: readonly [number, number, number];
  borderLight?: readonly [number, number, number];
}

/** RGB plus a "known" flag per region index (65536 × 4 bytes) from table entries with a `#rrggbb` colour. */
export function regionLut(table: readonly { index: number; color: string }[]): Uint8Array {
  const lut = new Uint8Array(65536 * 4);
  for (const r of table) {
    const m = /^#([0-9a-fA-F]{2})([0-9a-fA-F]{2})([0-9a-fA-F]{2})$/.exec(r.color);
    if (!m || !(r.index >= 1 && r.index <= 65535)) continue;
    const q = 4 * r.index;
    lut[q] = parseInt(m[1], 16);
    lut[q + 1] = parseInt(m[2], 16);
    lut[q + 2] = parseInt(m[3], 16);
    lut[q + 3] = 1;
  }
  return lut;
}

/** Draws region tint (when `tint`) and borders onto rows j0 ≤ j < j1 of an RGBA image of grid g. */
export function drawRegions(g: Grid, regions: ArrayLike<number>, style: RegionStyle, out: Uint8Array, j0: number, j1: number, tint = true): void {
  const { width: w, height: h } = g;
  if (regions.length !== w * h) throw new RangeError(`regions has ${regions.length} cells, the grid ${w * h}`);
  if (out.length !== w * h * 4) throw new RangeError(`out has ${out.length} bytes, needs ${w * h * 4}`);
  if (style.lut.length !== 65536 * 4) throw new RangeError('region lut must come from regionLut');
  const a = Math.max(0, Math.min(1, style.tint)), lut = style.lut, dark = style.border, light = style.borderLight ?? dark, half = w / 2;
  for (let j = Math.max(0, Math.floor(j0)); j < Math.min(h, Math.ceil(j1)); j++) {
    const row = j * w, last = row + w - 1;
    for (let k = row; k <= last; k++) {
      const v = regions[k];
      if (v === 0) continue;
      const n1 = regions[k === last ? row : k + 1], n2 = regions[k === row ? last : k - 1];
      // beyond a pole: the same row, half a turn round
      const n3 = regions[j > 0 ? k - w : k - row < half ? k + half : k - half], n4 = regions[j < h - 1 ? k + w : k - row < half ? k + half : k - half];
      const q = 4 * k;
      if (n1 < v || n2 < v || n3 < v || n4 < v) {
        const c = 0.2126 * out[q] + 0.7152 * out[q + 1] + 0.0722 * out[q + 2] < 128 ? light : dark;
        out[q] = c[0];
        out[q + 1] = c[1];
        out[q + 2] = c[2];
      } else if (tint) {
        const l = 4 * v;
        if (lut[l + 3] === 0) continue;
        // values are 0..255, so floor(x + 0.5) by truncation is Math.round
        out[q] = (out[q] + a * (lut[l] - out[q]) + 0.5) | 0;
        out[q + 1] = (out[q + 1] + a * (lut[l + 1] - out[q + 1]) + 0.5) | 0;
        out[q + 2] = (out[q + 2] + a * (lut[l + 2] - out[q + 2]) + 0.5) | 0;
      }
    }
  }
}

export interface ComposeOptions {
  palette: TerrainPalette;
  /** Planet radius, metres (default Earth, 6 371 km). */
  radiusM?: number;
  exaggeration?: number;
  azimuthDeg?: number;
  altitudeDeg?: number;
  /** Draw src.regions in this style (tint and borders). */
  regions?: RegionStyle;
}

/** Same shape as the GlobeViewer's RgbaImage. */
export interface RgbaPixels {
  width: number;
  height: number;
  data: Uint8Array;
}

export const EARTH_RADIUS_M = 6_371_000;

/** Planet radius in metres from params' radiusRE (Earth radii); Earth's radius when that is not a positive number. */
export function planetRadiusM(radiusRE: number): number {
  return Number.isFinite(radiusRE) && radiusRE > 0 ? radiusRE * EARTH_RADIUS_M : EARTH_RADIUS_M;
}
export const HILLSHADE_EXAGGERATION = 20;
export const SHADE_MIN = 0.4;
export const SHADE_MAX = 1.35;

const DEG = Math.PI / 180;

function rampIndex(r: ColorRamp, v: number): number {
  const t = (v - r.lo) / (r.hi - r.lo);
  return 3 * Math.max(0, Math.min(r.n - 1, Math.round(t * (r.n - 1))));
}

/** RGB (and a filler byte) per elevation -32768..32767 at one sea level: the ramps, looked up once instead of per cell. */
interface TintTable { ocean: ColorRamp; land: ColorRamp; seaLevelM: number; bytes: Uint8Array }
let tintMemo: TintTable | null = null;

/** The tint of every Int16 elevation; the last table is kept (a brush stroke composes many times at one sea level). */
function tintTable(p: TerrainPalette, seaLevelM: number): TintTable {
  const m = tintMemo;
  if (m && m.ocean === p.ocean && m.land === p.land && m.seaLevelM === seaLevelM) return m;
  const bytes = m?.bytes ?? new Uint8Array(65536 * 4);
  for (let v = -32768, q = 0; v < 32768; v++, q += 4) {
    const land = v > seaLevelM, ramp = land ? p.land : p.ocean, c = rampIndex(ramp, land ? v - seaLevelM : seaLevelM - v);
    bytes[q] = ramp.lut[c];
    bytes[q + 1] = ramp.lut[c + 1];
    bytes[q + 2] = ramp.lut[c + 2];
  }
  return (tintMemo = { ocean: p.ocean, land: p.land, seaLevelM, bytes });
}

function checkRamp(name: string, r: ColorRamp): void {
  if (!(r.n >= 1) || r.lut.length < 3 * r.n || !(r.hi > r.lo)) throw new RangeError(`palette.${name}: needs n >= 1, 3n LUT entries and hi > lo`);
}

/**
 * Writes rows j0 ≤ j < j1 of the RGBA image of `src` into `out` (width * height * 4 bytes). The range is clamped to
 * the grid. Throws RangeError on wrong array lengths, a non-finite range or invalid options.
 */
export function composeRows(src: ComposeSource, opts: ComposeOptions, out: Uint8Array, j0: number, j1: number): void {
  const { width: w, height: h } = src.grid;
  if (src.elevation.length !== w * h) throw new RangeError(`elevation has ${src.elevation.length} cells, the grid ${w * h}`);
  if (out.length !== w * h * 4) throw new RangeError(`out has ${out.length} bytes, needs ${w * h * 4}`);
  if (!Number.isFinite(j0) || !Number.isFinite(j1)) throw new RangeError(`row range ${j0}..${j1} is not finite`);
  const { ocean, land } = opts.palette;
  checkRamp('ocean', ocean);
  checkRamp('land', land);
  const R = opts.radiusM ?? EARTH_RADIUS_M, z = opts.exaggeration ?? HILLSHADE_EXAGGERATION;
  const az = (opts.azimuthDeg ?? 315) * DEG, alt = (opts.altitudeDeg ?? 45) * DEG;
  if (!(R > 0) || !(z >= 0) || !Number.isFinite(az) || !(alt > 0 && alt <= Math.PI / 2)) throw new RangeError('radiusM > 0, exaggeration >= 0, 0 < altitudeDeg <= 90 required');
  // light vector in (east, north, up)
  const lx = Math.cos(alt) * Math.sin(az), ly = Math.cos(alt) * Math.cos(az), lz = Math.sin(alt);
  const e = src.elevation, sea = src.seaLevelM, half = w / 2;
  const tint = tintTable(opts.palette, sea), rgb = tint.bytes;
  const dy2 = 2 * R * (Math.PI / h); // twice the north-south cell distance
  const a = Math.max(0, Math.floor(j0)), b = Math.min(h, Math.ceil(j1));
  for (let j = a; j < b; j++) {
    const dx2 = 2 * R * Math.cos(rowLat(src.grid, j) * DEG) * ((2 * Math.PI) / w);
    const row = j * w, last = row + w - 1;
    for (let k = row; k <= last; k++) {
      const v = e[k], q = 4 * k, c = 4 * (v + 32768);
      let r = rgb[c], gr = rgb[c + 1], bl = rgb[c + 2];
      if (v > sea) {
        // the surface: the sea counts as flat at sea level
        let east = e[k === last ? row : k + 1], west = e[k === row ? last : k - 1];
        const across = k - row < half ? k + half : k - half; // same row, half a turn round: the neighbour beyond the pole
        let north = e[j > 0 ? k - w : across], south = e[j < h - 1 ? k + w : across];
        if (east < sea) east = sea;
        if (west < sea) west = sea;
        if (north < sea) north = sea;
        if (south < sea) south = sea;
        if (east !== west || north !== south) {
          const gx = (z * (east - west)) / dx2, gy = (z * (north - south)) / dy2;
          const f = Math.max(SHADE_MIN, Math.min(SHADE_MAX, (lz - gx * lx - gy * ly) / Math.sqrt(1 + gx * gx + gy * gy) / lz));
          r = Math.min(255, (r * f + 0.5) | 0);
          gr = Math.min(255, (gr * f + 0.5) | 0);
          bl = Math.min(255, (bl * f + 0.5) | 0);
        }
      }
      out[q] = r;
      out[q + 1] = gr;
      out[q + 2] = bl;
      out[q + 3] = 255;
    }
  }
  if (opts.regions && src.regions) drawRegions(src.grid, src.regions, opts.regions, out, a, b);
}

/** The whole RGBA image of `src`. */
export function composeImage(src: ComposeSource, opts: ComposeOptions): RgbaPixels {
  const { width, height } = src.grid;
  const data = new Uint8Array(width * height * 4);
  composeRows(src, opts, data, 0, height);
  return { width, height, data };
}

/** Rows whose pixels depend on rows j0 ≤ j < j1 (one row of hillshade neighbours each side), clamped to the grid. */
export function affectedRows(g: Grid, j0: number, j1: number): [number, number] {
  return [Math.max(0, Math.floor(j0) - 1), Math.min(g.height, Math.ceil(j1) + 1)];
}

/** Display height for a grid of `height` rows under a texture size limit: the largest h ≤ height with 2h ≤ max (≥ 2). */
export function displayHeight(height: number, maxTextureSize: number): number {
  return Math.max(2, Math.min(height, Math.floor(maxTextureSize / 2)));
}

/** Source row sampled by display row jd (nearest cell centre). */
const srcRow = (srcH: number, dstH: number, jd: number) => Math.min(srcH - 1, Math.floor(((jd + 0.5) * srcH) / dstH));

/**
 * Nearest-cell resampling of an elevation raster onto a grid of `height` rows (width 2 × height). With `into`
 * (a previous result), only display rows [jd0, jd1) are rewritten.
 */
export function resampleElevation(
  g: Grid,
  elevation: ArrayLike<number>,
  height: number,
  into?: { grid: Grid; elevation: Int16Array },
  jd0 = 0,
  jd1 = height,
): { grid: Grid; elevation: Int16Array } {
  if (elevation.length !== g.width * g.height) throw new RangeError(`elevation has ${elevation.length} cells, the grid ${g.width * g.height}`);
  const dst = into ?? { grid: makeGrid(2 * height, height), elevation: new Int16Array(2 * height * height) };
  if (dst.grid.height !== height) throw new RangeError(`into has ${dst.grid.height} rows, expected ${height}`);
  const wd = dst.grid.width, cols = new Int32Array(wd);
  for (let i = 0; i < wd; i++) cols[i] = Math.min(g.width - 1, Math.floor(((i + 0.5) * g.width) / wd));
  for (let jd = Math.max(0, jd0); jd < Math.min(height, jd1); jd++) {
    const r = srcRow(g.height, height, jd) * g.width, o = jd * wd;
    for (let i = 0; i < wd; i++) dst.elevation[o + i] = elevation[r + cols[i]];
  }
  return dst;
}

/** Nearest-cell resampling of a Uint16 layer (regions) onto `height` rows, as resampleElevation; with `into`, only rows [jd0, jd1). */
export function resampleLayer(g: Grid, layer: ArrayLike<number>, height: number, into?: Uint16Array, jd0 = 0, jd1 = height): Uint16Array {
  if (layer.length !== g.width * g.height) throw new RangeError(`layer has ${layer.length} cells, the grid ${g.width * g.height}`);
  const wd = 2 * height, dst = into ?? new Uint16Array(wd * height);
  if (dst.length !== wd * height) throw new RangeError(`into has ${dst.length} cells, expected ${wd * height}`);
  const cols = new Int32Array(wd);
  for (let i = 0; i < wd; i++) cols[i] = Math.min(g.width - 1, Math.floor(((i + 0.5) * g.width) / wd));
  for (let jd = Math.max(0, jd0); jd < Math.min(height, jd1); jd++) {
    const r = srcRow(g.height, height, jd) * g.width, o = jd * wd;
    for (let i = 0; i < wd; i++) dst[o + i] = layer[r + cols[i]];
  }
  return dst;
}

/** Display rows whose sampled source row lies in [j0, j1) (for resampleElevation with `into`). */
export function displayRowsFor(srcH: number, dstH: number, j0: number, j1: number): [number, number] {
  if (srcH === dstH) return [Math.max(0, j0), Math.min(srcH, j1)];
  let a = Math.max(0, Math.floor((j0 * dstH) / srcH) - 1), b = Math.min(dstH, Math.ceil((j1 * dstH) / srcH) + 1);
  while (a < b && srcRow(srcH, dstH, a) < j0) a++;
  while (b > a && srcRow(srcH, dstH, b - 1) >= j1) b--;
  return [a, b];
}
