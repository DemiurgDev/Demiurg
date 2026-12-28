// M16, constellation: star mass, orbit distance and the year derived from them (src/model/constellation.ts,
// validity.ts) and their way through the model. Anchors are documented values, not what the code returns:
//   Kepler       Venus 0.72333 AU -> 224.70 d, Mars 1.52368 AU -> 686.98 d (NASA planetary fact sheets)
//   flux         1361 W/m² at 1 AU, so 945 W/m² at 1.2 AU
//   main sequence  measured stars: alpha Cen A 1.079 Msun, 1.506 Lsun, 1.218 Rsun and B 0.909, 0.498, 0.859
//                (Akeson et al. 2021); 61 Cyg A 0.70, 0.153, 0.665 (Kervella et al. 2008)
//   Hill sphere  Earth: 1.5 million km; tidal lock: Mercury (0.39 AU) inside, Venus (0.72 AU) outside the radius
import { describe, expect, test } from 'vitest';
import { runFull } from '../scripts/lib/run';
import { DEG, M_EARTH_KG, MOON_DIST_KM, WYR, YEAR_S } from '../src/model/constants';
import { deriveConstellation, keplerYears, mainSequenceLuminosity, mainSequenceRadius, tidalLockAU } from '../src/model/constellation';
import { Ebm, newState } from '../src/model/ebm';
import { globalMean } from '../src/model/grid';
import { approachLevel, deriveGuest } from '../src/model/guest';
import { deriveMoons } from '../src/model/moons';
import { earthPreset, type Params } from '../src/model/params';
import { derivePlanet } from '../src/model/planet';
import { ClimateSimulation } from '../src/model/simulation';
import { constellationFlags, moonStabilityLimitKm } from '../src/model/validity';
import { ringPreset, skyPreset } from '../src/presets/demo';
import { setLang } from '../src/i18n/t';
import { constellationLines, flagText, setStarMass } from '../src/ui/constellation';
import { GROUPS } from '../src/ui/schema';
import { normalizeParams } from '../src/world';
import { warningText } from '../src/ui/model-text';

const con = (massMsun: number, luminosity: number, semiMajorAU: number) => deriveConstellation({ massMsun, luminosity }, { semiMajorAU });
const earthAt = (f: (p: Params) => void): Params => {
  const p = earthPreset();
  f(p);
  return p;
};

describe('the year follows from Kepler', () => {
  test('1 AU around 1 solar mass is exactly 365.25 d, the former constant', () => {
    const c = con(1, 1, 1);
    expect(c.yearDays).toBe(365.25);
    expect(c.yearS).toBe(YEAR_S);
    expect(c.yearYears).toBe(1);
  });
  test('1.524 AU gives 687 d; Venus and Mars within 0.1 %', () => {
    expect(Math.abs(con(1, 1, 1.524).yearDays - 687)).toBeLessThan(0.5);
    expect(con(1, 1, 0.72333).yearDays / 224.7).toBeCloseTo(1, 3);
    expect(con(1, 1, 1.52368).yearDays / 686.98).toBeCloseTo(1, 3);
  });
  test('a heavier star shortens the year by 1 / sqrt(M)', () => {
    expect(keplerYears(1, 1.44)).toBeCloseTo(1 / 1.2, 12);
    expect(keplerYears(4, 1)).toBeCloseTo(8, 12);
  });
});

