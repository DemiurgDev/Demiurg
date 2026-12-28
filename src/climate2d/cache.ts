// cache: what `cache/climate.json` of a world file holds (docs/ARCHITECTURE.md): the band tables of the model run
// and the continentality weight w, so that a reader without the model (the Obsidian plugin) can rebuild the 2D
// fields with prepareDownscale.
// Contract: pure; encodeClimateCache returns plain JSON data, decodeClimateCache returns null for anything it
// cannot use (absent, another version, another input, malformed). The cache is derived data: dropping it loses
// nothing, and the container treats it as opaque.
// Layout (version 1):
//   version, modelVersion   CLIMATE_CACHE_VERSION, CACHE_MODEL_VERSION of the writer
//   inputHash               worldInputHash of the world the run read (parameters, sea level, elevation)
//   belts, fetch            wind-belt edges of the run and the FetchOptions that gave w
//   lapseKPerKm             the lapse rate the writer used (information; readers use their own constant)
//   bands                   nb, periods, latDeg and the columns land, sea, coast, inland (°C) and ice (m),
//                           each [period * nb + band], rounded to 0.001
//   w                       width, height, codec "u8-delta-base64", data: w rounded to 1/255, each byte stored as
//                           the difference (mod 256) to its western neighbour (the first column: to the cell
//                           north of it), base64
// Limits: w comes back in steps of 1/255 and the columns in steps of 0.001 K, so fields rebuilt from the cache
// differ from the live ones by up to about 0.1 K where coast and inland columns are far apart. The mean of each
// band still equals the (rounded) land column: prepareDownscale recomputes the offsets from what it is given.
// modelVersion must be raised by hand whenever the model or the field method changes its output (a changed
// golden is the signal); a recalibration of MODEL_DEFAULTS already changes inputHash.
import { type BandTables, type Downscale, LAPSE_K_PER_KM, bandTablesProblem } from './downscale';
import type { FetchOptions, WindBelts } from './fetch';

export const CLIMATE_CACHE_VERSION = 1;
export const CACHE_MODEL_VERSION = 2;
const CODEC = 'u8-delta-base64';
const COLUMNS = ['land', 'sea', 'coast', 'inland', 'ice'] as const;
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** The two characters of every 12-bit half of a triplet, built on first use. */
let PAIRS: string[] | null = null;

function toBase64(b: Uint8Array): string {
  const pairs = (PAIRS ??= Array.from({ length: 4096 }, (_, v) => B64[v >> 6] + B64[v & 63]));
  const parts: string[] = [], whole = b.length - (b.length % 3);
  let chunk = '';
  for (let i = 0; i < whole; i += 3) {
    chunk += pairs[(b[i] << 4) | (b[i + 1] >> 4)] + pairs[((b[i + 1] & 15) << 8) | b[i + 2]];
    if (chunk.length >= 8192) {
      parts.push(chunk);
      chunk = '';
    }
  }
  if (whole < b.length) {
    const n = (b[whole] << 16) | ((b[whole + 1] ?? 0) << 8);
    chunk += pairs[n >> 12] + (whole + 1 < b.length ? B64[(n >> 6) & 63] : '=') + '=';
  }
  parts.push(chunk);
  return parts.join('');
}

function fromBase64(s: string, length: number): Uint8Array | null {
  if (s.length !== 4 * Math.ceil(length / 3)) return null;
  const out = new Uint8Array(length);
  const val = new Int16Array(128).fill(-1);
  for (let i = 0; i < 64; i++) val[B64.charCodeAt(i)] = i;
  let o = 0;
  for (let i = 0; i < s.length; i += 4) {
    let n = 0;
    for (let k = 0; k < 4; k++) {
      const c = s.charCodeAt(i + k);
      const v = c < 128 ? val[c] : -1;
      if (v < 0 && !(c === 61 && i + k >= s.length - 2)) return null;
      n = (n << 6) | Math.max(0, v);
    }
    if (o < length) out[o++] = n >> 16;
    if (o < length) out[o++] = (n >> 8) & 255;
    if (o < length) out[o++] = n & 255;
  }
  return out;
}

