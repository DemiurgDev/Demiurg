// Tipping-threshold map: global mean of the warm start over one x parameter × the absolute luminosity of the
// main sun, the tipping luminosity per x column and the current setting's buffer to it.
// Contract: pure; `p` is never changed. Every run has the guest stars switched off (darkest, conservative case:
// guest stars only add light). Luminosity rows lie on a lattice L0·(1 + i·step) around the current L0.
// Monotonicity (warm at L ⇒ warm above L) saves runs: a column is evaluated top-down; below the first frozen cell
// two confirming runs are made (the row directly below and the bottom row), and if both are frozen the rows between
// are taken as frozen without a run (globalC null). If a confirming run is warm the assumption failed: the column
// is evaluated in full and flagged `monotone: false`, and its threshold is taken above the highest frozen cell.
// Not detected: a warm island strictly between the two confirming rows (tests/stability-rules.test.ts shows the
// assumption holds on full columns).
import { SNOWBALL_C, globalWarmStart } from './margin';
import type { SurfaceInput } from './surface';
import { cloneParams, type Params } from './params';

export type StabilityX = 'tilt' | 'transmission' | 'ocean' | 'radius';

export interface XAxisDef {
  /** parameter path (as in src/ui/schema.ts) */
  path: string;
  /** default grid */
  from: number;
  to: number;
  step: number;
  /** limits of the slider in the UI */
  min: number;
  max: number;
  get: (p: Params) => number;
  set: (p: Params, v: number) => void;
}

export const X_AXES: Record<StabilityX, XAxisDef> = {
  tilt: {
    path: 'planet.obliquityDeg', from: 20, to: 50, step: 2.5, min: 0, max: 70,
    get: (p) => p.planet.obliquityDeg, set: (p, v) => void (p.planet.obliquityDeg = v),
  },
  transmission: {
    path: 'ring.transmission', from: 0.1, to: 1, step: 0.1, min: 0.05, max: 1,
    get: (p) => p.ring.transmission, set: (p, v) => void (p.ring.transmission = v),
  },
  ocean: {
    path: 'planet.oceanFraction', from: 0.4, to: 0.9, step: 0.05, min: 0.4, max: 0.9,
    get: (p) => p.planet.oceanFraction, set: (p, v) => void (p.planet.oceanFraction = v),
  },
  radius: {
    path: 'planet.radiusRE', from: 0.8, to: 2.2, step: 0.1, min: 0.8, max: 2.2,
    get: (p) => p.planet.radiusRE, set: (p, v) => void (p.planet.radiusRE = v),
  },
};

/** Why an x parameter does nothing for this world (null = usable). */
export function xUnavailable(p: Params, x: StabilityX): 'no-ring' | 'earth-land' | 'map-land' | null {
  if (x === 'transmission' && !p.ring.enabled) return 'no-ring';
  if (x === 'ocean' && p.planet.landMode !== 'uniform') return p.planet.landMode === 'map' ? 'map-land' : 'earth-land';
  return null;
}

/** recommended safety buffer: luminosity at least threshold / (1 − 0.05) */
export const RECOMMENDED_BUFFER = 0.05;

export interface StabilityOptions {
  x?: StabilityX;
  /** x values instead of the default grid (tests, reduced grids) */
  xValues?: number[];
  /** luminosity range as factors on the current value, and the lattice step */
  lumFrom?: number;
  lumTo?: number;
  lumStep?: number;
  /** how far the rows may be widened when the current column shows no threshold */
  widenMin?: number;
  widenMax?: number;
  /** relative width of the final bisection bracket */
  tol?: number;
  /** false: evaluate every cell (no monotonicity shortcut) */
  monotone?: boolean;
  /** land fraction from a map; needed when p.planet.landMode is 'map' (src/model/surface.ts) */
  surface?: SurfaceInput;
}

export type ColumnState = 'tip' | 'warm' | 'frozen';

export interface StabilityColumn {
  x: number;
  state: ColumnState;
  /** tipping luminosity (L☉), null when the column is warm or frozen throughout */
  tipL: number | null;
  /** false: a warm cell was found below a frozen one */
  monotone: boolean;
}

export interface StabilityMap {
  x: StabilityX;
  xs: number[];
  /** absolute luminosities of the rows, ascending */
  lums: number[];
  /** [column][row] global mean in °C; null = frozen by monotonicity, not run */
  globalC: (number | null)[][];
  frozen: boolean[][];
  columns: StabilityColumn[];
  current: {
    x: number;
    L: number;
    globalC: number;
    frozen: boolean;
    state: ColumnState;
    tipL: number | null;
    /** (1 − tipL / L) · 100; negative = frozen, the sun must get brighter */
    bufferPct: number | null;
  };
  /** column with the highest threshold (worst case in the range) */
  worst: { x: number; tipL: number } | null;
  runs: number;
  ms: number;
}

const ix = (f: number, step: number) => Math.round((f - 1) / step);