describe('flux S0 · L / a²', () => {
  test('1.2 AU gives 945 W/m², in the helper and in the model run', () => {
    expect(con(1, 1, 1.2).S0).toBeCloseTo(945.1, 0);
    const sim = new ClimateSimulation(earthAt((p) => (p.planet.semiMajorAU = 1.2)));
    expect(sim.info.S0).toBeCloseTo(945.1, 0);
    // the global annual mean at the top of the atmosphere is S0 / 4 / sqrt(1 - e²)
    const { q, nb, days } = sim.info.insol;
    const band = new Float64Array(nb);
    for (let d = 0; d < days; d++) for (let i = 0; i < nb; i++) band[i] += q[d * nb + i] / days;
    expect(globalMean(sim.info.grid, band) / (945.139 / 4 / Math.sqrt(1 - 0.0167 ** 2))).toBeCloseTo(1, 3);
  });
  test('a = 1.1 AU equals L / 1.21 in annual-mean insolation to 1e-9, band by band', () => {
    // the same number of samples of the year for both: 421 (1.1 AU is 1.154 Earth years)
    const far = new ClimateSimulation(earthAt((p) => (p.planet.semiMajorAU = 1.1))).info.insol;
    const dim = new ClimateSimulation(earthAt((p) => ((p.sun.luminosity = 1 / 1.21), (p.model.stepsPerYear = 421)))).info.insol;
    expect([far.days, dim.days]).toEqual([421, 421]);
    let worst = 0;
    for (let i = 0; i < far.nb; i++) {
      let a = 0;
      let b = 0;
      for (let d = 0; d < far.days; d++) {
        a += far.q[d * far.nb + i];
        b += dim.q[d * far.nb + i];
      }
      worst = Math.max(worst, Math.abs(a - b) / b);
    }
    expect(worst).toBeLessThan(1e-9);
  });
});

describe('main-sequence defaults against measured stars', () => {
  const stars: [string, number, number, number][] = [
    ['alpha Cen A', 1.079, 1.506, 1.218],
    ['alpha Cen B', 0.909, 0.498, 0.859],
    ['61 Cyg A', 0.7, 0.153, 0.665],
  ];
  test('the Sun is the unit', () => {
    expect(mainSequenceLuminosity(1)).toBe(1);
    expect(mainSequenceRadius(1)).toBe(1);
  });
  test.each(stars)('%s: L = M⁴ within a factor 1.6, R = M^0.8 within 15 %', (_n, m, l, r) => {
    const fl = mainSequenceLuminosity(m) / l;
    expect(Math.max(fl, 1 / fl)).toBeLessThan(1.6);
    expect(Math.abs(mainSequenceRadius(m) / r - 1)).toBeLessThan(0.15);
  });
  test('the sun disc: 0.533° from 1 AU, half that from 2 AU', () => {
    expect(con(1, 1, 1).starDiamDeg).toBeCloseTo(0.533, 2);
    expect(con(1, 1, 2).starDiamDeg).toBeCloseTo(0.533 / 2, 2);
  });
  test('the disc of a smaller star is smaller: alpha Cen B from 1 AU, 0.859 solar radii, within 15 %', () => {
    expect(Math.abs(con(0.909, 0.5, 1).starDiamDeg / (0.533 * 0.859) - 1)).toBeLessThan(0.15);
    expect(con(0.909, 0.5, 1).starDiamDeg).toBeLessThan(0.52);
  });
  test('a star of a given mass: the mass brings the luminosity M⁴ along, the luminosity can be set afterwards', () => {
    const p = earthPreset();
    setStarMass(p, 0.8);
    expect(p.sun).toEqual({ massMsun: 0.8, luminosity: 0.8 ** 4 });
    p.sun.luminosity = 0.5;
    expect(constellationFlags(p)).toEqual([]);
  });
});

