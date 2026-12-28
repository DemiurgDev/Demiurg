// calibrate: the Earth calibration as a tool (M23). Measures model parameters against
// config/calibration-targets.json and searches for a better set offline, so that nobody iterates model runs by
// hand. Changes no source file: a search writes its result to a file under .cache/fit/, and a human (or agent)
// copies the chosen numbers into MODEL_DEFAULTS (src/model/params.ts) after the owner has agreed.
// Contract: deterministic for a given seed. One evaluation is one Earth run (about 0.2 s).
// Search: Nelder-Mead in the unit cube of the given bounds (reflected points are clamped to the bounds),
// restarted from seeded random points around the best set when the simplex has collapsed, until the budget
// of evaluations is used. A frozen Earth costs 1000 extra. The file keeps the best few sets that differ from
// each other (CALIBRATION.md, "Grenzen": several nearly equal fits exist), each with its target table.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { MODEL_DEFAULTS, type ModelParams } from '../src/model/params';
import { evaluate, evaluationText, loadTargets, type Evaluation, type Target } from './lib/calibration';

const HELP = `usage: npm run -s calibrate -- <--report | --search> [options]
  --report                 target table of one parameter set (default: MODEL_DEFAULTS)
      --set a=1,b=2        model parameters to override (names of ModelParams, e.g. nu=7.2)
      --from FILE [--rank K]   the K-th best set of a search file (default 1)
      --margin             also compute Earth's snowball margin (about 3 s)
  --search --params nu=3:12,nuInland=0.5:5   parameters to vary with their bounds
      --evals N (400)  --seed S (1)  --keep K (5)  --out FILE (.cache/fit/last.json)
      --hard brief,m23     sources whose targets must hold: inside 90 % of the tolerance, so that the
                           result does not sit on a limit; beyond that 10 + 100 * (miss/tol - 0.9)^2 extra
      --set a=1,...        start values and fixed overrides`;

type Overrides = Record<string, number>;
interface Kept { overrides: Overrides; cost: number; missed: number; globalMeanC: number; rows: Record<string, number> }
interface FitFile { params: Record<string, [number, number]>; fixed: Overrides; seed: number; evals: number; startCost: number; best: Kept[] }

function fail(msg: string): never {
  process.stderr.write(`${msg}\n${HELP}\n`);
  process.exit(2);
}

function parse(argv: string[]): Record<string, string> {
  const o: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) fail(`unexpected argument ${a}`);
    const eq = a.indexOf('=');
    const key = eq > 0 ? a.slice(2, eq) : a.slice(2);
    const flag = ['report', 'search', 'margin', 'help'].includes(key);
    if (!flag && !['set', 'from', 'rank', 'params', 'evals', 'seed', 'keep', 'out', 'hard'].includes(key)) fail(`unknown option --${key}`);
    o[key] = flag ? 'true' : eq > 0 ? a.slice(eq + 1) : (argv[++i] ?? fail(`--${key} needs a value`));
  }
  return o;
}

function isModelKey(k: string): k is keyof ModelParams {
  return k in MODEL_DEFAULTS && typeof (MODEL_DEFAULTS as unknown as Record<string, unknown>)[k] === 'number';
}

function overridesOf(spec: string | undefined): Overrides {
  const o: Overrides = {};
  for (const part of (spec ?? '').split(',').filter(Boolean)) {
    const [k, v] = part.split('=');
    if (!isModelKey(k) || !Number.isFinite(Number(v))) fail(`--set ${part}: not a numeric model parameter`);
    o[k] = Number(v);
  }
  return o;
}

const withOverrides = (base: ModelParams, o: Overrides): ModelParams => ({ ...base, ...o }) as ModelParams;

function readFit(file: string | undefined): FitFile {
  if (!file) fail('--from FILE is needed');
  return JSON.parse(readFileSync(file, 'utf8')) as FitFile;
}

