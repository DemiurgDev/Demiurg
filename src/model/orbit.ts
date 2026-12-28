// Kepler-Bahn des Planeten um die Hauptsonne und Bahn der Gaststerne.

export function solveKepler(M: number, e: number): number {
  // Newton-Iteration für E − e·sin E = M
  let E = e < 0.8 ? M : Math.PI;
  for (let k = 0; k < 30; k++) {
    const f = E - e * Math.sin(E) - M;
    const d = 1 - e * Math.cos(E);
    const dE = f / d;
    E -= dE;
    if (Math.abs(dE) < 1e-13) break;
  }
  return E;
}

export function trueFromEccentric(E: number, e: number): number {
  return 2 * Math.atan2(Math.sqrt(1 + e) * Math.sin(E / 2), Math.sqrt(1 - e) * Math.cos(E / 2));
}

export function eccentricFromTrue(nu: number, e: number): number {
  return 2 * Math.atan2(Math.sqrt(1 - e) * Math.sin(nu / 2), Math.sqrt(1 + e) * Math.cos(nu / 2));
}

export interface SeasonState {
  /** ekliptikale Länge der Sonne (Bahnlänge), rad; 0 = Frühlings-Tagundnachtgleiche Nord */
  lambda: number;
  /** Abstand r/a */
  rOverA: number;
}

/**
 * Jahreszeitlicher Zustand zur Zeit t (Bruchteil des Jahres ab Frühlings-Tagundnachtgleiche).
 * perihelionLon: ekliptikale Länge der Sonne im Perihel (rad).
 */
export function seasonState(t: number, e: number, perihelionLon: number): SeasonState {
  if (e < 1e-9) {
    return { lambda: wrap2pi(2 * Math.PI * t), rOverA: 1 };
  }
  const nu0 = -perihelionLon;
  const E0 = eccentricFromTrue(nu0, e);
  const M0 = E0 - e * Math.sin(E0);
  const M = M0 + 2 * Math.PI * t;
  const E = solveKepler(wrapPi(M), e);
  const nu = trueFromEccentric(E, e);
  return { lambda: wrap2pi(nu + perihelionLon), rOverA: 1 - e * Math.cos(E) };
}

/** Zeitpunkt (Jahresbruchteil ab Frühlingspunkt), an dem die Sonne die Länge λ erreicht. */
export function timeOfLongitude(lambda: number, e: number, perihelionLon: number): number {
  if (e < 1e-9) return wrap2pi(lambda) / (2 * Math.PI);
  const mean = (nu: number) => {
    const E = eccentricFromTrue(nu, e);
    return E - e * Math.sin(E);
  };
  const M0 = mean(-perihelionLon);
  const M1 = mean(lambda - perihelionLon);
  let dt = (M1 - M0) / (2 * Math.PI);
  dt -= Math.floor(dt);
  return dt;
}

export function wrap2pi(x: number): number {
  const t = 2 * Math.PI;
  return ((x % t) + t) % t;
}

export function wrapPi(x: number): number {
  return wrap2pi(x + Math.PI) - Math.PI;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/**
 * Position eines Körpers auf einer Kepler-Bahn im ekliptikalen System
 * (x zum Frühlingspunkt, z zum ekliptikalen Nordpol), in Einheiten der Halbachse.
 * phase: 0..1 Bahnphase ab Periastron.
 */
export function keplerPosition(
  phase: number,
  e: number,
  incl: number,
  node: number,
  argPeri: number,
): { pos: Vec3; r: number; nu: number } {
  const M = 2 * Math.PI * phase;
  const E = solveKepler(wrapPi(M), e);
  const nu = trueFromEccentric(E, e);
  const r = 1 - e * Math.cos(E);
  const u = argPeri + nu; // Argument der Breite
  const cosO = Math.cos(node);
  const sinO = Math.sin(node);
  const cosi = Math.cos(incl);
  const sini = Math.sin(incl);
  const cu = Math.cos(u);
  const su = Math.sin(u);
  return {
    pos: {
      x: r * (cosO * cu - sinO * su * cosi),
      y: r * (sinO * cu + cosO * su * cosi),
      z: r * (su * sini),
    },
    r,
    nu,
  };
}

/** Ekliptikale Koordinaten → Äquatorkoordinaten des Planeten (Drehung um x um ε). */
export function eclipticToEquatorial(v: Vec3, eps: number): Vec3 {
  const c = Math.cos(eps);
  const s = Math.sin(eps);
  return { x: v.x, y: c * v.y - s * v.z, z: s * v.y + c * v.z };
}

export function norm(v: Vec3): number {
  return Math.hypot(v.x, v.y, v.z);
}
