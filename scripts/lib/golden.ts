// Goldens: a small fingerprint of one full model run per preset, stored in tests/golden/<preset>.json.
// A refactor proves "model output unchanged" by comparing a fresh run with them (tests/golden.test.ts, npm run -s golden).
// Pinned: every field of the result of analyze() (ClimateResult), ring-light table included.
//   exact, scalars, bands  readable values (bands: zonal, land, sea, coast, inland), rounded to DECIMALS, compared with TOLERANCE
//   digest                 one checksum for every other field, so nothing is left out and a field added later is pinned too
// Not pinned: wall-clock times; text (names, labels, notes, warnings: free to be reworded or turned into codes), except the
// categories in zones and humidity; inputs that do not reach the result of a preset (a ring or guest that is switched off);
// model functions that analyze() does not call (margin.ts, ringscan.ts, the per-frame sky and orbit helpers of src/three).
// Contract: fingerprint(), snapshot() and diffGolden() are pure, readGolden() only reads. Writing lives in scripts/golden.ts
// (npm run golden -- --update) and nowhere else. Agents never read the JSON files; they read the diff lines.
import { readFileSync } from 'node:fs';
import type { ClimateResult } from '../../src/model/analysis';
import { cloneParams, type Params } from '../../src/model/params';
import { PRESETS, lines, runFull } from './run';

export const GOLDEN_PRESETS = ['earth', 'ring', 'guest', 'sky'] as const;
export type GoldenPreset = (typeof GOLDEN_PRESETS)[number];
/** Decimals of the stored values (°C, m, W/m², degrees). */
export const DECIMALS = 3;
/** Comparison tolerance: one unit of the last stored digit. `exact` values allow none. */
export const TOLERANCE = 10 ** -DECIMALS;
/** Decimals and tolerance of the digest checksums (means of asinh(x), so the scale is relative above 1 and absolute below). */
export const DIGEST_DECIMALS = 9;
export const DIGEST_TOLERANCE = 10 ** -DIGEST_DECIMALS;
/** Result fields without a digest: wall-clock times, the preset name, and what `exact`, `scalars` and `bands.lat` hold in full. */
export const DIGEST_SKIP: readonly string[] = ['timingMs', 'name', 'nb', 'days', 'lat', 'globalMeanT', 'globalMeanQ'];
/** Keys skipped at any depth: prose that may be reworded or become codes with parameters. */
export const PROSE_KEYS: readonly string[] = ['warnings', 'note', 'notes'];
/** Fields whose strings are categories (model output), not text. */
const CATEGORY_FIELDS: readonly string[] = ['zones', 'humidity'];

export interface Golden {
  preset: string;
  decimals: number;
  digestDecimals: number;
  /** Discrete results, compared with ===: grid size, spin-up, ice and snow lines (equatorward band edge, null = none). */
  exact: Record<string, number | boolean | null>;
  /** Rounded scalars: global mean temperature (°C) and insolation (W/m²), cell edges and dry belt (degrees). */
  scalars: Record<string, number>;
  /** Rounded band tables in grid order (south to north): latitude, annual zonal mean, coldest/warmest month of the land, sea, coast and inland columns, max sea ice. */
  bands: Record<string, number[]>;
  /**
   * One checksum per remaining result field: [count of numbers, position-weighted mean of asinh(x)], plus a hash of its
   * flags, nulls and categories if it has any. A change of one value among n shows when it exceeds about n × 1e-9
   * (relative for |x| > 1, absolute below); a change of many values shows much earlier.
   */
  digest: Record<string, (number | string)[]>;
}

const roundTo = (x: number, decimals: number): number => {
  if (!Number.isFinite(x)) throw new Error('golden: model output contains a non-finite value');
  const v = Number(x.toFixed(decimals));
  return v === 0 ? 0 : v; // no -0 in the file
};
const round = (x: number): number => roundTo(x, DECIMALS);

const fnv1a = (s: string): string => {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16).padStart(8, '0');
};