describe('the model runs on the derived year, the heat capacities stay in Earth years', () => {
  // 0.3 and 3 Earth years around one solar mass
  const cases: [number, number][] = [[0.3, Math.pow(0.3, 2 / 3)], [3, Math.pow(3, 2 / 3)]];
  test.each(cases)('%s Earth years: step = one Earth day as in the calibration, C unchanged, energy conserved to 1e-9', (years, a) => {
    const p = earthAt((q) => (q.planet.semiMajorAU = a));
    const sim = new ClimateSimulation(p);
    const s0 = sim.model.s;
    const n = Math.round(365 * years); // 110 and 1095
    expect(sim.days).toBe(n);
    expect((s0.dt * n) / YEAR_S).toBeCloseTo(years, 9);
    expect(Math.abs(s0.dt / (YEAR_S / 365) - 1)).toBeLessThan(0.005);
    expect(s0.cOcean).toBe(p.model.cOcean * WYR);
    expect(s0.cLand).toBe(p.model.cLand * WYR);
    // as in tests/ebm.test.ts: no radiation, no sun, no heat from below; transport, exchange and ice only move heat
    const s = { ...s0, A: 0, B: 0, oceanHeatFlux: 0 };
    const ebm = new Ebm(s);
    const st = newState(s.grid.nb, 0, s);
    for (let i = 0; i < s.grid.nb; i++) {
      const lat = s.grid.latDeg[i];
      st.TL[i] = 30 * Math.cos((lat * Math.PI) / 90);
      const T = 25 - 0.6 * Math.abs(lat);
      st.TO[i] = T;
      st.EO[i] = T > s.freezeTempC ? s.cOcean * (T - s.freezeTempC) : -s.iceLatent * (Math.abs(lat) / 30);
      if (st.EO[i] < 0) st.TO[i] = s.freezeTempC - Math.abs(lat) / 3;
    }
    const Q = new Float64Array(s.grid.nb);
    const e0 = ebm.energy(st);
    for (let k = 0; k < 2000; k++) ebm.step(st, Q);
    expect(Math.abs(ebm.energy(st) - e0) / Math.abs(e0)).toBeLessThan(1e-9);
  });

  // A heat store driven by a slow cycle follows it further: amplitude ∝ 1 / sqrt(1 + (ω·τ)²). For the sea (τ about
  // two years, ω·τ about 12 in Earth's year) three times the period gives 2.9 times the swing in this linear
  // picture; snow and ice feedbacks of the model may add to it. Had the heat capacities been rescaled with the
  // year (WYR as the derived year), the swing would not change at all.
  test('same flux, three times the year: the sea at 45° N swings about three times as wide', () => {
    const run = (a: number) => runFull(earthAt((p) => ((p.planet.semiMajorAU = a), (p.sun.luminosity = a * a)))).r;
    const one = run(1);
    const three = run(Math.pow(3, 2 / 3));
    const i = one.lat.findIndex((l) => l === 45);
    const swing = (r: typeof one) => r.stats.meer.warmest[i] - r.stats.meer.coldest[i];
    expect(swing(three) / swing(one)).toBeGreaterThan(2.5);
    expect(swing(three) / swing(one)).toBeLessThan(3.5);
  });

  // With a tolerance nothing can miss, the spin-up stops at its minimum: 20 Earth years, whatever the year is,
  // but never fewer than 20 of the planet's years.
  test.each([[0.25, 80], [1, 20], [3, 20]])('spin-up minimum at %s Earth years per year: %s years', (years, expected) => {
    const p = earthAt((q) => ((q.planet.semiMajorAU = Math.pow(years, 2 / 3)), (q.sun.luminosity = q.planet.semiMajorAU ** 2), (q.model.spinupTolK = 1e9)));
    const sim = new ClimateSimulation(p);
    sim.run();
    expect(sim.spinup).toMatchObject({ converged: true, years: expected });
  });
  test('the convergence window is 5 Earth years: 20 short years of a quarter Earth year, 5 of Earth\'s', () => {
    // minimum 1 year and a tolerance nothing can miss: the run stops as soon as the window is full
    const years = (y: number) => {
      const p = earthAt((q) => ((q.planet.semiMajorAU = Math.pow(y, 2 / 3)), (q.model.spinupTolK = 1e9), (q.model.spinupYears = 1)));
      const sim = new ClimateSimulation(p);
      sim.run();
      return sim.spinup.years;
    };
    expect(years(1)).toBe(6);
    expect(years(0.25)).toBe(21);
    expect(years(3)).toBe(6);
  });
  test('the spin-up maximum counts Earth years too when the year is short', () => {
    const p = earthAt((q) => ((q.planet.semiMajorAU = Math.pow(0.25, 2 / 3)), (q.model.spinupTolK = -1), (q.model.spinupMaxYears = 30)));
    const sim = new ClimateSimulation(p);
    sim.run();
    expect(sim.spinup).toMatchObject({ converged: false, years: 120 });
  });

  // Same flux and same sky, only the year 2^1.5 times as long: what is counted in days grows by that factor.
  test('polar night and ring-dark days last longer in a longer year, by the ratio of the years', () => {
    // stepsPerYear 129 gives both years 365 slots, so that only the length of a slot differs
    const run = (a: number, stepsPerYear: number) => {
      const p = ringPreset();
      p.guest.enabled = false;
      p.planet.semiMajorAU = a;
      p.sun.luminosity *= a * a;
      p.model.stepsPerYear = stepsPerYear;
      return runFull(p, { ringLight: true }).r;
    };
    const one = run(1, 365);
    const two = run(2, 129);
    expect(two.days).toBe(365);
    const ratio = Math.pow(2, 1.5);
    const pole = one.nb - 1;
    expect(one.polarNightDays[pole]).toBeGreaterThan(100);
    expect(two.polarNightDays[pole] / one.polarNightDays[pole]).toBeCloseTo(ratio, 9);
    const j = one.ringLight!.darkDays.findIndex((d) => d > 0);
    expect(j).toBeGreaterThanOrEqual(0);
    expect(two.ringLight!.darkDays[j] / one.ringLight!.darkDays[j]).toBeCloseTo(ratio, 9);
  });
  test('ring light follows the flux at the planet: a quarter at 2 AU', () => {
    const lux = (a: number) => {
      const p = ringPreset();
      p.guest.enabled = false;
      p.planet.semiMajorAU = a;
      p.model.stepsPerYear = a === 1 ? 365 : 129; // 365 slots in both years: the same samples of the season
      return runFull(p, { ringLight: true }).r.ringLight!.lux;
    };
    const one = lux(1);
    const two = lux(2);
    const k = one.findIndex((v) => v > 1);
    expect(k).toBeGreaterThanOrEqual(0);
    expect(two[k] / one[k]).toBeCloseTo(0.25, 6);
  });
});