export function stabilityMap(p: Params, options: StabilityOptions = {}, onProgress?: (done: number, total: number) => void): StabilityMap {
  const t0 = performance.now();
  const xId = options.x ?? 'tilt';
  const ax = X_AXES[xId];
  const step = options.lumStep ?? 0.025;
  const tol = options.tol ?? 0.002;
  const monotone = options.monotone ?? true;
  let iLo = ix(options.lumFrom ?? 0.9, step);
  let iHi = ix(options.lumTo ?? 1.15, step);
  const iMin = Math.max(ix(options.widenMin ?? 0.7, step), Math.ceil((1e-3 - 1) / step));
  const iMax = ix(options.widenMax ?? 1.5, step);
  const xs = options.xValues ?? gridValues(ax.from, ax.to, ax.step);
  const L0 = p.sun.luminosity;
  const x0 = ax.get(p);
  const base = cloneParams(p);
  base.guest.enabled = false;
  const lum = (i: number) => L0 * (1 + i * step);

  // memo: the current column may coincide with a grid column, and bisection may hit lattice points
  const memo = new Map<string, number>();
  let runs = 0;
  const run = (x: number, L: number): number => {
    const key = `${x}|${L}`;
    const hit = memo.get(key);
    if (hit !== undefined) return hit;
    const q = cloneParams(base);
    ax.set(q, x);
    q.sun.luminosity = L;
    const g = globalWarmStart(q, options.surface);
    if (!Number.isFinite(g)) throw new Error(`model returned NaN at ${ax.path}=${x}, L=${L}`);
    runs++;
    memo.set(key, g);
    return g;
  };

  const bisectSteps = Math.max(1, Math.ceil(Math.log2(step / tol)));
  let done = 0;
  let total = 0;
  // rough: the grid columns top-down to about mid-range, the confirming runs and a bisection each, plus the current column
  const estimate = () => (xs.length + 1) * (Math.ceil((iHi - iLo + 1) * 0.6) + bisectSteps + 2);
  const tick = (n = 1) => {
    done += n;
    total = Math.max(total, estimate(), done);
    onProgress?.(done, total);
  };

  /** bisection between a frozen and a warm luminosity */
  const bisect = (x: number, lo: number, hi: number): number => {
    while ((hi - lo) / lo > tol) {
      const mid = (lo + hi) / 2;
      if (run(x, mid) < SNOWBALL_C) lo = mid;
      else hi = mid;
      tick();
    }
    return (lo + hi) / 2;
  };

  // 1. current column: decides how far the rows are widened
  const curG = run(x0, L0);
  tick();
  let state: ColumnState;
  let curTip: number | null = null;
  if (curG < SNOWBALL_C) {
    // frozen now: search upwards for the first warm lattice point
    let i = 1;
    while (i <= iMax && run(x0, lum(i)) < SNOWBALL_C) i++, tick();
    if (i > iMax) {
      state = 'frozen';
      iHi = iMax;
    } else {
      iHi = Math.max(iHi, i);
      state = 'tip';
      curTip = bisect(x0, lum(i - 1), lum(i));
    }
  } else {
    // warm now: search downwards for the first frozen lattice point
    let i = -1;
    while (i >= iMin && run(x0, lum(i)) >= SNOWBALL_C) i--, tick();
    if (i < iMin) {
      state = 'warm';
      iLo = iMin;
    } else {
      iLo = Math.min(iLo, i);
      state = 'tip';
      curTip = bisect(x0, lum(i), lum(i + 1));
    }
  }
  tick(0);

  // 2. grid columns, top-down
  const nRows = iHi - iLo + 1;
  const lums = Array.from({ length: nRows }, (_, r) => lum(iLo + r));
  const globalC: (number | null)[][] = [];
  const frozen: boolean[][] = [];
  const columns: StabilityColumn[] = [];
  for (const x of xs) {
    const g: (number | null)[] = new Array(nRows).fill(null);
    const fr: boolean[] = new Array(nRows).fill(false);
    let r = nRows - 1;
    for (; r >= 0; r--) {
      g[r] = run(x, lums[r]);
      fr[r] = g[r]! < SNOWBALL_C;
      tick();
      if (fr[r]) break;
    }
    let mono = true;
    if (r > 0) {
      // r = highest frozen row; confirm the row below and the bottom row, then fill or evaluate the rest
      const probe = (k: number) => {
        g[k] = run(x, lums[k]);
        fr[k] = g[k]! < SNOWBALL_C;
        tick();
        return fr[k];
      };
      const full = !monotone || !probe(r - 1) || (r - 1 > 0 && !probe(0));
      for (let k = r - 1; k >= 0; k--) {
        if (g[k] !== null) continue;
        if (full) probe(k);
        else {
          fr[k] = true;
          tick();
        }
      }
      for (let k = 0; k < r; k++) if (!fr[k]) mono = false;
    }
    let col: StabilityColumn;
    if (r < 0) col = { x, state: 'warm', tipL: null, monotone: mono };
    else if (r === nRows - 1) col = { x, state: 'frozen', tipL: null, monotone: mono };
    else col = { x, state: 'tip', tipL: bisect(x, lums[r], lums[r + 1]), monotone: mono };
    globalC.push(g);
    frozen.push(fr);
    columns.push(col);
  }

  let worst: StabilityMap['worst'] = null;
  for (const c of columns) if (c.tipL !== null && (!worst || c.tipL > worst.tipL)) worst = { x: c.x, tipL: c.tipL };
  onProgress?.(done, done);
  return {
    x: xId,
    xs,
    lums,
    globalC,
    frozen,
    columns,
    current: {
      x: x0, L: L0, globalC: curG, frozen: curG < SNOWBALL_C, state, tipL: curTip,
      bufferPct: curTip === null ? null : (1 - curTip / L0) * 100,
    },
    worst,
    runs,
    ms: performance.now() - t0,
  };
}

/** from..to in steps, without float drift */
export function gridValues(from: number, to: number, step: number): number[] {
  const n = Math.round((to - from) / step);
  return Array.from({ length: n + 1 }, (_, k) => +(from + k * step).toFixed(6));
}
