// Equirectangular map grid: cell index, cell centre latitude/longitude, unit vector, area weights.
// Contract: pure functions, no DOM, no allocation beyond the returned arrays.
// Conventions (fixed; the world file stores rasters in this order):
// - width = 2 * height, so every cell spans the same angle in latitude and longitude;
// - row j = 0 is the northernmost row (its top edge is +90°), column i = 0 starts at -180°;
// - index = j * width + i;
// - unit vector, y up: x = cos φ cos λ, y = sin φ, z = -cos φ sin λ (lon 0 on the equator is +x,
//   north pole +y, lon +90° is -z; east × north = outward, a right-handed frame). The legacy globe
//   (src/three/globe.ts) builds z-up vectors; whoever joins the two converts explicitly;
// - a cell's area on the unit sphere is (sin φ_top - sin φ_bottom) * 2π / width, so all cells sum to 4π.

export interface Grid {
  readonly width: number;
  readonly height: number;
}

/** Largest supported height (0.0417° cells); keeps a layer under 100 MB. */
export const MAX_GRID_HEIGHT = 4320;

/** Why a grid size is invalid, or null when it is valid. */
export function gridProblem(width: unknown, height: unknown): string | null {
  if (!Number.isInteger(height) || !Number.isInteger(width)) return 'width and height must be integers';
  const h = height as number, w = width as number;
  if (h < 2 || h > MAX_GRID_HEIGHT) return `height must be between 2 and ${MAX_GRID_HEIGHT}, got ${h}`;
  if (w !== 2 * h) return `width must be twice the height, got ${w}x${h}`;
  return null;
}

/** A validated grid; throws RangeError on an invalid size. */
export function makeGrid(width: number, height: number): Grid {
  const p = gridProblem(width, height);
  if (p) throw new RangeError(p);
  return { width, height };
}

export function cellCount(g: Grid): number {
  return g.width * g.height;
}

export function cellIndex(g: Grid, i: number, j: number): number {
  return j * g.width + i;
}

/** Latitude of the centre of row j, degrees. */
export function rowLat(g: Grid, j: number): number {
  return 90 - ((j + 0.5) * 180) / g.height;
}

/** Longitude of the centre of column i, degrees in (-180, 180). */
export function colLon(g: Grid, i: number): number {
  return -180 + ((i + 0.5) * 360) / g.width;
}

/** Width of a cell at the equator, km (also its height everywhere), on a planet of radius `radiusM`. */
export function cellKm(height: number, radiusM: number): number {
  return (Math.PI * radiusM) / height / 1000;
}

/** Cell containing a point; longitude wraps, latitude is clamped to the poles. */
export function cellAt(g: Grid, latDeg: number, lonDeg: number): { i: number; j: number; index: number } {
  const j = Math.min(g.height - 1, Math.max(0, Math.floor(((90 - latDeg) / 180) * g.height)));
  let u = (((lonDeg + 180) / 360) % 1 + 1) % 1;
  if (u >= 1) u = 0;
  const i = Math.min(g.width - 1, Math.floor(u * g.width));
  return { i, j, index: j * g.width + i };
}

/** Unit vector of a point given in degrees (convention in the header). */
export function latLonToVector(latDeg: number, lonDeg: number): [number, number, number] {
  const phi = (latDeg * Math.PI) / 180, lam = (lonDeg * Math.PI) / 180;
  const c = Math.cos(phi);
  return [c * Math.cos(lam), Math.sin(phi), -c * Math.sin(lam)];
}

/** Unit vector of the centre of cell (i, j). */
export function cellVector(g: Grid, i: number, j: number): [number, number, number] {
  return latLonToVector(rowLat(g, j), colLon(g, i));
}

/** Area of one cell of row j on the unit sphere (steradians). */
export function rowCellArea(g: Grid, j: number): number {
  const top = ((90 - (j * 180) / g.height) * Math.PI) / 180;
  const bottom = ((90 - ((j + 1) * 180) / g.height) * Math.PI) / 180;
  return ((Math.sin(top) - Math.sin(bottom)) * 2 * Math.PI) / g.width;
}

/** Per-row cell area on the unit sphere (length height); width * sum = 4π. */
export function rowCellAreas(g: Grid): Float64Array {
  const a = new Float64Array(g.height);
  for (let j = 0; j < g.height; j++) a[j] = rowCellArea(g, j);
  return a;
}

/** Per-row area weight that sums to 1 over all cells (cell area / 4π). */
export function rowWeights(g: Grid): Float64Array {
  const a = rowCellAreas(g);
  for (let j = 0; j < a.length; j++) a[j] /= 4 * Math.PI;
  return a;
}