/** Checksum of one result field (see Golden.digest). Object keys are visited in sorted order, arrays in index order. */
export function digestOf(value: unknown, categories = false): (number | string)[] {
  let n = 0, sum = 0;
  const marks: string[] = []; // discrete leaves: flags, nulls, non-finite numbers, categories
  const num = (x: number) => {
    if (!Number.isFinite(x)) { marks.push(String(x)); return; }
    n++;
    sum += (1 + ((n * 0.6180339887498949) % 1)) * Math.asinh(x); // weight in [1, 2): position matters
  };
  const walk = (v: unknown): void => {
    if (typeof v === 'number') num(v);
    else if (typeof v === 'string') { if (categories) marks.push(v); } // other text is not pinned
    else if (typeof v === 'boolean' || v === null) marks.push(String(v));
    else if (v === undefined) return; // an absent optional value
    else if (ArrayBuffer.isView(v)) { const a = v as unknown as ArrayLike<number>; for (let i = 0; i < a.length; i++) num(a[i]); }
    else if (Array.isArray(v)) for (const x of v) walk(x);
    else if (typeof v === 'object') { for (const k of Object.keys(v).sort()) if (!PROSE_KEYS.includes(k)) walk((v as Record<string, unknown>)[k]); }
    else throw new Error(`golden: cannot fingerprint a ${typeof v}`);
  };
  walk(value);
  const out: (number | string)[] = [n, n ? roundTo(sum / n, DIGEST_DECIMALS) : 0];
  if (marks.length) out.push(fnv1a(marks.join('\n')));
  return out;
}

/** Fingerprint of a finished run. `r` must come from runFull(p, { ringLight: true }) to be comparable with the stored goldens. */
export function fingerprint(preset: string, r: ClimateResult, p: Params): Golden {
  const L = lines(r, p);
  const col = (a: ArrayLike<number>) => Array.from(a, round);
  const fields = r as unknown as Record<string, unknown>;
  const digest: Golden['digest'] = {};
  for (const k of Object.keys(fields).sort()) {
    if (!DIGEST_SKIP.includes(k) && !PROSE_KEYS.includes(k)) digest[k] = digestOf(fields[k], CATEGORY_FIELDS.includes(k));
  }
  return {
    preset,
    decimals: DECIMALS,
    digestDecimals: DIGEST_DECIMALS,
    exact: {
      bands: r.nb, days: r.days, spinupYears: r.spinup.years, converged: r.spinup.converged,
      iceLineN: L.ice.n, iceLineS: L.ice.s, snowLineN: L.snow.n, snowLineS: L.snow.s,
    },
    scalars: {
      globalMeanC: round(r.globalMeanT), globalMeanQ: round(r.globalMeanQ),
      hadleyDeg: round(r.hadleyDeg), ferrelDeg: round(r.ferrelDeg), dryBeltFromDeg: round(r.dryBelt[0]), dryBeltToDeg: round(r.dryBelt[1]),
    },
    bands: {
      lat: col(r.lat),
      zonalAnnualC: col(r.stats.zonal.annual),
      landColdestC: col(r.stats.land.coldest),
      landWarmestC: col(r.stats.land.warmest),
      seaColdestC: col(r.stats.meer.coldest),
      seaWarmestC: col(r.stats.meer.warmest),
      coastColdestC: col(r.stats.kueste.coldest),
      coastWarmestC: col(r.stats.kueste.warmest),
      inlandColdestC: col(r.stats.binnen.coldest),
      inlandWarmestC: col(r.stats.binnen.warmest),
      seaIceMaxM: col(L.iceMax),
    },
    digest,
  };
}

/** Fingerprint of one full run (same sequence as the worker, ring-light table included). */
export const snapshot = (preset: string, p: Params): Golden => fingerprint(preset, runFull(p, { ringLight: true }).r, p);

/** Fresh fingerprint of an unmodified preset. */
export const goldenOf = (name: GoldenPreset): Golden => snapshot(name, cloneParams(PRESETS[name]()));

