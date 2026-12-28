// Moons and guest stars of the sky preset against closed formulae (Kepler periods, moon periods, tides, Roche),
// worked out by hand from the preset's parameters.
import { describe, expect, test } from 'vitest';
import { DEG } from '../src/model/constants';
import { deriveConstellation } from '../src/model/constellation';
import { deriveGuest } from '../src/model/guest';
import { deriveMoons } from '../src/model/moons';
import { skyPreset } from '../src/presets/demo';
import { derivePlanet } from '../src/model/planet';
import { warningText } from '../src/ui/model-text';

const p = skyPreset();
const pd = derivePlanet(p.planet);
const con = deriveConstellation(p.sun, p.planet);
const m = deriveMoons(p.moons, p.planet, pd, p.planet.obliquityDeg * DEG, con);

// Fall moon of the sky preset: a = 25 000 km, 240 km across, 3 g/cm³ (2.17e19 kg), tilt 30°.
//   orbit    2π·sqrt(a³ / G(M⊕ + m)) = 10.93 h; rise to rise 1 / (1 / 10.93 − 1 / 23.934) = 20.11 h
//   size     240 / (25 000 − 6371) rad = 0.738°, the Moon 0.518°: 1.43 times
//   tide     (m / M☾) · (384 400 / 25 000)³ = 1.07 times; period half of rise to rise
//   eclipses 2·asin((6371 / 25 000) / sin 30°) / 2π of 365.25 d = 62 d per season
describe('fall moon', () => {
  const f = m.fall!;
  test('orbit of 10.9 h', () => expect(f.periodH).toBeCloseTo(10.93, 1));
  test('rises in the west, ~20 h from rise to rise', () => {
    expect(f.risesInWest).toBe(true);
    expect(f.skyPeriodH).toBeGreaterThan(19.6);
    expect(f.skyPeriodH).toBeLessThan(20.6);
  });
  test('looks about 1.4 times as large as Earth\'s Moon', () => expect(f.sizeVsMoon).toBeCloseTo(1.43, 1));
  test('tides about as strong as the Moon\'s, period ~10 h', () => {
    expect(f.tideAccelRatio).toBeCloseTo(1.07, 1);
    expect(f.tidePeriodH).toBeCloseTo(10.06, 0);
  });
  test('eclipse season at each equinox ~2 months', () => {
    expect(f.eclipseSeasonDays).toBeGreaterThan(55);
    expect(f.eclipseSeasonDays).toBeLessThan(70);
  });
  test('outside the Roche limit, inside the synchronous orbit (sinks)', () => {
    expect(f.aKm).toBeGreaterThan(f.rocheFluidKm);
    expect(f.insideSynchronous).toBe(true);
  });
  test('the orbit radius scales with the planet radius', () => {
    const p2 = skyPreset();
    p2.planet.radiusRE = 2;
    const m2 = deriveMoons(p2.moons, p2.planet, derivePlanet(p2.planet), p2.planet.obliquityDeg * DEG, con);
    expect(m2.fall!.aKm).toBeCloseTo(50000, 0);
  });
});

// 2:1 resonance: half the sidereal month (27.3217 d), seen against the Sun; the comparison value is 14 d.
describe('main moon and resonance moon', () => {
  test('main moon: sidereal 27.32 d, orbit ~384 400 km, 12.4 cycles per year', () => {
    expect(m.main!.siderealD).toBeCloseTo(27.32, 1);
    expect(Math.abs(m.main!.aKm - 384400) / 384400).toBeLessThan(0.01);
    expect(m.main!.cyclesPerYear).toBeCloseTo(12.37, 1);
  });
  test('2:1 sidereal gives 13.66 d sidereal, 14.19 d synodic; the comparison value of 14 d is 1.35 % short', () => {
    const r = m.resonance!;
    expect(r.siderealD).toBeCloseTo(13.661, 2);
    expect(r.synodicD).toBeCloseTo(14.19, 2);
    expect(r.naiveD).toBeCloseTo(14.765, 2);
    expect(r.refDeviationPct).toBeCloseTo(((14 - 14.1916) / 14.1916) * 100, 1);
  });
  test('exact resonance: a double full moon exactly once a year', () => {
    expect(m.resonance!.doubleFullPerYear).toBeCloseTo(1, 6);
  });
});

// Kepler with 1 + 0.8 + 0.6 solar masses: sqrt(20³ / 2.4) = 57.7 years, sqrt(30³ / 2.4) = 106 years.
// At the preset's closest approach of 12 AU: (0.8⁴ + 0.6⁴) / 12² = 0.00374 of the Sun's flux at 1 AU.
describe('guest stars (20 AU: 58 years, 30 AU: 106 years, at most ~1 %)', () => {
  test('periods', () => {
    const g = { ...p.guest, semiMajorAU: 20 };
    expect(deriveGuest(g, con).periodYears).toBeCloseTo(57.7, 0);
    expect(deriveGuest({ ...g, semiMajorAU: 30 }, con).periodYears).toBeCloseTo(106, 0);
  });
  test('at most ~1 % of sunlight from 8 AU on', () => {
    const d = deriveGuest(p.guest, con);
    expect(d.periAU).toBeGreaterThan(8);
    expect(d.fluxMax).toBeCloseTo(0.003744, 5);
    expect(d.fluxMax).toBeLessThan(0.012);
    expect(d.luxMax).toBeLessThan(1200);
  });
  test('warnings: unstable at 33–36 AU, Kozai from 39°', () => {
    expect(deriveGuest({ ...p.guest, semiMajorAU: 34 }, con).warnings.some((w) => warningText(w).includes('33–36'))).toBe(true);
    expect(deriveGuest({ ...p.guest, inclinationDeg: 40 }, con).warnings.some((w) => warningText(w).includes('Kozai'))).toBe(true);
  });
});

describe('Planet', () => {
  test('g = (ρ/ρ⊕)·(R/R⊕) und Warnungen', () => {
    const a = derivePlanet({ ...p.planet, radiusRE: 2, gravityMode: 'rho', densityGcm3: 5.514 });
    expect(a.gravityG).toBeCloseTo(2, 6);
    expect(a.warnings.length).toBeGreaterThan(0);
    const b = derivePlanet({ ...p.planet, radiusRE: 2, gravityMode: 'g', gravityG: 1 });
    expect(b.densityGcm3).toBeCloseTo(2.757, 2);
    expect(b.warnings.map(warningText).some((w) => w.includes('Dichte'))).toBe(true);
    expect(b.circumferenceKm).toBeCloseTo(80060, -2);
  });
});
