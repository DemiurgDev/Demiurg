// Gaststerne: enges Paar auf einer Kepler-Bahn um Hauptsonne + Planet.
// Years here are the planet's own years (periodYears, brightYears); distances are AU. The stability limits
// used here (8 to 10 AU, 33 to 36 AU, Kozai) were worked out for 1 solar mass and a planet at 1 AU: the closest
// approach is compared as a multiple of the planet's distance, the resonance band is not rescaled (validity.ts flags it).
import { DEG, LUX_FULLMOON, LUX_SUN, RAD } from './constants';
import type { Constellation } from './constellation';
import type { GuestParams } from './params';
import { eclipticToEquatorial, keplerPosition, solveKepler, type Vec3 } from './orbit';

/** A warning about the guest orbit: a code with the numbers its sentence needs (src/ui/model-text.ts). */
export type GuestWarning = { level: 'rot' | 'gelb' } & (
  | { code: 'guestResonance' }
  | { code: 'guestKozai'; inclinationDeg: number }
  | { code: 'guestKozaiNear' }
  /** closest approach against the planet's distance: red inside 8, yellow inside 10 planet distances */
  | { code: 'guestApproach'; periAU: number; planetAU: number }
  | { code: 'guestHolmanWiegert'; limitAU: number; planetAU: number }
);

export interface GuestDerived {
  enabled: boolean;
  /** Leuchtkraft des Paars, L☉. Annahme: Hauptreihe L ∝ M⁴ */
  luminosity: number;
  /** Orbital period in the planet's years: P² = a³ / (M_main + M_A + M_B) in Earth years, divided by the length of the planet's year */
  periodYears: number;
  periAU: number;
  apoAU: number;
  /**
   * Fluss in Einheiten von S₀ (1361 W/m²) im Periastron / Apastron (vom Hauptstern aus). Seen from the main star, not
   * from the planet: at the planet the peak is higher (for a pair some 20 AU away by about a quarter at 1 AU).
   */
  fluxMax: number;
  fluxMin: number;
  luxMax: number;
  luxMin: number;
  fullMoonsMax: number;
  fullMoonsMin: number;
  /** Years (the planet's) per orbit with a flux ≥ threshold · maximum */
  brightYears: number;
  /** kritische Bahnhalbachse für den Planeten (Holman & Wiegert 1999), AE */
  holmanWiegertAU: number;
  warnings: GuestWarning[];
}

/**
 * Closest approach of the guest stars against the planet's distance: red inside 8, yellow inside 10 planet
 * distances (8 and 10 AU for a planet at 1 AU), else null. One rule for the model's warning and
 * the eccentricity slider.
 */
export function approachLevel(periAU: number, planetAU: number): 'rot' | 'gelb' | null {
  const rel = periAU / planetAU;
  return rel < 8 ? 'rot' : rel < 10 ? 'gelb' : null;
}

export function guestLuminosity(g: GuestParams): number {
  return Math.pow(g.massA, 4) + Math.pow(g.massB, 4);
}

