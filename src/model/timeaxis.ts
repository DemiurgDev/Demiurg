// Time axis: how many steps a run takes per planet year, and how long one step is.
// The rule: the model always steps in about one Earth day, the step it was calibrated with. `model.stepsPerYear`
// counts the steps of one EARTH year (365); a planet year of y Earth years takes
//   N = round(stepsPerYear · y) steps of yearS / N each, never fewer than MIN_STEPS (4 per month).
// So a slot of every per-step table (insolation, guest flux, YearResult, result arrays) is about one Earth day, and
// "Tag" in the views counts them; the 12 months stay equal parts of the year whatever N is.
// Why: the scheme is not step-independent (Earth with four times the steps is 0.4 K warmer) and the calibration
// belongs to the one-day step, so another year must not bring another step.
// The one longer step left is the guest-star cycle: beyond GUEST_CYCLE_STEPS steps in all it is stepped coarser
// (cycleStepsPerYear), which makes it colder (flag coarseStep in validity.ts gives the numbers). The shown year is
// computed with N steps, but from a state of that cycle, so it inherits the error.
// Contract: pure. For 1 Earth year both functions return exactly what the fixed axis had (365; 73 as the floor of
// the coarse cycle). The step is within 0.14 % of the calibrated one for years of one Earth year or more and
// within 1 % down to 51 steps; only below MIN_STEPS / stepsPerYear Earth years does it get shorter.
// Not captured: the remaining dependence on the step itself (see above), and day and night: a step is a daily mean
// of about one Earth day, however long the planet's own day is.
import type { Constellation } from './constellation';
import type { Params } from './params';

/** Lower limit of the steps per planet year: 4 in each of the 12 months. The sliders reach 51 at the shortest year. */
export const MIN_STEPS = 48;
/** Step budget of the guest-star cycle; a longer cycle takes coarser steps. */
export const GUEST_CYCLE_STEPS = 40000;
/** The coarse cycle keeps at least this many steps per Earth year (5 days each), even beyond the budget. */
const COARSE_STEPS_PER_EARTH_YEAR = 73;

/** Steps per planet year. */
export function stepsPerPlanetYear(p: Pick<Params, 'model'>, c: Pick<Constellation, 'yearYears'>): number {
  return Math.max(MIN_STEPS, Math.round(p.model.stepsPerYear * c.yearYears));
}

/** The guest cycle in whole planet years. */
export function cycleYears(periodYears: number): number {
  return Math.max(1, Math.round(periodYears));
}

/** Steps per planet year inside a guest cycle of `years` planet years; `steps` = stepsPerPlanetYear, never exceeded. */
export function cycleStepsPerYear(steps: number, years: number, c: Pick<Constellation, 'yearYears'>): number {
  if (years * steps <= GUEST_CYCLE_STEPS) return steps;
  const floor = Math.max(MIN_STEPS, Math.round(COARSE_STEPS_PER_EARTH_YEAR * c.yearYears));
  return Math.min(steps, Math.max(floor, Math.floor(GUEST_CYCLE_STEPS / years)));
}