/** mulberry32: a small seeded generator, so that a search can be repeated. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function search(o: Record<string, string>, targets: Target[]): string {
  const fixed = overridesOf(o.set);
  const names: string[] = [];
  const bounds: [number, number][] = [];
  for (const part of (o.params ?? fail('--search needs --params')).split(',')) {
    const m = /^(\w+)=(-?[\d.]+):(-?[\d.]+)$/.exec(part);
    if (!m || !isModelKey(m[1]) || !(Number(m[3]) > Number(m[2]))) fail(`--params ${part}: expected name=lo:hi of a numeric model parameter`);
    names.push(m[1]);
    bounds.push([Number(m[2]), Number(m[3])]);
  }
  const n = names.length;
  const budget = Number(o.evals ?? 400);
  const seed = Number(o.seed ?? 1);
  const keep = Number(o.keep ?? 5);
  const rand = rng(seed);
  const hard = (o.hard ?? '').split(',').filter(Boolean);
  const base = withOverrides(MODEL_DEFAULTS, fixed);
  const toOverrides = (x: number[]): Overrides => Object.fromEntries(x.map((u, i) => [names[i], +(bounds[i][0] + u * (bounds[i][1] - bounds[i][0])).toPrecision(5)]));
  const clamp = (x: number[]): number[] => x.map((u) => Math.min(1, Math.max(0, u)));
  const archive: { x: number[]; e: Evaluation }[] = [];
  const f = (x: number[]): number => {
    const e = evaluate(withOverrides(base, { ...fixed, ...toOverrides(x) }), targets);
    if (e.frozen) e.cost += 1000;
    for (const r of e.rows) if (hard.includes(r.target.source) && r.target.weight > 0 && Math.abs(r.miss) > 0.9) e.cost += 10 + 100 * (Math.abs(r.miss) - 0.9) ** 2;
    archive.push({ x, e });
    return e.cost;
  };
  const start = clamp(names.map((k, i) => ((base as unknown as Overrides)[k] - bounds[i][0]) / (bounds[i][1] - bounds[i][0])));
  const startCost = f(start);
  let centre = start;
  let size = 0.15;
  while (archive.length < budget) {
    // simplex around the best point so far; after the first round the offsets are random in sign and size
    let s = [centre, ...names.map((_, i) => clamp(centre.map((u, j) => (j === i ? u + (archive.length < 2 || rand() < 0.5 ? size : -size) * (0.5 + rand()) : u))))].map((x) => ({ x, c: 0 }));
    for (const v of s) v.c = v.x === centre && archive.length > 1 ? Math.min(...archive.map((a) => a.e.cost)) : f(v.x);
    for (let it = 0; it < 60 * n && archive.length < budget; it++) {
      s.sort((a, b) => a.c - b.c);
      if (s[n].c - s[0].c < 1e-3) break;
      const cen = names.map((_, j) => s.slice(0, n).reduce((a, v) => a + v.x[j], 0) / n);
      const at = (t: number): number[] => clamp(cen.map((c, j) => c + t * (s[n].x[j] - c)));
      const xr = at(-1);
      const cr = f(xr);
      if (cr < s[0].c) {
        const xe = at(-2);
        const ce = f(xe);
        s[n] = ce < cr ? { x: xe, c: ce } : { x: xr, c: cr };
      } else if (cr < s[n - 1].c) s[n] = { x: xr, c: cr };
      else {
        const xc = at(cr < s[n].c ? -0.5 : 0.5);
        const cc = f(xc);
        if (cc < Math.min(cr, s[n].c)) s[n] = { x: xc, c: cc };
        else s = s.map((v, i) => (i === 0 ? v : { x: v.x.map((u, j) => (u + s[0].x[j]) / 2), c: NaN })).map((v) => (Number.isNaN(v.c) ? { x: v.x, c: f(v.x) } : v));
      }
    }
    centre = archive.reduce((a, b) => (b.e.cost < a.e.cost ? b : a)).x;
    size = 0.05 + 0.2 * rand();
  }
  archive.sort((a, b) => a.e.cost - b.e.cost);
  const kept: typeof archive = [];
  for (const a of archive) {
    if (kept.length >= keep) break;
    if (kept.every((k) => Math.max(...k.x.map((u, j) => Math.abs(u - a.x[j]))) > 0.08)) kept.push(a);
  }
  const file: FitFile = {
    params: Object.fromEntries(names.map((k, i) => [k, bounds[i]])), fixed, seed, evals: archive.length, startCost,
    best: kept.map((a) => ({
      overrides: toOverrides(a.x), cost: +a.e.cost.toFixed(3), missed: a.e.missed, globalMeanC: +a.e.globalMeanC.toFixed(2),
      rows: Object.fromEntries(a.e.rows.filter((r) => !Number.isNaN(r.model)).map((r) => [r.target.id, +r.model.toFixed(2)])),
    })),
  };
  const out = o.out ?? '.cache/fit/last.json';
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(file, null, 1) + '\n');
  const lines = [`evals ${archive.length}  seed ${seed}  start cost ${startCost.toFixed(2)}  best cost ${file.best[0].cost}  -> ${out}`];
  lines.push(`rank  cost  missed  global  ${names.join('  ')}`);
  file.best.forEach((b, i) => lines.push(`${String(i + 1).padStart(4)} ${b.cost.toFixed(2).padStart(6)} ${String(b.missed).padStart(5)} ${b.globalMeanC.toFixed(2).padStart(7)}  ${names.map((k) => String(b.overrides[k])).join('  ')}`));
  lines.push(`start ${names.map((k) => `${k}=${(base as unknown as Overrides)[k]}`).join(' ')}`);
  return lines.join('\n');
}

function main(): void {
  const o = parse(process.argv.slice(2));
  if (o.help) {
    process.stdout.write(HELP + '\n');
    return;
  }
  const targets = loadTargets().targets;
  if (o.search) {
    process.stdout.write(search(o, targets) + '\n');
  } else if (o.report) {
    let over = overridesOf(o.set);
    if (o.from) {
      const fit = readFit(o.from);
      const b = fit.best[Number(o.rank ?? 1) - 1] ?? fail(`--rank ${o.rank}: the file keeps ${fit.best.length} sets`);
      over = { ...fit.fixed, ...b.overrides, ...over };
    }
    const names = Object.keys(over);
    const e = evaluate(withOverrides(MODEL_DEFAULTS, over), targets, { margin: !!o.margin });
    process.stdout.write((names.length ? `set ${names.map((k) => `${k}=${over[k]}`).join(' ')}\n` : '') + evaluationText(e) + '\n');
  } else fail('one of --report, --search is needed');
}

main();
