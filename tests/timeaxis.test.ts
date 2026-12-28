// M25, time axis: the step count follows the year (src/model/timeaxis.ts). Anchors: the calibrated step is
// 1 / 365 of Earth's year; the slider range of the year is 50.7 d (1.4 Msun, 0.3 AU) to 1864 d (0.6 Msun, 2.5 AU).
import { describe, expect, test } from 'vitest';
import { runFull } from '../scripts/lib/run';
import { computeRingLight } from '../src/model/analysis';
import { YEAR_S } from '../src/model/constants';
import { deriveConstellation, keplerYears } from '../src/model/constellation';
import { earthPreset, type Params } from '../src/model/params';
import { ClimateSimulation } from '../src/model/simulation';
import { cycleStepsPerYear, stepsPerPlanetYear } from '../src/model/timeaxis';
import { ringPreset } from '../src/presets/demo';

/** Earth with a year of y Earth years and unchanged flux. */
const earthYear = (y: number, stepsPerYear = 365): Params => {
  const p = earthPreset();
  p.planet.semiMajorAU = Math.pow(y, 2 / 3);
  p.sun.luminosity = p.planet.semiMajorAU ** 2;
  p.model.stepsPerYear = stepsPerYear;
  return p;
};

describe('steps of one Earth day', () => {
  const p = earthPreset();
  const stepOff = (yearYears: number) => Math.abs(yearYears / stepsPerPlanetYear(p, { yearYears }) / (1 / 365) - 1);
  test('Earth\'s year has exactly 365 steps of the former length', () => {
    const sim = new ClimateSimulation(p);
    expect(sim.days).toBe(365);
    expect(sim.model.s.dt).toBe(YEAR_S / 365);
  });
  test('within 0.14 % from one Earth year on, within 1 % down to the shortest year of the sliders', () => {
    const shortest = keplerYears(0.3, 1.4);
    const longest = keplerYears(2.5, 0.6);
    expect(shortest * 365.25).toBeCloseTo(50.7, 1);
    let long = 0;
    let short = 0;
    for (let k = 0; k <= 5000; k++) {
      long = Math.max(long, stepOff(1 + ((longest - 1) * k) / 5000));
      short = Math.max(short, stepOff(shortest + ((1 - shortest) * k) / 5000));
    }
    expect(long).toBeLessThan(0.0014);
    expect(short).toBeLessThan(0.01);
  });
  test('never fewer than 48 steps: 4 in every month', () => {
    expect(stepsPerPlanetYear(p, { yearYears: 0.01 })).toBe(48);
    const hot = earthYear(0.05);
    const r = runFull(hot).r;
    expect(r.days).toBe(48);
    expect(r.stats.zonal.monthly.every((v) => Number.isFinite(v))).toBe(true);
  });
  test('a year of 687 d has 687 slots in every table', () => {
    const q = ringPreset();
    q.guest.enabled = false;
    q.planet.semiMajorAU = 1.524;
    const { r } = runFull(q);
    const sim = new ClimateSimulation(q);
    sim.run();
    expect(deriveConstellation(q.sun, q.planet).yearDays).toBeCloseTo(687.2, 1);
    expect([r.days, sim.year(0).days, sim.info.insol.days]).toEqual([687, 687, 687]);
    for (const a of [r.daily.meer, r.qSun, r.dayLength, r.iceThickness]) expect(a.length).toBe(687 * r.nb);
    expect(r.lambdaDeg.length).toBe(687);
  });
  test.each([1.524, 0.8, 0.3])('at %s AU polar night and ring-dark days add up to at most the year', (a) => {
    const q = ringPreset();
    q.guest.enabled = false;
    q.planet.semiMajorAU = a;
    const { r } = runFull(q);
    const sim = new ClimateSimulation(q);
    const year = sim.info.constellation.yearDays;
    for (let i = 0; i < r.nb; i++) expect(r.polarNightDays[i] + r.polarDayDays[i]).toBeLessThanOrEqual(year * (1 + 1e-12));
    expect(Math.max(...r.polarNightDays)).toBeGreaterThan(0.4 * year);
    // a threshold no ring light reaches: every sampled night is dark, so the days must add up to the year itself
    for (const d of computeRingLight(q, sim, 1e9)!.darkDays) expect(d).toBeCloseTo(year, 9);
  });
});

describe('the step error no longer grows with the year', () => {
  // Against four times the steps Earth is 0.41 K colder; the calibration contains that. Before M25 the offset was
  // 1.0 K at 3 Earth years and 1.5 K at 5 (365 fixed steps); now it must stay Earth's. (Single bands at the ice
  // edge differ by more, at Earth's own year too: see docs/milestones/M25.md.)
  const offset = (y: number) => runFull(earthYear(y, 1460)).r.globalMeanT - runFull(earthYear(y)).r.globalMeanT;
  test('global offset at 3 Earth years = Earth\'s, within 0.1 K', () => {
    const earth = offset(1);
    expect(earth).toBeGreaterThan(0.2);
    expect(Math.abs(offset(3) - earth)).toBeLessThan(0.1);
  });
  test('no kink at Earth\'s year: 0.999 and 1.001 AU at Earth\'s flux differ by less than 0.05 K', () => {
    const mean = (a: number) => runFull(earthYear(Math.pow(a, 1.5))).r.globalMeanT;
    expect(Math.abs(mean(0.999) - mean(1.001))).toBeLessThan(0.05);
  });
});

describe('guest cycle: a budget of 40 000 steps', () => {
  test.each([
    // steps, cycle years, Earth years per year -> steps per year in the cycle
    [365, 76, 1, 365], // 27 740 steps, untouched
    [365, 300, 1, 133], // 40 000 / 300
    [365, 1000, 1, 73], // floor: 5-day steps
    [1863, 59, 5.103, 677], // 40 000 / 59
    [1863, 200, 5.103, 373], // the floor in Earth days, not 73 steps of 25 days
    [51, 2160, 0.139, 48], // the floor of 4 steps per month
    [48, 5000, 0.05, 48], // never more than the full path takes
  ])('%s steps, %s years of %s Earth years: %s', (steps, years, yearYears, expected) => {
    expect(cycleStepsPerYear(steps, years, { yearYears })).toBe(expected);
  });
});
