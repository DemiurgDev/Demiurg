// Einstrahlung oben in der Atmosphäre (Tagesmittel), mit Ringschatten.
import type { Grid } from './grid';
import { seasonState } from './orbit';
import { DEG } from './constants';

export interface RingGeom {
  enabled: boolean;
  /** Radien in Planetenradien */
  rIn: number;
  rOut: number;
  /** Transmission bei senkrechtem Durchgang */
  tNormal: number;
  /** schräger Lichtweg (T^(1/sin|δ|)) */
  slant: boolean;
}

export const NO_RING: RingGeom = { enabled: false, rIn: 0, rOut: 0, tNormal: 1, slant: false };

/** Transmission des Rings für einen Lichtweg mit Sonnenhöhe |δ| über der Ringebene. */
export function ringPathTransmission(ring: RingGeom, sinD: number): number {
  if (!ring.slant) return ring.tNormal;
  const s = Math.abs(sinD);
  if (s < 1e-6) return 0;
  return Math.pow(ring.tNormal, 1 / s);
}

/**
 * Faktor, mit dem der Strahl vom Oberflächenpunkt (Breite φ, Stundenwinkel h) zur Sonne
 * (Deklination δ) durch den Ring geschwächt wird. 1 = frei.
 * Koordinaten: z = Nordpol, Sonne in der x-z-Ebene, Punkt auf der Einheitskugel.
 */
export function ringFactor(
  sinPhi: number,
  cosPhi: number,
  cosH: number,
  sinH: number,
  sinD: number,
  cosD: number,
  ring: RingGeom,
  tPath: number,
): number {
  if (!ring.enabled) return 1;
  // Der Strahl schneidet die Äquatorebene nur, wenn φ und δ verschiedene Vorzeichen haben.
  if (sinPhi * sinD >= 0) return 1;
  const t = -sinPhi / sinD;
  const x = cosPhi * cosH + t * cosD;
  const y = cosPhi * sinH;
  const r2 = x * x + y * y;
  if (r2 >= ring.rIn * ring.rIn && r2 <= ring.rOut * ring.rOut) return tPath;
  return 1;
}

/** Halbtagsbogen h₀ (rad) mit Polartag/Polarnacht. */
export function halfDayArc(sinPhi: number, cosPhi: number, sinD: number, cosD: number): number {
  if (cosPhi < 1e-12) return sinPhi * sinD > 0 ? Math.PI : 0;
  if (cosD < 1e-12) return sinPhi * sinD > 0 ? Math.PI : 0;
  const c = -(sinPhi / cosPhi) * (sinD / cosD);
  if (c >= 1) return 0;
  if (c <= -1) return Math.PI;
  return Math.acos(c);
}

export interface DailyInsolation {
  /** mit Ring, W/m² */
  q: number;
  /** ohne Ring, W/m² */
  qFree: number;
  /** Halbtagsbogen, rad */
  h0: number;
}

/**
 * Tagesmittel der Einstrahlung oben in der Atmosphäre.
 * S: Fluss senkrecht zur Strahlrichtung (W/m²) am Ort des Planeten.
 * Mit Ring wird numerisch über den lichten Tag integriert (2·halfSteps Stützstellen).
 */
export function dailyInsolation(
  sinPhi: number,
  cosPhi: number,
  sinD: number,
  cosD: number,
  S: number,
  ring: RingGeom,
  halfSteps = 48,
): DailyInsolation {
  const h0 = halfDayArc(sinPhi, cosPhi, sinD, cosD);
  if (h0 <= 0) return { q: 0, qFree: 0, h0 };
  const qFree = (S / Math.PI) * (h0 * sinPhi * sinD + cosPhi * cosD * Math.sin(h0));
  if (!ring.enabled || sinPhi * sinD >= 0) return { q: qFree, qFree, h0 };
  const tPath = ringPathTransmission(ring, sinD);
  // Mittelpunktsregel über [0, h0], symmetrisch in h. Verhältnis gegen dieselbe Quadratur
  // ohne Ring, damit der Quadraturfehler herausfällt.
  let sumMu = 0;
  let sumMuT = 0;
  const dh = h0 / halfSteps;
  for (let k = 0; k < halfSteps; k++) {
    const h = (k + 0.5) * dh;
    const cosH = Math.cos(h);
    const mu = sinPhi * sinD + cosPhi * cosD * cosH;
    if (mu <= 0) continue;
    const f = ringFactor(sinPhi, cosPhi, cosH, Math.sin(h), sinD, cosD, ring, tPath);
    sumMu += mu;
    sumMuT += mu * f;
  }
  const ratio = sumMu > 0 ? sumMuT / sumMu : 1;
  return { q: qFree * ratio, qFree, h0 };
}

export interface InsolationTable {
  days: number;
  nb: number;
  /** [d*nb + i] W/m² mit Ring */
  q: Float64Array;
  /** ohne Ring */
  qFree: Float64Array;
  /** Tageslänge in Stunden */
  dayLength: Float64Array;
  /** Deklination der Sonne je Tag, Grad */
  declDeg: Float64Array;
  /** Bahnlänge je Tag, Grad */
  lambdaDeg: Float64Array;
  /** Abstandsfaktor (a/r)² je Tag */
  distFactor: Float64Array;
}

export interface SunGeometry {
  obliquity: number; // rad
  eccentricity: number;
  perihelionLon: number; // rad
  S0: number; // W/m² bei r = a
  dayHours: number;
}

export function insolationTable(grid: Grid, sun: SunGeometry, ring: RingGeom, days: number, ringSteps = 96): InsolationTable {
  const nb = grid.nb;
  const q = new Float64Array(days * nb);
  const qFree = new Float64Array(days * nb);
  const dayLength = new Float64Array(days * nb);
  const declDeg = new Float64Array(days);
  const lambdaDeg = new Float64Array(days);
  const distFactor = new Float64Array(days);
  const sinEps = Math.sin(sun.obliquity);
  for (let d = 0; d < days; d++) {
    const st = seasonState((d + 0.5) / days, sun.eccentricity, sun.perihelionLon);
    const sinD = sinEps * Math.sin(st.lambda);
    const cosD = Math.sqrt(1 - sinD * sinD);
    const f = 1 / (st.rOverA * st.rOverA);
    declDeg[d] = Math.asin(sinD) / DEG;
    lambdaDeg[d] = st.lambda / DEG;
    distFactor[d] = f;
    const S = sun.S0 * f;
    for (let i = 0; i < nb; i++) {
      const r = dailyInsolation(grid.sinPhi[i], grid.cosPhi[i], sinD, cosD, S, ring, Math.max(24, ringSteps >> 1));
      q[d * nb + i] = r.q;
      qFree[d * nb + i] = r.qFree;
      dayLength[d * nb + i] = (r.h0 / Math.PI) * sun.dayHours;
    }
  }
  return { days, nb, q, qFree, dayLength, declDeg, lambdaDeg, distFactor };
}
