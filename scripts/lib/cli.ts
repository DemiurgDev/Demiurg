// Pure helper functions for scripts/sim.ts: arguments, paths, ranges.

export class UsageError extends Error {}

export interface Args {
  cmd: string;
  pos: string[];
  opts: Record<string, string[]>;
}

const FLAGS = new Set(['json', 'no-guest', 'margin', 'help', 'write', 'shot']);
const VALUE_OPTS = new Set(['preset', 'world', 'set', 'every', 'iter', 'filter', 'x', 'values', 'fetch', 'star', 'au', 'opt']);
/** String parameters with fixed values (LandMode, GravityMode in src/model/params.ts). */
export const ENUMS: Record<string, string[]> = { 'planet.landMode': ['uniform', 'earth', 'map'], 'planet.gravityMode': ['g', 'rho'] };

/** --opt value, --opt=value, flags without a value; the first non-option word is the command. Unknown options are errors. */
export function parseArgs(argv: string[], commands: string[], dflt = 'summary'): Args {
  const opts: Record<string, string[]> = {};
  const pos: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] === '-h' ? '--help' : argv[i];
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      const key = eq > 0 ? a.slice(2, eq) : a.slice(2);
      const flag = FLAGS.has(key);
      if (!flag && !VALUE_OPTS.has(key))
        throw new UsageError(`unknown option --${key}; options: ${[...VALUE_OPTS, ...FLAGS].map((k) => '--' + k).join(' ')}`);
      if (flag && eq > 0) throw new UsageError(`option --${key} takes no value`);
      let val = 'true';
      if (eq > 0) val = a.slice(eq + 1);
      else if (!flag) {
        if (i + 1 >= argv.length) throw new UsageError(`option --${key} needs a value`);
        val = argv[++i];
      }
      (opts[key] ??= []).push(val);
    } else pos.push(a);
  }
  let cmd = dflt;
  if (pos.length && commands.includes(pos[0])) cmd = pos.shift() as string;
  return { cmd, pos, opts };
}

/** All leaves of an object as path → value. */
export function flatten(o: unknown, prefix = '', out: [string, unknown][] = []): [string, unknown][] {
  if (o !== null && typeof o === 'object') {
    for (const [k, v] of Object.entries(o)) flatten(v, prefix ? `${prefix}.${k}` : k, out);
  } else out.push([prefix, o]);
  return out;
}

/** Similar paths: same last segment or substring. */
export function nearPaths(paths: string[], path: string, max = 5): string[] {
  const last = path.split('.').pop()?.toLowerCase() ?? '';
  const all = path.toLowerCase();
  const score = (p: string) => {
    const pl = p.toLowerCase();
    if (pl.endsWith('.' + last)) return 0;
    if (pl.includes(all)) return 1;
    if (last && pl.includes(last)) return 2;
    return 9;
  };
  return paths
    .map((p) => [p, score(p)] as const)
    .filter(([, s]) => s < 9)
    .sort((a, b) => a[1] - b[1])
    .slice(0, max)
    .map(([p]) => p);
}

/** Sets a dot path; the type follows the existing value. Throws UsageError on errors. */
export function setPath(obj: Record<string, unknown>, path: string, raw: string): void {
  const keys = path.split('.');
  let cur: Record<string, unknown> = obj;
  for (let i = 0; i < keys.length - 1; i++) {
    const nxt = cur[keys[i]];
    if (nxt === null || typeof nxt !== 'object') throw unknownPath(obj, path);
    cur = nxt as Record<string, unknown>;
  }
  const k = keys[keys.length - 1];
  if (!(k in cur) || (cur[k] !== null && typeof cur[k] === 'object')) throw unknownPath(obj, path);
  const old = cur[k];
  if (typeof old === 'number') {
    const n = Number(raw);
    if (raw.trim() === '' || !Number.isFinite(n)) throw new UsageError(`${path}: not a number: ${raw}`);
    cur[k] = n;
  } else if (typeof old === 'boolean') {
    if (!/^(true|false|1|0|on|off)$/i.test(raw)) throw new UsageError(`${path}: not a boolean: ${raw}`);
    cur[k] = /^(true|1|on)$/i.test(raw);
  } else {
    const en = ENUMS[path];
    if (en && !en.includes(raw)) throw new UsageError(`${path}: use ${en.join('|')}`);
    cur[k] = raw;
  }
}

/** Error text with suggestions: similar paths, else the siblings, else the groups. */
function unknownPath(obj: Record<string, unknown>, path: string): UsageError {
  const all = flatten(obj).map(([p]) => p);
  let near = nearPaths(all, path);
  for (const keys = path.split('.'); !near.length && keys.length > 1; ) {
    keys.pop();
    near = all.filter((p) => p.startsWith(keys.join('.') + '.')).slice(0, 12);
  }
  return new UsageError(`unknown path ${path}; ` + (near.length ? `near: ${near.join(' ')}` : `groups: ${Object.keys(obj).join(' ')}; find paths with: params --filter TEXT`));
}

/** "a=1,b=2" → [[a,1],[b,2]] (a comma separates only when a path with = follows). */
export function splitSets(s: string): [string, string][] {
  return s
    .split(/,(?=[^,=]+=)/)
    .filter((x) => x.length)
    .map((kv) => {
      const i = kv.indexOf('=');
      if (i <= 0) throw new UsageError(`bad --set item: ${kv}`);
      return [kv.slice(0, i), kv.slice(i + 1)] as [string, string];
    });
}

/** "path=from:to:step" → path and value list (including the end value, robust against rounding). */
export function parseScan(spec: string): { path: string; values: number[] } {
  const m = /^([^=]+)=([^:]+):([^:]+):([^:]+)$/.exec(spec);
  if (!m) throw new UsageError(`bad scan spec (path=from:to:step): ${spec}`);
  const [from, to, step] = [Number(m[2]), Number(m[3]), Number(m[4])];
  if (![from, to, step].every(Number.isFinite) || step === 0 || (to - from) / step < 0)
    throw new UsageError(`bad scan range: ${spec}`);
  const n = Math.floor((to - from) / step + 1e-9);
  if (n > 200) throw new UsageError('scan too long (max 200 values)');
  const values: number[] = [];
  for (let i = 0; i <= n; i++) values.push(Math.round((from + i * step) * 1e9) / 1e9);
  return { path: m[1], values };
}

/** Number with d decimals, avoiding "-0.0". */
export function f(x: number, d = 1): string {
  const s = x.toFixed(d);
  return /^-0\.?0*$/.test(s) ? s.slice(1) : s;
}

/** Columns aligned; the first row is the header. Number columns right, the first column and text columns left. */
export function table(rows: string[][]): string {
  const w: number[] = [];
  for (const r of rows) r.forEach((c, i) => (w[i] = Math.max(w[i] ?? 0, c.length)));
  const left = w.map((_, i) => i === 0 || rows.slice(1).some((r) => r[i] !== undefined && !/^([<>]?-?[\d.]+|NaN|-|)$/.test(r[i])));
  return rows.map((r) => r.map((c, i) => (left[i] ? c.padEnd(w[i]) : c.padStart(w[i]))).join(' ').trimEnd()).join('\n');
}