describe('guest stars and moons count the planet\'s years', () => {
  const g = skyPreset().guest;
  test('the guest period is 76 Earth years at 24 AU, 40.3 Mars-like years, and shorter around a heavier main star', () => {
    // Kepler by hand: sqrt(24³ / (1 + 0.8 + 0.6)) = sqrt(5760) = 75.89 Earth years
    expect(deriveGuest(g, con(1, 1, 1)).periodYears).toBeCloseTo(75.9, 0);
    expect(deriveGuest(g, con(1, 1, 1.524)).periodYears).toBeCloseTo(75.9 / 1.8814, 0);
    // 70.3 Earth years around 1.4 + 0.8 + 0.6 solar masses, counted in years of 1 / sqrt(1.4) Earth years
    expect(deriveGuest(g, con(1.4, 1, 1)).periodYears / Math.sqrt(1.4)).toBeCloseTo(75.9 * Math.sqrt(2.4 / 2.8), 0);
  });
  test('the simulated cycle has that many planet years', () => {
    const p = skyPreset();
    p.planet.semiMajorAU = 1.524;
    expect(new ClimateSimulation(p).cycleYears).toBe(40); // 75.89 / 1.524^1.5 = 40.3
  });
  // Circular coplanar guest orbit of radius D, planet on a circle of radius a: over a whole guest cycle the angle
  // between them runs evenly through full turns, and the mean of the inverse square distance over that angle is
  // 1 / (D² − a²). One year alone does not cover a full turn when the guests move fast.
  test('the guest flux reaches the planet where it is: mean over the cycle L / (D² − a²)', () => {
    const mean = (a: number) => {
      const p = skyPreset();
      Object.assign(p.guest, { semiMajorAU: 10, eccentricity: 0, inclinationDeg: 0 });
      p.planet.semiMajorAU = a;
      const sim = new ClimateSimulation(p);
      const f = sim.cycle!.fluxMean;
      return f.reduce((s, v) => s + v, 0) / f.length / sim.info.guest.luminosity;
    };
    expect(mean(1) * (100 - 1)).toBeCloseTo(1, 3);
    expect(mean(2.5) * (100 - 6.25)).toBeCloseTo(1, 3);
  });
  test('a long guest cycle is stepped coarsely, in steps of the planet\'s year, within the budget', () => {
    const p = skyPreset();
    p.guest.semiMajorAU = 80; // 462 Earth years
    p.planet.semiMajorAU = 1.21;
    const sim = new ClimateSimulation(p);
    sim.run();
    const coarse = sim as unknown as { ebmCoarse: Ebm | null; coarseSteps: number };
    expect(sim.days).toBe(486); // 1.331 Earth years
    expect(sim.cycleYears * sim.days).toBeGreaterThan(40000);
    expect(sim.cycleYears * coarse.coarseSteps).toBeLessThanOrEqual(40000);
    expect(coarse.ebmCoarse).not.toBeNull();
    expect((coarse.ebmCoarse!.s.dt * coarse.coarseSteps) / YEAR_S).toBeCloseTo(Math.pow(1.21, 1.5), 9);
  });
  test('Holman-Wiegert: the sky preset\'s guests leave 2.55 AU, enough for a planet at 1 AU, not at 3 AU', () => {
    // by hand, mu = 1.4 / 2.4, e = 0.5: 0.464 - 0.380 mu - 0.631 e + 0.586 mu e + 0.150 e² - 0.198 mu e² = 0.106375,
    // times 24 AU = 2.553 AU
    const hw = (a: number) => deriveGuest(g, con(1, 1, a)).warnings.filter((w) => w.code === 'guestHolmanWiegert');
    expect(deriveGuest(g, con(1, 1, 1)).holmanWiegertAU).toBeCloseTo(2.553, 2);
    expect(hw(1)).toEqual([]);
    expect(hw(3).map((w) => w.level)).toEqual(['rot']);
    expect(hw(2.2).map((w) => w.level)).toEqual(['gelb']);
  });
  test('the closest approach is compared with the planet\'s distance', () => {
    const near = { ...g, semiMajorAU: 40, eccentricity: 0.7 }; // closest approach 12 AU
    expect(deriveGuest(near, con(1, 1, 1)).warnings.some((w) => w.code === 'guestApproach')).toBe(false);
    expect(deriveGuest(near, con(1, 1, 2)).warnings.some((w) => w.code === 'guestApproach')).toBe(true);
  });
  test('the eccentricity slider warns by the same rule as the model', () => {
    expect([approachLevel(7.9, 1), approachLevel(9, 1), approachLevel(10, 1), approachLevel(12, 2), approachLevel(18, 2), approachLevel(20, 2)]).toEqual(['rot', 'gelb', null, 'rot', 'gelb', null]);
    const slider = GROUPS.flatMap((x) => x.items).find((it) => it.kind === 'num' && it.path === 'guest.eccentricity');
    if (!slider || slider.kind !== 'num' || !slider.warn) throw new Error('no warning on the eccentricity slider');
    const p = skyPreset();
    Object.assign(p.guest, { semiMajorAU: 40 });
    expect(slider.warn(0.7, p)).toBeNull(); // closest approach 12 AU, planet at 1 AU
    p.planet.semiMajorAU = 2;
    expect(slider.warn(0.7, p)).toMatchObject({ level: 'rot' });
    expect(slider.warn(0.7, p)!.text).toContain('< 16 AE');
    expect(deriveGuest({ ...p.guest, eccentricity: 0.7 }, con(1, 1, 2)).warnings.some((w) => w.level === 'rot' && warningText(w).includes('< 16 AE'))).toBe(true);
  });
  test('Earth\'s moon: 12.37 months in Earth\'s year, 23.3 in a Mars-like one', () => {
    const p = earthPreset();
    const moons = (a: number) => deriveMoons(p.moons, p.planet, derivePlanet(p.planet), p.planet.obliquityDeg * DEG, con(1, 1, a));
    expect(moons(1).main!.cyclesPerYear).toBeCloseTo(12.37, 2);
    expect(moons(1.524).main!.cyclesPerYear).toBeCloseTo(687.2 / 29.53, 1);
  });
  test('sidereal month from the synodic one: 27.32 d in Earth\'s year, 28.31 d in a year of 687 d', () => {
    const p = earthPreset();
    const moons = (a: number) => deriveMoons(p.moons, p.planet, derivePlanet(p.planet), p.planet.obliquityDeg * DEG, con(1, 1, a));
    expect(moons(1).main!.siderealD).toBeCloseTo(27.32, 2);
    expect(moons(1.524).main!.siderealD).toBeCloseTo(1 / (1 / 29.530589 + 1 / 687.18), 3);
    expect(moons(1.524).main!.siderealD).toBeCloseTo(28.31, 2);
  });
  test('sidereal day from a 24 h solar day: 23.9345 h in Earth\'s year, 23.9651 h in a year of 687 d', () => {
    const p = earthPreset();
    const day = (a: number) => deriveMoons(p.moons, p.planet, derivePlanet(p.planet), p.planet.obliquityDeg * DEG, con(1, 1, a)).siderealDayH;
    expect(day(1)).toBeCloseTo(23.9345, 3);
    expect(day(1.524)).toBeCloseTo(1 / (1 / 24 + 1 / (687.18 * 24)), 5);
    expect(day(1.524)).toBeCloseTo(23.9651, 3);
  });
  test('the 2:1 resonance moon: phases every 14.19 d in Earth\'s year, 14.45 d in a year of 687 d; double full moons fill the year', () => {
    const p = skyPreset();
    const res = (a: number) => deriveMoons(p.moons, p.planet, derivePlanet(p.planet), p.planet.obliquityDeg * DEG, con(1, 1, a)).resonance!;
    // half of the sidereal month (27.3217 d, 28.313 d), seen against the sun: 1 / (2 / sidereal − 1 / year)
    expect(res(1).synodicD).toBeCloseTo(1 / (2 / 27.3217 - 1 / 365.25), 3);
    expect(res(1).synodicD).toBeCloseTo(14.19, 2);
    expect(res(1.524).synodicD).toBeCloseTo(1 / (2 / 28.313 - 1 / 687.18), 3);
    expect(res(1.524).synodicD).toBeCloseTo(14.45, 2);
    expect(res(1.524).doubleFullPerYear * res(1.524).doubleFullIntervalD).toBeCloseTo(687.18, 1);
    expect(res(1).doubleFullPerYear * res(1).doubleFullIntervalD).toBeCloseTo(365.25, 6);
  });
  test('the fall moon shows one phase cycle per orbit, less the one turn of the year', () => {
    const p = skyPreset();
    const fall = (a: number) => deriveMoons(p.moons, p.planet, derivePlanet(p.planet), p.planet.obliquityDeg * DEG, con(1, 1, a)).fall!;
    expect(((fall(1).cyclesPerYear + 1) * fall(1).periodH) / 24).toBeCloseTo(365.25, 6);
    expect(((fall(1.524).cyclesPerYear + 1) * fall(1.524).periodH) / 24).toBeCloseTo(687.18, 1);
  });
  test('the fall moon: eclipse season is a fixed share of the year, sinking takes the same physical time', () => {
    const p = skyPreset();
    const fall = (a: number) => deriveMoons(p.moons, p.planet, derivePlanet(p.planet), p.planet.obliquityDeg * DEG, con(1, 1, a)).fall!;
    const y = (a: number) => con(1, 1, a).yearDays;
    const near = fall(1);
    const far = fall(1.524);
    expect(far.eclipseSeasonDays / y(1.524)).toBeCloseTo(near.eclipseSeasonDays / y(1), 12);
    expect(far.eclipseSeasonDays).toBeGreaterThan(near.eclipseSeasonDays * 1.8);
    // metres per planet year and planet years until the Roche limit: the Earth-time values behind them are equal
    expect(far.decayMPerYear / y(1.524)).toBeCloseTo(near.decayMPerYear / y(1), 9);
    expect((far.fallTimeYearsFast * y(1.524)) / (near.fallTimeYearsFast * y(1))).toBeCloseTo(1, 9);
  });
});

