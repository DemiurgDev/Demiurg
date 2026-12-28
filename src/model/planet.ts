// Planetengröße, Schwerkraft, Dichte und daraus folgende Warnungen.
import { G_SI, M_EARTH_KG, R_EARTH_KM, RHO_EARTH } from './constants';
import type { PlanetParams } from './params';


export interface PlanetDerived {
  radiusKm: number;
  circumferenceKm: number;
  surfaceAreaKm2: number;
  gravityG: number;
  densityGcm3: number;
  massME: number;
  massKg: number;
  /** G·M in m³/s² */
  mu: number;
  /** Codes with numbers; the UI words them (src/ui/model-text.ts). */
  warnings: PlanetFlag[];
}

/** What is unusual about a planet, as codes with numbers; the UI words them in its language. */
export type PlanetFlag = { code: 'highGravity'; g: number } | { code: 'lowDensity'; rho: number };

/** Flags for a surface gravity in g and a mean density in g/cm³ (the fields of PlanetDerived). */
export function planetFlags(gravityG: number, densityGcm3: number): PlanetFlag[] {
  const out: PlanetFlag[] = [];
  if (gravityG > 1.3) out.push({ code: 'highGravity', g: gravityG });
  if (densityGcm3 < 3) out.push({ code: 'lowDensity', rho: densityGcm3 });
  return out;
}

export function derivePlanet(p: PlanetParams): PlanetDerived {
  const R = p.radiusRE;
  let g: number;
  let rho: number;
  if (p.gravityMode === 'g') {
    g = p.gravityG;
    rho = (RHO_EARTH * g) / R;
  } else {
    rho = p.densityGcm3;
    g = (rho / RHO_EARTH) * R;
  }
  const massME = g * R * R;
  const massKg = massME * M_EARTH_KG;
  const radiusKm = R * R_EARTH_KM;
  return {
    radiusKm,
    circumferenceKm: 2 * Math.PI * radiusKm,
    surfaceAreaKm2: 4 * Math.PI * radiusKm * radiusKm,
    gravityG: g,
    densityGcm3: rho,
    massME,
    massKg,
    mu: G_SI * massKg,
    warnings: planetFlags(g, rho),
  };
}