export interface ClimateCacheMeta {
  inputHash: string;
  belts: WindBelts;
  fetch: FetchOptions;
}

/** The cache entry for the fields `d` of the run whose input is `meta.inputHash`. */
export function encodeClimateCache(d: Downscale, meta: ClimateCacheMeta): Record<string, unknown> {
  const { width: W, height: H } = d.grid;
  const q = new Uint8Array(W * H);
  let prevRowStart = 0;
  for (let j = 0; j < H; j++) {
    let prev = prevRowStart;
    for (let i = 0; i < W; i++) {
      const v = Math.round(Math.min(1, Math.max(0, d.w[j * W + i])) * 255);
      q[j * W + i] = (v - prev) & 255;
      prev = v;
      if (i === 0) prevRowStart = v;
    }
  }
  const t = d.tables;
  const round = (v: Float64Array): number[] => Array.from(v, (x) => Math.round(x * 1000) / 1000);
  return {
    version: CLIMATE_CACHE_VERSION,
    modelVersion: CACHE_MODEL_VERSION,
    inputHash: meta.inputHash,
    belts: { hadleyDeg: meta.belts.hadleyDeg, ferrelDeg: meta.belts.ferrelDeg },
    fetch: { ...meta.fetch },
    lapseKPerKm: LAPSE_K_PER_KM,
    bands: { nb: t.nb, periods: t.periods, latDeg: t.latDeg.slice(), land: round(t.land), sea: round(t.sea), coast: round(t.coast), inland: round(t.inland), ice: round(t.ice) },
    w: { width: W, height: H, codec: CODEC, data: toBase64(q) },
  };
}

export interface ClimateCacheContent {
  tables: BandTables;
  w: Float32Array;
  belts: WindBelts;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const nums = (v: unknown, n: number): Float64Array | null =>
  Array.isArray(v) && v.length === n && v.every((x) => typeof x === 'number' && Number.isFinite(x)) ? Float64Array.from(v as number[]) : null;

/**
 * Band tables and w of a cache entry, or null when it is absent, of another version, written for another input
 * (`expect.inputHash`) or another grid, or malformed. Pass the result to prepareDownscale with the world's map.
 */
export function decodeClimateCache(cache: unknown, expect: { inputHash: string; width: number; height: number }): ClimateCacheContent | null {
  if (!isObj(cache) || cache.version !== CLIMATE_CACHE_VERSION || cache.modelVersion !== CACHE_MODEL_VERSION) return null;
  if (cache.inputHash !== expect.inputHash) return null;
  const { bands, w, belts } = cache;
  if (!isObj(bands) || !isObj(w) || !isObj(belts)) return null;
  if (w.width !== expect.width || w.height !== expect.height || w.codec !== CODEC || typeof w.data !== 'string') return null;
  if (typeof belts.hadleyDeg !== 'number' || typeof belts.ferrelDeg !== 'number') return null;
  const nb = bands.nb, periods = bands.periods;
  if (typeof nb !== 'number' || typeof periods !== 'number' || !Number.isInteger(nb) || !Number.isInteger(periods) || nb < 2 || periods < 1 || nb * periods > 1e6) return null;
  const latDeg = nums(bands.latDeg, nb);
  const cols = COLUMNS.map((k) => nums(bands[k], nb * periods));
  if (!latDeg || cols.some((c) => !c)) return null;
  const [land, sea, coast, inland, ice] = cols as Float64Array[];
  const tables: BandTables = { nb, periods, latDeg: Array.from(latDeg), land, sea, coast, inland, ice };
  if (bandTablesProblem(tables)) return null;
  const W = expect.width, H = expect.height;
  const q = fromBase64(w.data, W * H);
  if (!q) return null;
  const out = new Float32Array(W * H);
  let prevRowStart = 0;
  for (let j = 0; j < H; j++) {
    let prev = prevRowStart;
    for (let i = 0; i < W; i++) {
      const v = (prev + q[j * W + i]) & 255;
      out[j * W + i] = v / 255;
      prev = v;
      if (i === 0) prevRowStart = v;
    }
  }
  return { tables, w: out, belts: { hadleyDeg: belts.hadleyDeg, ferrelDeg: belts.ferrelDeg } };
}
