// The shape of a checkpoint set: what a world file (world.json key `checkpoints`) or a file loaded in the
// "Prüfpunkte" tab may hold. Contract: pure. It checks only what the analysis and the view rely on, so that a set
// that passes cannot stop a model run; unknown keys are allowed and kept. Checkpoints are not a model input: they
// change what is reported about a run, never its numbers, so they do not enter the input hash.
import type { CheckpointConfig, ColumnKey } from '../model/analysis';

/** A checkpoint set that travels with a world: the config and the name of what it was loaded from. */
export interface WorldCheckpoints {
  source: string;
  config: CheckpointConfig;
  /** keys a newer version added, kept when the file is saved */
  [key: string]: unknown;
}

/** The first thing wrong with a set: the checkpoint it is in (0-based; null: the set itself) and the key. */
export interface CheckpointProblem {
  at: number | null;
  key: string;
}

const COLUMN_KEYS: readonly ColumnKey[] = ['meer', 'land', 'kueste', 'binnen', 'zonal'];
const SPECIAL = ['gaststernWinter', 'ringwinter', 'polarnacht'];

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const optional = (v: unknown, ok: (x: unknown) => boolean): boolean => v === undefined || ok(v);
const str = (v: unknown): boolean => typeof v === 'string';
const num = (v: unknown): boolean => typeof v === 'number' && Number.isFinite(v);
const range = (v: unknown): boolean => isObj(v) && optional(v.min, num) && optional(v.max, num);
const list = (v: unknown): boolean => Array.isArray(v) && v.every(str);

const RULES: Record<string, (v: unknown) => boolean> = {
  id: str,
  name: str,
  herkunft: (v) => optional(v, str),
  kriterium: (v) => optional(v, str),
  saeulen: (v) => optional(v, (x) => Array.isArray(x) && x.every((c) => COLUMN_KEYS.includes(c as ColumnKey))),
  kaeltesterMonat: (v) => optional(v, range),
  waermsterMonat: (v) => optional(v, range),
  jahresmittel: (v) => optional(v, range),
  monateUeber: (v) => optional(v, (x) => isObj(x) && num(x.grad) && num(x.min)),
  feuchte: (v) => optional(v, list),
  nichtFeuchte: (v) => optional(v, list),
  spezial: (v) => optional(v, (x) => SPECIAL.includes(x as string)),
  minHoeheGrad: (v) => optional(v, num),
  minVerlust: (v) => optional(v, num),
  minTage: (v) => optional(v, num),
};

/** null when `cfg` is a usable CheckpointConfig. */
export function checkpointProblem(cfg: unknown): CheckpointProblem | null {
  if (!isObj(cfg) || !Array.isArray(cfg.pruefpunkte)) return { at: null, key: 'pruefpunkte' };
  for (let k = 0; k < cfg.pruefpunkte.length; k++) {
    const def: unknown = cfg.pruefpunkte[k];
    if (!isObj(def)) return { at: k, key: 'id' };
    for (const [key, ok] of Object.entries(RULES)) if (!ok(def[key])) return { at: k, key };
  }
  return null;
}

/** The problem of a `checkpoints` value of a world file, as one English line; '' when it is usable. */
export function worldCheckpointsProblem(v: unknown): string {
  if (!isObj(v)) return 'checkpoints is not an object';
  if (typeof v.source !== 'string') return 'checkpoints.source is not a string';
  const p = checkpointProblem(v.config);
  return p ? `checkpoints.config${p.at === null ? '' : `.pruefpunkte[${p.at}]`}.${p.key} is not valid` : '';
}
