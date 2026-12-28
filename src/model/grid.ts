// Breitengitter: Bänder gleicher Breite (Standard 2°), Finite-Volumen-Gewichte.
import { DEG } from './constants';

export interface Grid {
  nb: number;
  bandDeg: number;
  dPhi: number;
  /** Bandmitten in Grad und rad */
  latDeg: Float64Array;
  phi: Float64Array;
  sinPhi: Float64Array;
  cosPhi: Float64Array;
  /** Flächenanteil des Bandes an der Kugel (Summe 1) */
  area: Float64Array;
  /** sin φ₊ − sin φ₋ (für den Diffusionsoperator) */
  wRaw: Float64Array;
  /** cos φ an der Bandgrenze / Δφ; Index k = Grenze unterhalb Band k, Länge nb+1 */
  edge: Float64Array;
}

export function makeGrid(bandDeg = 2): Grid {
  const nb = Math.round(180 / bandDeg);
  const dPhi = bandDeg * DEG;
  const latDeg = new Float64Array(nb);
  const phi = new Float64Array(nb);
  const sinPhi = new Float64Array(nb);
  const cosPhi = new Float64Array(nb);
  const area = new Float64Array(nb);
  const wRaw = new Float64Array(nb);
  const edge = new Float64Array(nb + 1);
  for (let i = 0; i < nb; i++) {
    const lat = -90 + bandDeg * (i + 0.5);
    latDeg[i] = lat;
    phi[i] = lat * DEG;
    sinPhi[i] = Math.sin(phi[i]);
    cosPhi[i] = Math.cos(phi[i]);
    const lo = (-90 + bandDeg * i) * DEG;
    const hi = (-90 + bandDeg * (i + 1)) * DEG;
    wRaw[i] = Math.sin(hi) - Math.sin(lo);
    area[i] = wRaw[i] / 2;
  }
  for (let k = 0; k <= nb; k++) {
    const pe = (-90 + bandDeg * k) * DEG;
    edge[k] = k === 0 || k === nb ? 0 : Math.cos(pe) / dPhi;
  }
  return { nb, bandDeg, dPhi, latDeg, phi, sinPhi, cosPhi, area, wRaw, edge };
}

/** Flächengewichtetes Mittel über alle Bänder. */
export function globalMean(grid: Grid, v: ArrayLike<number>): number {
  let s = 0;
  for (let i = 0; i < grid.nb; i++) s += grid.area[i] * v[i];
  return s;
}

/** Index des Bandes, das die Breite enthält. */
export function bandIndex(grid: Grid, latDeg: number): number {
  const i = Math.floor((latDeg + 90) / grid.bandDeg);
  return Math.max(0, Math.min(grid.nb - 1, i));
}

/** Lineare Interpolation eines Bandfeldes auf eine Breite. */
export function interpLat(grid: Grid, v: ArrayLike<number>, latDeg: number): number {
  const x = (latDeg + 90) / grid.bandDeg - 0.5;
  if (x <= 0) return v[0];
  if (x >= grid.nb - 1) return v[grid.nb - 1];
  const i = Math.floor(x);
  const f = x - i;
  return v[i] * (1 - f) + v[i + 1] * f;
}
