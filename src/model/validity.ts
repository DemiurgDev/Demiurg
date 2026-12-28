// Validity flags of the constellation: where star, distance and year leave the range the model is meant for.
// A flag is a code with numbers, no text: the app words it (src/ui/constellation.ts), so does the sim CLI.
// Contract: pure; constellationFlags() returns [] for the reference constellation (1 solar mass, 1 solar
// luminosity, 1 AU) with Earth's moon, and never throws for positive finite inputs.
// Flags and their limits:
//   massRange        star mass outside 0.6 to 1.4 solar masses: L = M⁴ and R = M^0.8 are not meant for it
//   offMainSequence  luminosity more than a factor 2 away from M⁴ (the relation itself scatters by about 1.6)
//   tidalLock        distance inside the tidal-lock radius (constellation.ts): the model keeps a rotating planet
//                    with zonal means, a locked one has a day side and a night side
//   coarseStep       a time step above 2 Earth days. A year is stepped in about one Earth day whatever its length
//                    (timeaxis.ts), so this is left for model.stepsPerYear set by hand to fewer steps. Red above
//                    3.5 d; measured at Earth's year against four times the steps: with 3 d up to 5 K in a band's
//                    annual mean and 7 K in its coldest or warmest month, with 5 d 5 and 8 K
//   moonHill         a moon farther out than the stable prograde zone, 0.49 Hill radii · (1 − 1.03 e)
//                    (Domingos, Winter & Yokoyama 2006, without the moon's own eccentricity)
//   guestReference   guest stars on while star mass or distance differ from the reference: the limits used for them
//                    (closest approach 8 to 10 AU, resonance band 33 to 36 AU, Kozai angle) were worked out
//                    for 1 solar mass and 1 AU
// Not captured here: whether the planet is habitable at this flux. That depends on the run (ring shadow, albedo),
// so the run's own warnings say it: snowball, and a global mean beyond the runaway-greenhouse limit (analysis.ts).
// Neither here nor there: the star's lifetime, flares, the spectrum.
import { AU_KM, DEG, M_SUN_KG } from './constants';
import { STAR_MASS_MAX, STAR_MASS_MIN, deriveConstellation, mainSequenceLuminosity, tidalLockAU } from './constellation';
import { deriveMoons } from './moons';
import type { Params } from './params';
import { derivePlanet } from './planet';
import { stepsPerPlanetYear } from './timeaxis';

export type ValidityCode = 'massRange' | 'offMainSequence' | 'tidalLock' | 'coarseStep' | 'moonHill' | 'guestReference';

export interface ValidityFlag {
  code: ValidityCode;
  level: 'rot' | 'gelb';
  /** the numbers behind the flag, named per code (see the texts in src/ui/constellation.ts) */
  values: Record<string, number>;
}

/** Step lengths in Earth days above which a step is flagged yellow and red. */
export const COARSE_STEP_DAYS = 2;
export const VERY_COARSE_STEP_DAYS = 3.5;
/** Factor between the luminosity and the main-sequence value for the mass above which it is flagged. */
export const OFF_MAIN_SEQUENCE_FACTOR = 2;

/** Outer limit of stable prograde moon orbits, km: 0.49 Hill radii · (1 − 1.03 e). */
export function moonStabilityLimitKm(semiMajorAU: number, eccentricity: number, planetMassKg: number, starMassMsun: number): number {
  const hill = semiMajorAU * AU_KM * Math.cbrt(planetMassKg / (3 * starMassMsun * M_SUN_KG));
  return 0.49 * hill * (1 - 1.03 * eccentricity);
}

export function constellationFlags(p: Params): ValidityFlag[] {
  const out: ValidityFlag[] = [];
  const c = deriveConstellation(p.sun, p.planet);
  if (c.massMsun < STAR_MASS_MIN || c.massMsun > STAR_MASS_MAX) {
    out.push({ code: 'massRange', level: 'gelb', values: { mass: c.massMsun, min: STAR_MASS_MIN, max: STAR_MASS_MAX } });
  }
  const lMs = mainSequenceLuminosity(c.massMsun);
  const ratio = c.luminosity / lMs;
  if (ratio > OFF_MAIN_SEQUENCE_FACTOR || ratio < 1 / OFF_MAIN_SEQUENCE_FACTOR) {
    out.push({ code: 'offMainSequence', level: 'gelb', values: { luminosity: c.luminosity, mainSequence: lMs, mass: c.massMsun } });
  }
  const lock = tidalLockAU(c.massMsun);
  if (c.semiMajorAU < lock) out.push({ code: 'tidalLock', level: 'gelb', values: { au: c.semiMajorAU, limitAU: lock } });
  const steps = stepsPerPlanetYear(p, c);
  const stepDays = c.yearDays / steps;
  if (stepDays > COARSE_STEP_DAYS) {
    out.push({ code: 'coarseStep', level: stepDays > VERY_COARSE_STEP_DAYS ? 'rot' : 'gelb', values: { stepDays, steps } });
  }
  const pd = derivePlanet(p.planet);
  const moons = deriveMoons(p.moons, p.planet, pd, p.planet.obliquityDeg * DEG, c);
  const farthestKm = Math.max(moons.fall?.aKm ?? 0, moons.main?.aKm ?? 0, moons.resonance?.aKm ?? 0);
  const limitKm = moonStabilityLimitKm(c.semiMajorAU, p.planet.eccentricity, pd.massKg, c.massMsun);
  if (farthestKm > limitKm) out.push({ code: 'moonHill', level: 'gelb', values: { aKm: farthestKm, limitKm } });
  if (p.guest.enabled && (c.massMsun !== 1 || c.semiMajorAU !== 1)) {
    out.push({ code: 'guestReference', level: 'gelb', values: { mass: c.massMsun, au: c.semiMajorAU } });
  }
  return out;
}