describe('validity flags', () => {
  const codes = (p: Params) => constellationFlags(p).map((f) => f.code);
  test('none for Earth, none for the sky preset', () => {
    expect(codes(earthPreset())).toEqual([]);
    expect(codes(skyPreset())).toEqual([]);
  });
  test('tidal lock: Mercury inside the radius, Venus outside; a 0.6 solar mass star at Earth\'s flux is flagged', () => {
    expect(tidalLockAU(1)).toBeGreaterThan(0.387);
    expect(tidalLockAU(1)).toBeLessThan(0.723);
    expect(codes(earthAt((p) => ((p.sun.massMsun = 0.6), (p.sun.luminosity = 0.1296), (p.planet.semiMajorAU = 0.36))))).toContain('tidalLock');
    // the radius grows with the cube root of the star's mass: 0.5 AU is outside for the Sun, inside for 1.4 solar masses
    expect(tidalLockAU(8) / tidalLockAU(1)).toBeCloseTo(2, 12);
    expect(codes(earthAt((p) => (p.planet.semiMajorAU = 0.5)))).not.toContain('tidalLock');
    expect(codes(earthAt((p) => ((p.sun.massMsun = 1.4), (p.planet.semiMajorAU = 0.5))))).toContain('tidalLock');
  });
  test('Hill sphere: Earth\'s limit lies between the Moon and 1.5 million km; close to a heavy star the Moon is outside', () => {
    const lim = moonStabilityLimitKm(1, 0.0167, M_EARTH_KG, 1);
    expect(lim).toBeGreaterThan(MOON_DIST_KM);
    expect(lim / 0.49 / (1 - 1.03 * 0.0167)).toBeCloseTo(1.5e6, -5);
    // Hill radius ∝ a · (m / 3M)^(1/3): half around a star of 8 solar masses, double at 2 AU
    expect(moonStabilityLimitKm(1, 0, M_EARTH_KG, 8) / moonStabilityLimitKm(1, 0, M_EARTH_KG, 1)).toBeCloseTo(0.5, 12);
    expect(moonStabilityLimitKm(2, 0, M_EARTH_KG, 1) / moonStabilityLimitKm(1, 0, M_EARTH_KG, 1)).toBeCloseTo(2, 12);
    expect(codes(earthAt((p) => ((p.sun.massMsun = 1.4), (p.planet.semiMajorAU = 0.4))))).toContain('moonHill');
  });
  test('mass outside 0.6 to 1.4, luminosity far from M⁴, long steps, guests away from the reference', () => {
    expect(codes(earthAt((p) => (p.sun.massMsun = 0.5)))).toContain('massRange');
    expect(codes(earthAt((p) => (p.sun.luminosity = 2.5)))).toContain('offMainSequence');
    expect(codes(earthAt((p) => (p.sun.luminosity = 1.9)))).not.toContain('offMainSequence');
    const step = (p: Params) => constellationFlags(p).filter((f) => f.code === 'coarseStep').map((f) => [f.level, +f.values.stepDays.toFixed(2), f.values.cycleYears]);
    // no year is long enough for a long step ...
    expect(step(earthAt((p) => (p.planet.semiMajorAU = 2)))).toEqual([]);
    expect(step(earthAt((p) => ((p.planet.semiMajorAU = 2.5), (p.sun.massMsun = 0.6))))).toEqual([]);
    // ... only a guest cycle beyond the budget (300 years at 60 AU: 133 steps per year), and fewer steps by hand
    const guest = (a: number) => Object.assign(skyPreset(), { guest: { ...skyPreset().guest, semiMajorAU: a } });
    expect(step(guest(45))).toEqual([]); // 195 years, 1.8 d
    expect(step(guest(60))).toEqual([['rot', 2.75, 300]]);
    expect(step(earthAt((p) => (p.model.stepsPerYear = 122)))).toEqual([['gelb', 2.99, 0]]);
    expect(step(earthAt((p) => (p.model.stepsPerYear = 73)))).toEqual([['rot', 5, 0]]);
    const s = skyPreset();
    s.planet.semiMajorAU = 1.1;
    expect(codes(s)).toContain('guestReference');
  });
  test('every flag has a German and an English sentence without open placeholders', () => {
    const p = skyPreset();
    Object.assign(p.sun, { massMsun: 1.5, luminosity: 0.2 });
    p.planet.semiMajorAU = 0.3;
    const cycle = skyPreset();
    cycle.guest.semiMajorAU = 60;
    const flags = [...constellationFlags(p), ...constellationFlags(cycle), ...constellationFlags(earthAt((q) => (q.model.stepsPerYear = 73)))];
    expect(new Set(flags.map((f) => f.code)).size).toBe(6);
    expect(new Set(flags.filter((f) => f.code === 'coarseStep').map(flagText)).size).toBe(2);
    try {
      for (const lang of ['de', 'en'] as const) {
        setLang(lang);
        const texts = [...flags.map(flagText), ...constellationLines(p)];
        for (const s of texts) expect(s).not.toMatch(/[{}]|undefined|NaN/);
        if (lang === 'en') for (const s of texts) expect(s).not.toMatch(/\b(der|die|das|und|liegt|Jahr)\b/);
      }
    } finally {
      setLang('de');
    }
  });
  test('the run itself warns beyond the runaway-greenhouse limit, and not for Earth', () => {
    expect(runFull(earthPreset()).r.warnings.some((w) => w.code === 'runaway')).toBe(false);
    expect(runFull(earthAt((p) => (p.planet.semiMajorAU = 0.8))).r.warnings.some((w) => w.code === 'runaway')).toBe(true);
  });
});

