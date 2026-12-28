// Monde: Bahnen, Perioden, Resonanz, Gezeiten, Finsternisse, Kalender.
// "Year" in every value here (cycles per year, eclipse season, sink rate per year, fall time in years) is the
// planet's own year from the constellation, not the Earth year.
import {
  G_SI,
  M_EARTH_KG,
  M_MOON_KG,
  MOON_DIAMETER_KM,
  MOON_DIST_KM,
  R_EARTH_KM,
  RAD,
} from './constants';
import type { Constellation } from './constellation';
import type { MoonParams, PlanetParams } from './params';
import type { PlanetDerived } from './planet';

export interface FallMoon {
  aKm: number;
  aRP: number;
  /** siderischer Umlauf, h */
  periodH: number;
  /** von Aufgang zu Aufgang am Himmel, h */
  skyPeriodH: number;
  risesInWest: boolean;
  diamZenithDeg: number;
  diamHorizonDeg: number;
  /** scheinbare Größe relativ zum Erdmond */
  sizeVsMoon: number;
  massKg: number;
  /** Gezeitenbeschleunigung relativ zum Erdmond auf der Erde */
  tideAccelRatio: number;
  /** Gleichgewichts-Gezeitenhöhe relativ zum Erdmond auf der Erde */
  tideHeightRatio: number;
  tidePeriodH: number;
  /** Finsternis-Saison je Tagundnachtgleiche, Tage (Annahme: Bahn in der Äquatorebene) */
  eclipseSeasonDays: number;
  eclipseAllYear: boolean;
  /** Dauer einer zentralen Sonnenfinsternis im Zenit, min (erster bis letzter Kontakt) */
  eclipseDurationMin: number;
  /** Dauer der Totalität im Zenit, min */
  totalityMin: number;
  /** Sonnenfinsternisse pro Tag in der Saison (eine je Umlauf relativ zur Sonne) */
  eclipsesPerDay: number;
  rocheFluidKm: number;
  rocheRigidKm: number;
  insideSynchronous: boolean;
  /** Sinkrate heute in m/Jahr für k₂/Q = 0,025 (Erde heute) */
  decayMPerYear: number;
  /** Zeit bis zur Roche-Grenze in Jahren, für k₂/Q = 0,025 und 0,001 */
  fallTimeYearsFast: number;
  fallTimeYearsSlow: number;
  /** Phasenzyklen pro Jahr (relativ zur Sonne) */
  cyclesPerYear: number;
}

export interface MainMoon {
  synodicD: number;
  siderealD: number;
  aKm: number;
  cyclesPerYear: number;
  diamDeg: number;
}

export interface ResonanceMoon {
  ratio: number;
  siderealD: number;
  synodicD: number;
  /** naive Rechnung: synodischer Hauptmond / Verhältnis */
  naiveD: number;
  refD: number;
  /** Abweichung des Vergleichswerts gegen den synodischen Resonanzwert, % */
  refDeviationPct: number;
  /** Abstand zweier Doppelvollmonde, Tage (exakte siderische Resonanz) */
  doubleFullIntervalD: number;
  doubleFullPerYear: number;
  /** dasselbe, wenn man den Vergleichswert als synodische Periode nimmt */
  doubleFullIntervalRefD: number;
  aKm: number;
  cyclesPerYear: number;
}

/** What is unusual about the moons, as codes; the UI words them (src/ui/model-text.ts). */
export type MoonNote = 'fallInsideRoche' | 'fallOutsideSync';

export interface MoonsDerived {
  siderealDayH: number;
  synchronousKm: number;
  fall?: FallMoon;
  main?: MainMoon;
  resonance?: ResonanceMoon;
  notes: MoonNote[];
}

function orbitRadius(muSI: number, periodS: number): number {
  return Math.cbrt((muSI * periodS * periodS) / (4 * Math.PI * Math.PI)) / 1000;
}

function fallTime(aM: number, aRM: number, k2Q: number, mRatio: number, RM: number, mu: number, yearDays: number): number {
  if (aM <= aRM) return 0;
  const num = (2 / 13) * (Math.pow(aM, 6.5) - Math.pow(aRM, 6.5));
  const den = 3 * k2Q * mRatio * Math.pow(RM, 5) * Math.sqrt(mu);
  return num / den / (yearDays * 86400);
}