/** Deterministic file text: fixed key order, one table per line, LF, trailing newline. */
export function serialize(g: Golden): string {
  const rows = (o: Record<string, unknown>) => Object.entries(o).map(([k, v]) => `    ${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(',\n');
  return [
    '{', `  "preset": ${JSON.stringify(g.preset)},`, `  "decimals": ${g.decimals},`, `  "digestDecimals": ${g.digestDecimals},`,
    '  "exact": {', rows(g.exact), '  },', '  "scalars": {', rows(g.scalars), '  },', '  "bands": {', rows(g.bands), '  },',
    '  "digest": {', rows(g.digest), '  }', '}', '',
  ].join('\n');
}

export const goldenUrl = (name: string): URL => new URL(`../../tests/golden/${name}.json`, import.meta.url);

/** File text with LF line ends, or null if the file does not exist. */
export function readGoldenText(name: string): string | null {
  try {
    return readFileSync(goldenUrl(name), 'utf8').replace(/\r\n?/g, '\n');
  } catch (e) {
    if ((e as { code?: string }).code === 'ENOENT') return null;
    throw e;
  }
}

export function readGolden(name: string): Golden {
  const text = readGoldenText(name);
  if (text === null) throw new Error(`tests/golden/${name}.json is missing (create it: npm run -s golden -- --update)`);
  return JSON.parse(text) as Golden;
}

const show = (v: unknown) => (v === undefined ? 'missing' : JSON.stringify(v));
const keysOf = (a: object | undefined, b: object | undefined) => [...new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})])];

/** Differences between a stored golden and a fresh fingerprint, one readable line each; empty = equal within the tolerances. */
export function diffGolden(golden: Golden, fresh: Golden): string[] {
  const out: string[] = [];
  const tol = TOLERANCE * (1 + 1e-6), dtol = DIGEST_TOLERANCE * (1 + 1e-6);
  if (golden.preset !== fresh.preset) out.push(`preset: golden ${show(golden.preset)}, now ${show(fresh.preset)}`);
  if (golden.decimals !== fresh.decimals) out.push(`decimals: golden ${show(golden.decimals)}, now ${show(fresh.decimals)} (format changed)`);
  if (golden.digestDecimals !== fresh.digestDecimals) out.push(`digestDecimals: golden ${show(golden.digestDecimals)}, now ${show(fresh.digestDecimals)} (format changed)`);
  for (const k of keysOf(golden.exact, fresh.exact)) {
    const a = golden.exact?.[k], b = fresh.exact?.[k];
    if (a !== b) out.push(`exact.${k}: golden ${show(a)}, now ${show(b)}`);
  }
  for (const k of keysOf(golden.scalars, fresh.scalars)) {
    const a = golden.scalars?.[k], b = fresh.scalars?.[k];
    if (typeof a !== 'number' || typeof b !== 'number') out.push(`scalars.${k}: golden ${show(a)}, now ${show(b)}`);
    else if (!(Math.abs(a - b) <= tol)) out.push(`scalars.${k}: golden ${a}, now ${b} (delta ${(b - a).toFixed(DECIMALS)})`);
  }
  for (const k of keysOf(golden.bands, fresh.bands)) {
    const a = golden.bands?.[k], b = fresh.bands?.[k];
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
      out.push(`bands.${k}: golden ${Array.isArray(a) ? a.length + ' values' : show(a)}, now ${Array.isArray(b) ? b.length + ' values' : show(b)}`);
      continue;
    }
    let n = 0, worst = -1, max = 0;
    for (let i = 0; i < a.length; i++) {
      const d = Math.abs(a[i] - b[i]);
      if (d <= tol) continue;
      n++;
      if (!(d <= max)) { max = d; worst = i; } // a NaN delta (non-number in the file) also lands here
    }
    if (n) out.push(`bands.${k}: ${n} of ${a.length} differ, largest at lat ${show(fresh.bands.lat?.[worst])}: golden ${show(a[worst])}, now ${show(b[worst])}`);
  }
  for (const k of keysOf(golden.digest, fresh.digest)) {
    const a = golden.digest?.[k], b = fresh.digest?.[k];
    const same = Array.isArray(a) && Array.isArray(b) && a.length === b.length
      && a.every((x, i) => (typeof x === 'number' && typeof b[i] === 'number' ? Math.abs(x - (b[i] as number)) <= dtol : x === b[i]));
    if (!same) out.push(`digest.${k}: golden ${show(a)}, now ${show(b)}`);
  }
  return out;
}
