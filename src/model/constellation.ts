// Constellation: the main star, the planet's orbit distance and the year that follows from them.
// Inputs are `sun.massMsun`, `sun.luminosity` and `planet.semiMajorAU`; everything else here is derived:
//   year      Kepler's third law, P = sqrt(a³ / M) Earth years (a in AU, M in solar masses)
//   flux      S = S0_EARTH · L / a² at the distance of the semi-major axis
//   star      main-sequence luminosity L = M⁴ and radius R = M^0.8 as defaults for a given mass; the luminosity
//             stays an input of its own (it can be overridden), the radius is always the main-sequence one
// Units of time: "a year" in every model output is the planet's own year (yearDays Earth days). The one Earth-year
// unit that remains is WYR in src/model/constants.ts, the unit of the stored heat capacities: a longer year does
// not make the ocean hold more heat.
// The time axis follows the year: a run steps in about one Earth day, so a year of y Earth years has about 365 · y
// steps (src/model/timeaxis.ts).
// Contract: pure. At 1 solar mass, 1 solar luminosity and 1 AU every derived value is bit-identical to the former
// constants (365.25 d, 1361 W/m², 1.3927e6 km / 1 AU). Mass and distance must be positive and finite; the schema
// limits (0.6 to 1.4 solar masses, 0.3 to 2.5 AU) are the range the relations are meant for, see validity.ts.
// Not captured: the planet's mass in the year (Earth: 1.5e-6), the guest stars' pull on the year, the star's age
// and metallicity (the Sun has brightened by about 30 % since it formed), limb darkening, spectrum: a cooler or
// hotter star changes albedo and the OLR fit, which stay Earth's.
import { AU_KM, DAY_S, RAD, S0_EARTH, SUN_DIAMETER_KM, YEAR_DAYS } from './constants';
import type { PlanetParams, SunParams } from './params';

/** Range of star masses the main-sequence relations are used for (solar masses). */
export const STAR_MASS_MIN = 0.6;
export const STAR_MASS_MAX = 1.4;

/**
 * Main-sequence luminosity in solar luminosities. Assumption: L = M⁴, the same relation as for the guest stars.
 * Against measured stars it is good to a factor of about 1.6 between 0.7 and 1.1 solar masses and too bright for
 * K dwarfs (61 Cyg A: 0.24 instead of 0.15).
 */
export function mainSequenceLuminosity(massMsun: number): number {
  return Math.pow(massMsun, 4);
}

/** Main-sequence radius in solar radii. Assumption: R = M^0.8, within about 15 % between 0.7 and 1.1 solar masses. */
export function mainSequenceRadius(massMsun: number): number {
  return Math.pow(massMsun, 0.8);
}

/** Kepler's third law: orbital period in Earth years for a semi-major axis in AU around a star in solar masses. */
export function keplerYears(semiMajorAU: number, massMsun: number): number {
  return Math.sqrt((semiMajorAU * semiMajorAU * semiMajorAU) / massMsun);
}

/**
 * Distance inside which a planet is likely tidally locked after 4.5 billion years, AU. Kasting, Whitmire &
 * Reynolds (1993, after Peale 1977): r = 0.027 · (P0 · t / Q)^(1/6) · M^(1/3) in cgs units, with an initial day of
 * 13.5 h and Q = 100; that is 0.46 AU for the Sun. An order of magnitude: Q, the first spin, thermal tides of the
 * atmosphere and moons move it.
 */
export function tidalLockAU(massMsun: number): number {
  return 0.46 * Math.cbrt(massMsun);
}

export interface Constellation {
  massMsun: number;
  luminosity: number;
  semiMajorAU: number;
  /** the planet's year in Earth years (of 365.25 d), in Earth days and in seconds */
  yearYears: number;
  yearDays: number;
  yearS: number;
  /** L / a²: the star's flux at the distance a in units of Earth's */
  fluxRel: number;
  /** the same in W/m² */
  S0: number;
  /** main-sequence radius of the star, solar radii */
  starRadiusRsun: number;
  /** apparent diameter of the star seen from the distance a, degrees */
  starDiamDeg: number;
}

export function deriveConstellation(sun: SunParams, planet: Pick<PlanetParams, 'semiMajorAU'>): Constellation {
  const a = planet.semiMajorAU;
  const yearYears = keplerYears(a, sun.massMsun);
  const yearDays = YEAR_DAYS * yearYears;
  const starRadiusRsun = mainSequenceRadius(sun.massMsun);
  return {
    massMsun: sun.massMsun,
    luminosity: sun.luminosity,
    semiMajorAU: a,
    yearYears,
    yearDays,
    yearS: yearDays * DAY_S,
    fluxRel: sun.luminosity / (a * a),
    S0: (S0_EARTH * sun.luminosity) / (a * a),
    starRadiusRsun,
    starDiamDeg: ((SUN_DIAMETER_KM * starRadiusRsun) / (AU_KM * a)) * RAD,
  };
}