export function deriveMoons(
  m: MoonParams,
  p: PlanetParams,
  pd: PlanetDerived,
  obliquityRad: number,
  c: Pick<Constellation, 'yearDays' | 'starDiamDeg'>,
): MoonsDerived {
  /** the planet's year in Earth days */
  const yearDays = c.yearDays;
  const yearH = yearDays * 24;
  const siderealDayH = 1 / (1 / p.dayHours + 1 / yearH);
  const mu = pd.mu;
  const synchronousKm = orbitRadius(mu, siderealDayH * 3600);
  const Rkm = pd.radiusKm;
  const notes: MoonNote[] = [];
  const out: MoonsDerived = { siderealDayH, synchronousKm, notes };
  const sunDiamDeg = c.starDiamDeg;

  if (m.fallEnabled) {
    const aKm = m.fallRadiusKmAtEarth * (Rkm / R_EARTH_KM);
    const aM = aKm * 1000;
    const periodS = 2 * Math.PI * Math.sqrt((aM * aM * aM) / mu);
    const periodH = periodS / 3600;
    const rel = 1 / periodH - 1 / siderealDayH;
    const skyPeriodH = 1 / Math.abs(rel);
    const massKg = m.fallDensity * 1000 * (4 / 3) * Math.PI * Math.pow((m.fallDiameterKm * 1000) / 2, 3);
    const diamZenithDeg = (m.fallDiameterKm / (aKm - Rkm)) * RAD;
    const diamHorizonDeg = (m.fallDiameterKm / Math.sqrt(aKm * aKm - Rkm * Rkm)) * RAD;
    const moonDeg = (MOON_DIAMETER_KM / MOON_DIST_KM) * RAD;
    const tideAccelRatio = (massKg / M_MOON_KG) * (Rkm / R_EARTH_KM) * Math.pow(MOON_DIST_KM / aKm, 3);
    const tideHeightRatio =
      (massKg / M_MOON_KG) * (M_EARTH_KG / pd.massKg) * Math.pow(Rkm / R_EARTH_KM, 4) * Math.pow(MOON_DIST_KM / aKm, 3);
    // Finsternis-Saison: Schatten trifft den Planeten, solange |sin δ☉| < R/a
    const lim = Rkm / aKm / Math.sin(obliquityRad);
    const eclipseAllYear = lim >= 1;
    const eclipseSeasonDays = eclipseAllYear ? yearDays / 2 : ((2 * Math.asin(lim)) / (2 * Math.PI)) * yearDays;
    // Relativbewegung Mond gegen Sonne im Zenit: (a·ω_M − R·Ω)/(a − R)
    const omegaM = (2 * Math.PI) / periodH;
    const omegaR = (2 * Math.PI) / siderealDayH;
    const wRel = Math.abs((aKm * omegaM - Rkm * omegaR) / (aKm - Rkm)) * RAD; // °/h
    const eclipseDurationMin = ((diamZenithDeg + sunDiamDeg) / wRel) * 60;
    const totalityMin = diamZenithDeg > sunDiamDeg ? ((diamZenithDeg - sunDiamDeg) / wRel) * 60 : 0;
    const rhoP = pd.densityGcm3;
    const cr = Math.cbrt(rhoP / m.fallDensity);
    const rocheFluidKm = 2.44 * Rkm * cr;
    const rocheRigidKm = 1.26 * Rkm * cr;
    const mRatio = massKg / pd.massKg;
    const RM = Rkm * 1000;
    const n = (2 * Math.PI) / periodS;
    const decay = 3 * 0.025 * mRatio * Math.pow(RM / aM, 5) * n * aM; // m/s
    const synPerYear = yearDays * 24 * (1 / periodH - 1 / yearH);
    out.fall = {
      aKm,
      aRP: aKm / Rkm,
      periodH,
      skyPeriodH,
      risesInWest: rel > 0,
      diamZenithDeg,
      diamHorizonDeg,
      sizeVsMoon: diamZenithDeg / moonDeg,
      massKg,
      tideAccelRatio,
      tideHeightRatio,
      tidePeriodH: skyPeriodH / 2,
      eclipseSeasonDays,
      eclipseAllYear,
      eclipseDurationMin,
      totalityMin,
      eclipsesPerDay: 24 * (1 / periodH - 1 / yearH),
      rocheFluidKm,
      rocheRigidKm,
      insideSynchronous: aKm < synchronousKm,
      decayMPerYear: decay * yearDays * 86400,
      fallTimeYearsFast: fallTime(aM, rocheFluidKm * 1000, 0.025, mRatio, RM, mu, yearDays),
      fallTimeYearsSlow: fallTime(aM, rocheFluidKm * 1000, 0.001, mRatio, RM, mu, yearDays),
      cyclesPerYear: synPerYear,
    };
    if (aKm < rocheFluidKm) notes.push('fallInsideRoche');
    if (aKm > synchronousKm) notes.push('fallOutsideSync');
  }

  const muMain = mu + G_SI * M_MOON_KG;
  let mainSidD = 0;
  if (m.mainEnabled || m.resonanceEnabled) {
    mainSidD = 1 / (1 / m.mainSynodicDays + 1 / yearDays);
  }
  if (m.mainEnabled) {
    const aKm = orbitRadius(muMain, mainSidD * 86400);
    out.main = {
      synodicD: m.mainSynodicDays,
      siderealD: mainSidD,
      aKm,
      cyclesPerYear: yearDays / m.mainSynodicDays,
      diamDeg: (MOON_DIAMETER_KM / aKm) * RAD,
    };
  }
  if (m.resonanceEnabled) {
    const sid = mainSidD / m.resonanceRatio;
    const syn = 1 / (1 / sid - 1 / yearDays);
    const naive = m.mainSynodicDays / m.resonanceRatio;
    const beat = Math.abs(1 / syn - m.resonanceRatio / m.mainSynodicDays);
    const beatRef = Math.abs(1 / m.resonanceRefDays - m.resonanceRatio / m.mainSynodicDays);
    out.resonance = {
      ratio: m.resonanceRatio,
      siderealD: sid,
      synodicD: syn,
      naiveD: naive,
      refD: m.resonanceRefDays,
      refDeviationPct: ((m.resonanceRefDays - syn) / syn) * 100,
      doubleFullIntervalD: 1 / beat,
      doubleFullPerYear: yearDays * beat,
      doubleFullIntervalRefD: 1 / beatRef,
      aKm: orbitRadius(mu, sid * 86400),
      cyclesPerYear: yearDays / syn,
    };
  }
  return out;
}

