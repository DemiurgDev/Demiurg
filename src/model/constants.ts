// Physikalische Konstanten und Erd-Referenzwerte.
export const DEG = Math.PI / 180;
export const RAD = 180 / Math.PI;

export const S0_EARTH = 1361; // W/m², Solarkonstante bei 1 AE und 1 L☉
export const R_EARTH_KM = 6371;
export const RHO_EARTH = 5.514; // g/cm³
export const G_SI = 6.674e-11;
export const M_EARTH_KG = 5.972e24;
export const M_MOON_KG = 7.342e22;
export const MOON_DIST_KM = 384400;
export const MOON_DIAMETER_KM = 3474.8;
export const SUN_DIAMETER_KM = 1.3927e6;
export const AU_KM = 1.495978707e8;
export const M_SUN_KG = 1.98847e30;

/**
 * Most a moist atmosphere can radiate to space, W/m² (Simpson-Nakajima limit; Goldblatt et al. 2013). Above it a
 * planet with oceans runs into a runaway greenhouse, which the model's linear OLR does not have.
 */
export const RUNAWAY_OLR = 282;

export const DAY_S = 86400;
/**
 * The Earth year: 1 AU around 1 solar mass gives 365.25 Earth days. A unit, not the planet's year: that one
 * follows from star mass and distance (src/model/constellation.ts).
 */
export const YEAR_DAYS = 365.25;
export const YEAR_S = YEAR_DAYS * DAY_S;
/**
 * Wärmekapazitäten sind in W·Jahr/(m²·K) angegeben, mit dem Erdjahr als Einheit. Stays the Earth year whatever
 * the planet's year is: replacing it by the derived year would rescale the calibrated heat capacities.
 */
export const WYR = YEAR_S;

/** Monat der Erde (synodisch), Tage. */
export const MOON_SYNODIC_EARTH = 29.530589;

/** Beleuchtungsstärke der Sonne am Boden, klarer Himmel. Annahme: 100.000 lx. */
export const LUX_SUN = 100000;
/** Vollmond am Boden, lx. */
export const LUX_FULLMOON = 0.25;
