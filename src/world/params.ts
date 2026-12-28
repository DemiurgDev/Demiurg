// normalizeParams: model parameters read from a world file -> a complete, well-typed Params.
// The Earth preset is the template: every key it has is taken from the input when the input value has
// the same type (finite number, boolean, string from the allowed set), otherwise the template value is
// used: a missing key is listed in `filled` (normal for a file written before the parameter existed),
// an invalid value in `warnings` (as a sentence) and `invalid` (its path). Keys the template does not have are not copied (they survive a save
// through WorldUnknown.world instead).
// Contract: pure; never throws for any JSON input; the result shares nothing with the input.
// Model constants are stored sparsely (owner decision 2026-12-19): a world file holds only the `model` keys that
// differ from MODEL_DEFAULTS (modelDeviations). Reading with `sparseModel` fills every other `model` key from
// today's defaults without listing it in `filled`, so a recalibration reaches every saved world.

import { earthPreset, MODEL_DEFAULTS, type Params } from '../model/params';

/** Allowed values of the string parameters that are enums. */
export const PARAM_ENUMS: Record<string, readonly string[]> = {
  'planet.landMode': ['uniform', 'earth', 'map'],
  'planet.gravityMode': ['g', 'rho'],
};

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The `model` keys whose value differs from MODEL_DEFAULTS (what a world file stores), as `{ key: value }`. */
export function modelDeviations(model: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!isObj(model)) return out;
  const def = MODEL_DEFAULTS as unknown as Record<string, unknown>;
  for (const k of Object.keys(def)) if (Object.prototype.hasOwnProperty.call(model, k) && model[k] !== def[k]) out[k] = model[k];
  return out;
}

/** True when `p` is the sparse part (`model`) or inside it. */
const quiet = (sparse: boolean, p: string): boolean => sparse && (p === 'model' || p.startsWith('model.'));

function fill(tpl: Record<string, unknown>, raw: unknown, path: string, warn: string[], filled: string[], bad: string[], sparse = false): Record<string, unknown> {
  if (!isObj(raw)) {
    warn.push(`${path || 'params'}: not an object, defaults used`);
    bad.push(path || 'params');
    return fill(tpl, {}, path, [], [], [], sparse);
  }
  const src = raw;
  const out: Record<string, unknown> = {};
  for (const [k, def] of Object.entries(tpl)) {
    const p = path ? `${path}.${k}` : k;
    const has = Object.prototype.hasOwnProperty.call(src, k);
    const v = has ? src[k] : undefined;
    if (isObj(def)) {
      if (!has && !quiet(sparse, p)) filled.push(p);
      out[k] = fill(def, has ? v : {}, p, warn, has ? filled : [], bad, sparse);
      continue;
    }
    const ok =
      typeof def === 'number' ? typeof v === 'number' && Number.isFinite(v)
      : typeof def === 'boolean' ? typeof v === 'boolean'
      : typeof def === 'string' ? typeof v === 'string' && (!PARAM_ENUMS[p] || PARAM_ENUMS[p].includes(v))
      : false;
    if (ok) out[k] = v;
    else {
      out[k] = def;
      if (has) {
        warn.push(`${p}: invalid value ${JSON.stringify(v) ?? String(v)}, default ${JSON.stringify(def)} used`);
        bad.push(p);
      }
      else if (!quiet(sparse, p)) filled.push(p);
    }
  }
  return out;
}

export function normalizeParams(raw: unknown, opts: { sparseModel?: boolean } = {}): { params: Params; warnings: string[]; filled: string[]; invalid: string[] } {
  const warnings: string[] = [], filled: string[] = [], invalid: string[] = [];
  const tpl = earthPreset() as unknown as Record<string, unknown>;
  const params = fill(tpl, raw, '', warnings, filled, invalid, opts.sparseModel === true) as unknown as Params;
  return { params, warnings, filled, invalid };
}