export function deriveGuest(g: GuestParams, c: Pick<Constellation, 'massMsun' | 'semiMajorAU' | 'yearYears'>): GuestDerived {
  const L = guestLuminosity(g);
  const mTot = c.massMsun + g.massA + g.massB;
  const aP = c.semiMajorAU;
  const P = Math.sqrt(Math.pow(g.semiMajorAU, 3) / mTot) / c.yearYears;
  const q = g.semiMajorAU * (1 - g.eccentricity);
  const Q = g.semiMajorAU * (1 + g.eccentricity);
  const fluxMax = L / (q * q);
  const fluxMin = L / (Q * Q);
  // helle Jahre: r ≤ q/√Schwelle
  const rLim = q / Math.sqrt(Math.max(1e-6, g.brightThreshold));
  let bright = 0;
  if (g.eccentricity > 1e-6) {
    const cosE = (1 - rLim / g.semiMajorAU) / g.eccentricity;
    if (cosE <= -1) bright = P;
    else if (cosE < 1) {
      const E = Math.acos(cosE);
      const M = E - g.eccentricity * Math.sin(E);
      bright = (P * 2 * M) / (2 * Math.PI);
    }
  } else bright = P;
  // Holman & Wiegert (1999), S-Typ-Bahn um den Hauptstern
  const mu = (g.massA + g.massB) / mTot;
  const e = g.eccentricity;
  const hw =
    g.semiMajorAU *
    (0.464 - 0.38 * mu - 0.631 * e + 0.586 * mu * e + 0.15 * e * e - 0.198 * mu * e * e);
  const warnings: GuestDerived['warnings'] = [];
  if (g.semiMajorAU >= 33 && g.semiMajorAU <= 36) warnings.push({ level: 'rot', code: 'guestResonance' });
  if (g.inclinationDeg >= 39) warnings.push({ level: 'rot', code: 'guestKozai', inclinationDeg: g.inclinationDeg });
  else if (g.inclinationDeg >= 35) warnings.push({ level: 'gelb', code: 'guestKozaiNear' });
  const approach = approachLevel(q, aP);
  if (approach) warnings.push({ level: approach, code: 'guestApproach', periAU: q, planetAU: aP });
  if (hw < aP) warnings.push({ level: 'rot', code: 'guestHolmanWiegert', limitAU: hw, planetAU: aP });
  else if (hw < 1.3 * aP) warnings.push({ level: 'gelb', code: 'guestHolmanWiegert', limitAU: hw, planetAU: aP });
  return {
    enabled: g.enabled,
    luminosity: L,
    periodYears: P,
    periAU: q,
    apoAU: Q,
    fluxMax,
    fluxMin,
    luxMax: fluxMax * LUX_SUN,
    luxMin: fluxMin * LUX_SUN,
    fullMoonsMax: (fluxMax * LUX_SUN) / LUX_FULLMOON,
    fullMoonsMin: (fluxMin * LUX_SUN) / LUX_FULLMOON,
    brightYears: bright,
    holmanWiegertAU: hw,
    warnings,
  };
}

/** Position des Gaststernpaars relativ zur Hauptsonne in AE (ekliptikal). */
export function guestPositionAU(g: GuestParams, phase: number): Vec3 {
  const k = keplerPosition(phase, g.eccentricity, g.inclinationDeg * DEG, g.nodeDeg * DEG, g.argPeriDeg * DEG);
  return { x: k.pos.x * g.semiMajorAU, y: k.pos.y * g.semiMajorAU, z: k.pos.z * g.semiMajorAU };
}

export interface GuestView {
  /** Fluss in Einheiten von S₀ */
  flux: number;
  /** Abstand Planet–Gaststern, AE */
  distAU: number;
  /** ekliptikale Länge/Breite und Deklination am Planetenhimmel, Grad */
  lonDeg: number;
  latDeg: number;
  declDeg: number;
  /** Rektaszension im Äquatorsystem des Planeten, Grad */
  raDeg: number;
}

/**
 * Ansicht vom Planeten aus. sunLambda: ekliptikale Länge der Sonne (rad); der Planet steht
 * dann bei −r·(cos λ, sin λ, 0) relativ zur Hauptsonne. rPlanetAU = 0 → Blick von der Hauptsonne.
 */
export function guestView(g: GuestParams, phase: number, eps: number, sunLambda: number, rPlanetAU: number, L: number): GuestView {
  const pg = guestPositionAU(g, phase);
  const v = {
    x: pg.x + rPlanetAU * Math.cos(sunLambda),
    y: pg.y + rPlanetAU * Math.sin(sunLambda),
    z: pg.z,
  };
  const d = Math.hypot(v.x, v.y, v.z);
  const u = { x: v.x / d, y: v.y / d, z: v.z / d };
  const eq = eclipticToEquatorial(u, eps);
  return {
    flux: L / (d * d),
    distAU: d,
    lonDeg: ((Math.atan2(u.y, u.x) * RAD) % 360 + 360) % 360,
    latDeg: Math.asin(u.z) * RAD,
    declDeg: Math.asin(Math.max(-1, Math.min(1, eq.z))) * RAD,
    raDeg: ((Math.atan2(eq.y, eq.x) * RAD) % 360 + 360) % 360,
  };
}

/** Bahnphase (0..1 ab Periastron) → Abstand vom Hauptstern in AE */
export function guestDistance(g: GuestParams, phase: number): number {
  const E = solveKepler(2 * Math.PI * phase, g.eccentricity);
  return g.semiMajorAU * (1 - g.eccentricity * Math.cos(E));
}
