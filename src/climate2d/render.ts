// render: per-cell fields -> RGBA pixels for the map layer of the GlobeViewer (same layout as src/map/compose.ts:
// row 0 north, row-major RGBA, alpha 255).
// Contract: pure, no colours of its own: the caller passes ramps and flat colours (the app takes them from
// src/ui/colors.ts). Land cells that touch the sea (4 neighbours, longitude wraps) are darkened by COAST_SHADE
// so the coastline stays readable on a field that is smooth across it.
// Not captured: relief shading (the terrain layer has it), anything between cells.
import type { ColorRamp, RgbaPixels } from '../map';
import type { MapSource } from './derive';

export type Rgb = readonly [number, number, number];
/** Brightness factor of land cells on the coast. */
export const COAST_SHADE = 0.6;

function coastMask(src: MapSource): Uint8Array {
  const { width: W, height: H, elevation, seaLevelM } = src;
  const coast = new Uint8Array(W * H);
  const sea = (k: number): boolean => !(elevation[k] > seaLevelM);
  for (let j = 0; j < H; j++) {
    const off = j * W;
    for (let i = 0; i < W; i++) {
      const k = off + i;
      if (sea(k)) continue;
      if (sea(off + ((i + 1) % W)) || sea(off + ((i + W - 1) % W)) || (j > 0 && sea(k - W)) || (j < H - 1 && sea(k + W))) coast[k] = 1;
    }
  }
  return coast;
}

function paint(src: MapSource, colorOf: (k: number, put: (r: number, g: number, b: number) => void) => void): RgbaPixels {
  const { width: W, height: H } = src;
  const data = new Uint8Array(W * H * 4);
  const coast = coastMask(src);
  let o = 0;
  let shade = 1;
  const put = (r: number, g: number, b: number): void => {
    data[o] = r * shade;
    data[o + 1] = g * shade;
    data[o + 2] = b * shade;
    data[o + 3] = 255;
  };
  for (let k = 0; k < W * H; k++, o += 4) {
    shade = coast[k] ? COAST_SHADE : 1;
    colorOf(k, put);
  }
  return { width: W, height: H, data };
}

export interface ScalarStyle {
  ramp: ColorRamp;
  /** Colour of cells whose value is NaN. */
  blank: Rgb;
  /** Cells below `below.limit` take the flat colour `below.color` instead of the ramp. */
  below?: { limit: number; color: Rgb };
}

/** A scalar per cell on a colour ramp (clamped at its ends). */
export function composeScalar(src: MapSource, values: ArrayLike<number>, style: ScalarStyle): RgbaPixels {
  if (values.length !== src.width * src.height) throw new RangeError('composeScalar: field and map differ in size');
  const { ramp, blank, below } = style;
  const { lut, n, lo, hi } = ramp;
  return paint(src, (k, put) => {
    const v = values[k];
    if (v !== v) return put(blank[0], blank[1], blank[2]);
    if (below && v < below.limit) return put(below.color[0], below.color[1], below.color[2]);
    const q = 3 * Math.max(0, Math.min(n - 1, Math.round(((v - lo) / (hi - lo)) * (n - 1))));
    put(lut[q], lut[q + 1], lut[q + 2]);
  });
}

/** A class per cell (0..colors.length - 1) in flat colours; a class without a colour takes colors[0]. */
export function composeClasses(src: MapSource, classes: ArrayLike<number>, colors: readonly Rgb[]): RgbaPixels {
  if (classes.length !== src.width * src.height) throw new RangeError('composeClasses: field and map differ in size');
  return paint(src, (k, put) => {
    const c = colors[classes[k]] ?? colors[0];
    put(c[0], c[1], c[2]);
  });
}

/** `img` at `height` rows (and 2 * height columns), nearest cell; returns `img` itself when the size is the same. */
export function resampleRgba(img: RgbaPixels, height: number): RgbaPixels {
  if (height === img.height) return img;
  const W = height * 2, H = height;
  const data = new Uint8Array(W * H * 4);
  const src32 = new Uint32Array(img.data.buffer, img.data.byteOffset, img.width * img.height);
  const dst32 = new Uint32Array(data.buffer);
  for (let j = 0; j < H; j++) {
    const sj = Math.min(img.height - 1, Math.floor(((j + 0.5) * img.height) / H));
    for (let i = 0; i < W; i++) dst32[j * W + i] = src32[sj * img.width + Math.min(img.width - 1, Math.floor(((i + 0.5) * img.width) / W))];
  }
  return { width: W, height: H, data };
}