/** Every number in a result: plain values and typed arrays, at any depth. */
function worstNumber(v: unknown, path = 'r'): string | null {
  if (typeof v === 'number') return Number.isFinite(v) ? null : path;
  if (ArrayBuffer.isView(v)) {
    const a = v as unknown as ArrayLike<number>;
    for (let i = 0; i < a.length; i++) if (!Number.isFinite(a[i])) return `${path}[${i}]`;
    return null;
  }
  if (v && typeof v === 'object') {
    for (const [k, x] of Object.entries(v)) {
      const bad = worstNumber(x, `${path}.${k}`);
      if (bad) return bad;
    }
  }
  return null;
}

describe('no NaN at any limit of the three sliders', () => {
  const limit = (path: string): [number, number] => {
    for (const g of GROUPS) for (const it of g.items) if (it.kind === 'num' && it.path === path) return [it.min, it.max];
    throw new Error(`no slider for ${path}`);
  };
  const M = limit('sun.massMsun');
  const L = limit('sun.luminosity');
  const A = limit('planet.semiMajorAU');
  test('the sliders exist with the ranges of the architecture', () => {
    expect(M).toEqual([0.6, 1.4]);
    expect(A[0]).toBeLessThanOrEqual(0.36); // Earth's flux around the lightest star: sqrt(0.6^4)
    expect(A[1]).toBeGreaterThanOrEqual(1.96); // and around the heaviest: sqrt(1.4^4)
    expect(L[0]).toBeLessThanOrEqual(mainSequenceLuminosity(0.6));
    expect(L[1]).toBeGreaterThanOrEqual(mainSequenceLuminosity(1.4));
  });
  test('the reference run has no non-finite number, so the walk below means something', () => {
    expect(worstNumber(runFull(skyPreset(), { ringLight: true }).r)).toBeNull();
  });
  const corners: [number, number, number][] = [];
  for (const m of M) for (const l of L) for (const a of A) corners.push([m, l, a]);
  test.each(corners)('Earth at %s Msun, %s Lsun, %s AU', (m, l, a) => {
    const p = earthAt((q) => (Object.assign(q.sun, { massMsun: m, luminosity: l }), (q.planet.semiMajorAU = a)));
    expect(worstNumber(runFull(p).r)).toBeNull();
  });
  test.each(corners.filter(([, l]) => l === L[0]))('sky preset (ring, guests, moons) at %s Msun, %s Lsun, %s AU', (m, l, a) => {
    const p = skyPreset();
    Object.assign(p.sun, { massMsun: m, luminosity: l });
    p.planet.semiMajorAU = a;
    expect(worstNumber(runFull(p, { ringLight: true }).r)).toBeNull();
    expect(constellationLines(p).join(' ')).not.toMatch(/NaN|undefined/);
  });
});

describe('world files written before the constellation', () => {
  test('a file without the two parameters reads as 1 solar mass at 1 AU and says so', () => {
    const old = JSON.parse(JSON.stringify(earthPreset())) as { sun: Record<string, unknown>; planet: Record<string, unknown> };
    delete old.sun.massMsun;
    delete old.planet.semiMajorAU;
    const r = normalizeParams(old);
    expect(r.params.sun.massMsun).toBe(1);
    expect(r.params.planet.semiMajorAU).toBe(1);
    expect(r.filled.sort()).toEqual(['planet.semiMajorAU', 'sun.massMsun']);
    expect(r.warnings).toEqual([]);
  });
});
