// Command line for the climate model: npm run -s sim -- <command> [options]
import { readFileSync } from 'node:fs';
import { deriveSurface } from '../src/climate2d';
import type { ClimateResult } from '../src/model/analysis';
import { deriveConstellation } from '../src/model/constellation';
import { constellationFlags } from '../src/model/validity';
import { setLang } from '../src/i18n/t';
import { flagText, setStarMass } from '../src/ui/constellation';
import { warningText } from '../src/ui/model-text';
import { SNOWBALL_C, globalWarmStart as warmStart } from '../src/model/margin';
import { cloneParams, type Params } from '../src/model/params';
import { RECOMMENDED_BUFFER, X_AXES, stabilityMap, xUnavailable, type StabilityX } from '../src/model/stability';
import { surfaceLandShare, type SurfaceInput } from '../src/model/surface';
import { WorldError, decodeWorld, worldInputHash, type WorldDoc } from '../src/world';
import { UsageError, f, flatten, parseArgs, parseScan, setPath, splitSets, table } from './lib/cli';
import { PRESETS, lines, runFull } from './lib/run';
import { reportText, resultJson, stationReport, writeReport } from './lib/stations';
import { moistureReport, reportText as moistureText, resultJson as moistureJson, writeReport as writeMoisture, writeShots } from './lib/moisture';
import { FETCH_DEFAULTS, MOISTURE_DEFAULTS, type FetchOptions, type MoistureOptions } from '../src/climate2d';

const COMMANDS = ['summary', 'profile', 'checkpoints', 'margin', 'scan', 'params', 'stability', 'stations', 'moisture'];
/** Options that belong to certain commands only. */
const OPT_CMD: Record<string, string[]> = { every: ['profile'], iter: ['margin', 'scan'], margin: ['scan'], filter: ['params'], x: ['stability'], values: ['stability'], write: ['stations', 'moisture'], fetch: ['stations'], opt: ['moisture'], shot: ['moisture'] };
const HELP = `usage: npm run -s sim -- [command] [options]
commands (default summary):
  summary                 constellation (year, flux), global mean, snowball, ice/snow lines, spin-up,
                          checkpoints, model warnings, validity flags of the constellation
  profile [--every N]     by latitude (band centres nearest to N-degree steps, default 10):
                          zonal annual mean, land/sea coldest+warmest month, max sea ice,
                          zone and humidity class of the zonal column
  checkpoints             one line per checkpoint in config/pruefpunkte.json (with --world: the set the file
                          carries, when it has one)
  margin [--iter N]       warm-start mean, snowball margin %, tipping luminosity
  scan p=from:to:step [q=from:to:step] [--margin] [--iter N]
                          one row per value: mean, frozen (--margin adds margin and tip_L);
                          with 2 specs a grid of global means
  params [--filter TEXT]  "path = value" lines after overrides (to discover paths)
  stability [--x tilt|transmission|ocean|radius] [--values a,b,...]
                          tipping-threshold table of the Stabilitaet tab (guest stars always off):
                          one row per x value: tip_L and tip_L with ${RECOMMENDED_BUFFER * 100} % buffer;
                          then the current setting; progress on stderr
  stations [--write] [--fetch land=KM,sea=KM,blend=DEG,mix=DEG]
                          2D temperature fields (src/climate2d) of the --world map against the weather
                          stations of config/stations.json: January and July per station, RMSE, mean error,
                          London minus Irkutsk, timings. Needs --world. --write puts the table into CALIBRATION.md
                          and config/stations-result.json (default lengths only); --fetch tries other
                          continentality lengths
  moisture [--write] [--shot] [--opt landKm=N,seaKm=N,vapourScaleM=N,upliftKm=N,dryFloor=X,convergentShare=X,...]
                          moisture index and climate zones (src/climate2d/moisture.ts, experimental) of the
                          --world map over the Earth regions of config/moisture-regions.json: mean index and
                          march, share of desert and steppe, whether the region is dry or wet as on Earth.
                          Needs --world. --write puts the table into CALIBRATION.md and config/moisture-result.json
                          (defaults only); --opt tries other values of MOISTURE_DEFAULTS; --shot writes both
                          layers as pictures to .shots/moisture-index.png and .shots/moisture-zones.png
options:
  --preset earth|ring|guest|sky    default earth
  --world FILE                     parameters and map of a .world file instead of a preset; the map is read
                                   when planet.landMode is map (else: --set planet.landMode=map). summary
                                   then starts with a line: land source, land share, input hash
  --set path=value[,path=value]    override parameters (repeatable)
  --star M                         main star of M solar masses on the main sequence: sun.massMsun=M and
                                   sun.luminosity=M^4 (applied before --set, which can override either)
  --au A                           orbit distance in AU (planet.semiMajorAU=A)
  --no-guest                       guest stars off (guest.enabled=false)
  --json                           machine-readable output
definitions:
  year             the planet's own year, from Kepler: sqrt(a^3 / M) Earth years; every "y" below counts these
  flux             S0 * L / a^2 at the distance of the semi-major axis, W/m2 and % of Earth's
  flag             the constellation leaves the range the model is meant for (src/model/validity.ts)
  snowball/frozen  global mean < ${SNOWBALL_C} C
  tip_L            luminosity of the main sun (L_sun) below which the warm start freezes
  margin %         (1 - tip_L / L) * 100; negative = frozen now, the sun must get brighter;
                   error +-10/2^iter (iter default 7: 0.08)
  ice_line         equatorward edge (|lat|) of sea ice > 0.05 m at its annual maximum
  snow_line        same for land with coldest month < snowTempC; 0 = down to the equator
  checkpoints      pass = met in at least one band; N, S = |lat| ranges where met
exit: 0 ok, 1 model error, 2 usage error`;

/** The world given with --world: the model reads `surface` when planet.landMode is 'map'. */
interface WorldInput { file: string; surface: SurfaceInput; landShare: number; inputHash: string; doc: WorldDoc }
let world: WorldInput | null = null;

/** What a full run takes from --world: its map and, when the file has one, its checkpoint set. */
const worldRun = () => ({ surface: world?.surface, checkpoints: world?.doc.checkpoints?.config });

/** Global mean from a warm start, with the land of --world when the land mode reads the map. */
const globalWarmStart = (p: Params): number => warmStart(p, world?.surface);

function buildParams(opts: Record<string, string[]>): Params {
  let p: Params;
  const file = opts.world?.[0];
  if (file !== undefined) {
    if (opts.preset) throw new UsageError('use --preset or --world, not both (a world file brings its own parameters)');
    let bytes: Uint8Array;
    try {
      bytes = new Uint8Array(readFileSync(file));
    } catch (e) {
      throw new UsageError(`cannot read ${file}: ${e instanceof Error ? e.message : String(e)}`);
    }
    let decoded: ReturnType<typeof decodeWorld>;
    try {
      decoded = decodeWorld(bytes);
    } catch (e) {
      if (e instanceof WorldError) throw new UsageError(`${file} is not a readable world file: ${e.message}`);
      throw e;
    }
    const { doc, warnings } = decoded;
    for (const w of warnings) process.stderr.write(`world: ${w}\n`);
    p = cloneParams(doc.params);
    const surface = deriveSurface(doc);
    world = { file, surface, landShare: surfaceLandShare(surface), inputHash: '', doc };
    applySets(p, opts);
    doc.params = p;
    world.inputHash = worldInputHash(doc);
    return p;
  }
  const name = opts.preset?.[0] ?? 'earth';
  const mk = PRESETS[name];
  if (!mk) throw new UsageError(`unknown preset ${name}; use ${Object.keys(PRESETS).join('|')}`);
  p = cloneParams(mk());
  applySets(p, opts);
  if (p.planet.landMode === 'map') throw new UsageError('planet.landMode=map needs a map: --world FILE');
  return p;
}

/** A value of --star or --au: a number > 0. */
function positive(opts: Record<string, string[]>, key: string): number | null {
  const v = opts[key]?.[0];
  if (v === undefined) return null;
  const n = Number(v);
  if (v.trim() === '' || !Number.isFinite(n) || n <= 0) throw new UsageError(`--${key} needs a number > 0`);
  return n;
}

function applySets(p: Params, opts: Record<string, string[]>): void {
  if (opts['no-guest']) p.guest.enabled = false;
  const star = positive(opts, 'star');
  if (star !== null) setStarMass(p, star);
  const au = positive(opts, 'au');
  if (au !== null) p.planet.semiMajorAU = au;
  for (const s of opts.set ?? []) for (const [k, v] of splitSets(s)) setPath(p as unknown as Record<string, unknown>, k, v);
}

/** What the run reads from --world: `{ source: 'map', ... }`, or the land mode that ignores the map. */
function landInfo(p: Params): { source: string; landPct: number | null; file: string; inputHash: string } | null {
  if (!world) return null;
  const map = p.planet.landMode === 'map';
  return { source: p.planet.landMode, landPct: map ? +(100 * world.landShare).toFixed(2) : null, file: world.file, inputHash: world.inputHash };
}

function withSet(p: Params, path: string, v: number): Params {
  const q = cloneParams(p);
  setPath(q as unknown as Record<string, unknown>, path, String(v));
  return q;
}

const cpPass = (c: ClimateResult['checkpoints'][number]) => c.hit.some((h) => h === 1);
const rng = (rs: [number, number][]) => (rs.length ? rs.map(([a, b]) => `${Math.round(a)}-${Math.round(b)}`).join('+') : '-');

const edge = (v: number | null) => (v === null ? 'none' : String(v));

function summary(p: Params, json: boolean): string {
  const { r, ms } = runFull(p, worldRun());
  const L = lines(r, p);
  const land = landInfo(p);
  const warn = [...new Set(r.warnings.map(warningText))];
  const pass = r.checkpoints.filter(cpPass).length;
  const frozen = r.globalMeanT < SNOWBALL_C;
  const c = deriveConstellation(p.sun, p.planet);
  const flags = constellationFlags(p);
  const o = {
    name: r.name,
    constellation: { massMsun: c.massMsun, luminosity: c.luminosity, semiMajorAU: c.semiMajorAU, yearDays: +c.yearDays.toFixed(3), yearEarthYears: +c.yearYears.toFixed(5), fluxWm2: +c.S0.toFixed(2) },
    flags: flags.map((x) => ({ code: x.code, level: x.level === 'rot' ? 'red' : 'yellow', values: x.values })),
    globalMeanC: +r.globalMeanT.toFixed(2), snowball: frozen,
    iceLine: { n: L.ice.n, s: L.ice.s }, snowLine: { n: L.snow.n, s: L.snow.s },
    spinupYears: r.spinup.years, converged: r.spinup.converged, warnings: warn,
    checkpoints: { pass, total: r.checkpoints.length }, ms: Math.round(ms),
    ...(land ? { land } : {}),
  };
  if (json) return JSON.stringify(o);
  // text: without the two warnings that snowball/converged already state; long warnings shortened
  const shown = [...new Set(r.warnings.filter((w) => w.code !== 'snowball' && w.code !== 'noConverge').map(warningText))].map((w) => (w.length > 100 ? w.slice(0, 97) + '...' : w));
  const out = [
    ...(land ? [land.landPct === null ? `land ${land.source} (map of ${land.file} not read)  input ${land.inputHash}` : `land map ${f(land.landPct, 2)} % (${land.file})  input ${land.inputHash}`] : []),
    `name ${r.name}`,
    `year ${f(c.yearDays, 2)} d (${f(c.yearYears, 3)} Earth y)  flux ${f(c.S0, 0)} W/m2 (${f(c.fluxRel * 100, 1)} %)  star ${c.massMsun} Msun ${+c.luminosity.toFixed(4)} Lsun  a ${c.semiMajorAU} AU`,
    `global ${f(r.globalMeanT)} C  snowball ${frozen ? 'yes' : 'no'}`,
    `ice_line N ${edge(L.ice.n)} S ${edge(L.ice.s)}`,
    `snow_line N ${edge(L.snow.n)} S ${edge(L.snow.s)}`,
    `spinup ${r.spinup.years} y  converged ${r.spinup.converged ? 'yes' : 'no'}`,
    `checkpoints ${pass}/${r.checkpoints.length} pass`,
    ...shown.slice(0, 8).map((w) => `warn ${w}`),
    ...(shown.length > 8 ? [`warn ... ${shown.length - 8} more`] : []),
    ...flags.map((x) => `flag ${x.level === 'rot' ? 'red' : 'yellow'} ${x.code}: ${flagText(x)}`),
    `ms ${Math.round(ms)}`,
  ];
  return out.join('\n');
}

function profile(p: Params, every: number, json: boolean): string {
  const { r } = runFull(p, { surface: world?.surface });
  const iceMax = lines(r, p).iceMax;
  const head = ['lat', 'zonal', 'land_min', 'land_max', 'sea_min', 'sea_max', 'ice_max_m', 'zone', 'humid'];
  const { zonal, land, meer } = r.stats;
  const rows: string[][] = [];
  const n = Math.floor(90 / every + 1e-9);
  let last = -1;
  for (let k = n; k >= -n; k--) {
    // nearest band; on a tie the one closer to the equator, so that north and south show the same |latitudes|
    let i = 0;
    for (let j = 1; j < r.nb; j++) {
      const d = Math.abs(r.lat[j] - k * every) - Math.abs(r.lat[i] - k * every);
      if (d < -1e-9 || (d < 1e-9 && Math.abs(r.lat[j]) <= Math.abs(r.lat[i]))) i = j;
    }
    if (i === last) continue;
    last = i;
    const t = [zonal.annual[i], land.coldest[i], land.warmest[i], meer.coldest[i], meer.warmest[i]].map((x) => f(x));
    rows.push([String(r.lat[i]), ...t, f(iceMax[i], 2), r.zones.zonal[i], r.humidity.zonal[i]]);
  }
  if (json) return JSON.stringify(rows.map((row) => Object.fromEntries(head.map((h, j) => [h, j < 7 ? Number(row[j]) : row[j]]))));
  return table([head, ...rows]);
}

/** Special checkpoints: name and factor of the maximum, short name of the analysis note. */
const CP_VAL: Record<string, [string, number]> = { polarnacht: ['max_days', 1], ringwinter: ['max_loss_pct', 100], gaststernWinter: ['max_alt_deg', 1] };
const CP_NOTE: Record<string, string> = { ringwinter: 'ring_off', gaststernWinter: 'guest_off' };

function checkpoints(p: Params, json: boolean): string {
  const { r, cfg } = runFull(p, worldRun());
  const items = r.checkpoints.map((c, k) => {
    const sp = cfg.pruefpunkte[k].spezial ?? '';
    let value: { what: string; max: number; lat: number } | null = null;
    if (c.value && !c.note) {
      let at = 0;
      for (let i = 1; i < c.value.length; i++) if (c.value[i] > c.value[at]) at = i;
      const [what, scale] = CP_VAL[sp] ?? ['max', 1];
      value = { what, max: Math.round(c.value[at] * scale), lat: r.lat[at] };
    }
    return { id: c.id, pass: cpPass(c), rangesN: c.rangesN, rangesS: c.rangesS, value, note: c.note ? (CP_NOTE[sp] ?? c.note) : null };
  });
  if (json) return JSON.stringify(items);
  const val = (x: (typeof items)[number]) => x.note ?? (x.value ? `${x.value.what} ${x.value.max} @${x.value.lat}` : '');
  return table([['id', 'ok', 'N', 'S', 'value'], ...items.map((x) => [x.id, x.pass ? 'pass' : 'fail', rng(x.rangesN), rng(x.rangesS), val(x)])]);
}

interface Tip { warm: number; frozen: boolean; tipL: number | null; pct: number | null; bound: string }

/**
 * Tipping luminosity by bisection over a factor on the main sun, for warm starts the same
 * calculation as snowballMargin (bracket 0.8–1). Iced-over starts search upwards: 1–1.2, else 1.2–1.4.
 */
function tipping(p: Params, iter: number, warm = globalWarmStart(p)): Tip {
  if (!Number.isFinite(warm)) throw new Error('model returned NaN; check the parameters');
  const L0 = p.sun.luminosity;
  const frozenAt = (fac: number) => {
    const q = cloneParams(p);
    q.sun.luminosity = L0 * fac;
    return globalWarmStart(q) < SNOWBALL_C;
  };
  const frozen = warm < SNOWBALL_C;
  let lo = frozen ? 1 : 0.8; // iced over
  let hi = frozen ? 1.2 : 1; // warm
  if (!frozen && !frozenAt(lo)) return { warm, frozen, tipL: null, pct: null, bound: `<${f(lo * L0, 4)}` };
  if (frozen && frozenAt(hi)) {
    lo = 1.2;
    hi = 1.4;
    if (frozenAt(hi)) return { warm, frozen, tipL: null, pct: null, bound: `>${f(hi * L0, 4)}` };
  }
  for (let k = 0; k < iter; k++) {
    const mid = (lo + hi) / 2;
    if (frozenAt(mid)) lo = mid;
    else hi = mid;
  }
  const fac = (lo + hi) / 2;
  return { warm, frozen, tipL: fac * L0, pct: (1 - fac) * 100, bound: '' };
}

/** Text for margin and tipping luminosity; without a hit in the bracket only the bound. */
function tipText(t: Tip): string[] {
  if (t.tipL === null || t.pct === null) return [t.frozen ? '<-40' : '>20', t.bound];
  return [f(t.pct), f(t.tipL, 4)];
}

function marginCmd(p: Params, iter: number, json: boolean): string {
  const t = tipping(p, iter);
  const [pct, L] = tipText(t);
  const err = 10 / 2 ** iter;
  if (json)
    return JSON.stringify({
      warmC: +t.warm.toFixed(2), frozen: t.frozen, marginPct: t.pct === null ? null : +t.pct.toFixed(3),
      tipLuminosity: t.tipL === null ? null : +t.tipL.toFixed(5), errPct: +err.toFixed(3), bound: t.bound || null,
    });
  return [`warm_start ${f(t.warm)} C  frozen ${t.frozen ? 'yes' : 'no'}`, `margin ${pct} %${t.bound ? '' : ` +-${f(err, 2)}`}`, `tip_L ${L}`].join('\n');
}

function scanCmd(p: Params, specs: string[], withMargin: boolean, iter: number, json: boolean): string {
  if (specs.length < 1 || specs.length > 2) throw new UsageError('scan needs 1 or 2 specs path=from:to:step');
  if (withMargin && specs.length > 1) throw new UsageError('--margin works with 1 scan dimension only');
  const sc = specs.map(parseScan);
  const leaves = new Map(flatten(p));
  for (const s of sc) {
    for (const v of s.values) withSet(p, s.path, v); // check the path and all values before the first run
    if (typeof leaves.get(s.path) === 'string') throw new UsageError(`scan needs a numeric or boolean path: ${s.path}`);
  }
  const total = sc.reduce((n, s) => n * s.values.length, 1);
  const t0 = Date.now();
  let lastNote = t0;
  let done = 0;
  const tick = () => {
    done++;
    if (Date.now() - lastNote > 5000) {
      lastNote = Date.now();
      process.stderr.write(`scan ${done}/${total} ${Math.round((Date.now() - t0) / 1000)}s\n`);
    }
  };
  const num = (g: number) => (Number.isFinite(g) ? +g.toFixed(2) : null);
  if (sc.length === 1) {
    const [a] = sc;
    const rows: string[][] = [[a.path, 'global_C', 'frozen', ...(withMargin ? ['margin_%', 'tip_L'] : [])]];
    const js: unknown[] = [];
    for (const v of a.values) {
      const q = withSet(p, a.path, v);
      const g = globalWarmStart(q);
      const ok = Number.isFinite(g);
      const row = [String(v), f(g), ok ? (g < SNOWBALL_C ? 'yes' : 'no') : '?'];
      const o: Record<string, unknown> = { value: v, globalC: num(g), frozen: ok ? g < SNOWBALL_C : null };
      if (withMargin) {
        const t = ok ? tipping(q, iter, g) : null;
        row.push(...(t ? tipText(t) : ['-', '-']));
        o.marginPct = t && t.pct !== null ? +t.pct.toFixed(3) : null;
        o.tipLuminosity = t && t.tipL !== null ? +t.tipL.toFixed(5) : null;
        if (t?.bound) o.bound = t.bound;
      }
      rows.push(row);
      js.push(o);
      tick();
    }
    return json ? JSON.stringify(js) : table(rows);
  }
  const [a, b] = sc;
  const rows: string[][] = [[`${a.path}\\${b.path}`, ...b.values.map(String)]];
  const grid: number[][] = [];
  for (const va of a.values) {
    const line: number[] = [];
    for (const vb of b.values) {
      line.push(globalWarmStart(withSet(withSet(p, a.path, va), b.path, vb)));
      tick();
    }
    grid.push(line);
    rows.push([String(va), ...line.map((g) => f(g))]);
  }
  return json ? JSON.stringify({ rows: { path: a.path, values: a.values }, cols: { path: b.path, values: b.values }, globalC: grid.map((l) => l.map(num)) }) : table(rows);
}

function stabilityCmd(p: Params, xArg: string | undefined, values: string | undefined, json: boolean): string {
  const x = (xArg ?? 'tilt') as StabilityX;
  if (!Object.hasOwn(X_AXES, x)) throw new UsageError(`--x must be one of ${Object.keys(X_AXES).join('|')}`);
  const why = xUnavailable(p, x);
  if (why) throw new UsageError(`--x ${x} does nothing for this world (${why})`);
  let xValues: number[] | undefined;
  if (values !== undefined) {
    const parts = values.split(',').map((v) => v.trim());
    if (parts.some((v) => v === '' || !Number.isFinite(Number(v)))) throw new UsageError('--values needs numbers separated by commas');
    xValues = parts.map(Number);
    const ax = X_AXES[x];
    const bad = xValues.find((v) => v < ax.min || v > ax.max);
    if (bad !== undefined) throw new UsageError(`--values: ${ax.path} must lie in ${ax.min}..${ax.max} (got ${bad})`);
  }
  let last = Date.now();
  const m = stabilityMap(p, { x, xValues, surface: world?.surface }, (done, total) => {
    if (Date.now() - last > 5000) {
      last = Date.now();
      process.stderr.write(`stability ${done}/${total}\n`);
    }
  });
  const buf = (t: number | null) => (t === null ? null : t / (1 - RECOMMENDED_BUFFER));
  const tipCell = (c: { state: string; tipL: number | null }) => (c.tipL !== null ? f(c.tipL, 4) : c.state === 'warm' ? `<${f(m.lums[0], 4)}` : `>${f(m.lums[m.lums.length - 1], 4)}`);
  const c = m.current;
  if (json)
    return JSON.stringify({
      x: X_AXES[x].path,
      rows: m.columns.map((k) => ({ x: k.x, state: k.state, tipLuminosity: k.tipL === null ? null : +k.tipL.toFixed(5), withBuffer: k.tipL === null ? null : +buf(k.tipL)!.toFixed(5), monotone: k.monotone })),
      current: { x: c.x, luminosity: c.L, globalC: +c.globalC.toFixed(2), frozen: c.frozen, tipLuminosity: c.tipL === null ? null : +c.tipL.toFixed(5), bufferPct: c.bufferPct === null ? null : +c.bufferPct.toFixed(2) },
      runs: m.runs, ms: Math.round(m.ms),
    });
  const rows = [[X_AXES[x].path, 'tip_L', `buffer_${RECOMMENDED_BUFFER * 100}%`, ...(m.columns.some((k) => !k.monotone) ? ['monotone'] : [])]];
  for (const k of m.columns) rows.push([String(k.x), tipCell(k), k.tipL === null ? '-' : f(buf(k.tipL)!, 4), ...(rows[0].length > 3 ? [k.monotone ? 'yes' : 'NO'] : [])]);
  return [
    table(rows),
    `current ${c.x} L ${f(c.L, 4)}  global ${f(c.globalC)} C  frozen ${c.frozen ? 'yes' : 'no'}  tip_L ${c.tipL === null ? tipCell(c) : f(c.tipL, 4)}  buffer ${c.bufferPct === null ? '-' : f(c.bufferPct)} %`,
    `rows L ${f(m.lums[0], 4)}..${f(m.lums[m.lums.length - 1], 4)}  runs ${m.runs}  ms ${Math.round(m.ms)}`,
  ].join('\n');
}

function fetchOptions(spec: string | undefined): FetchOptions {
  const o: FetchOptions = { ...FETCH_DEFAULTS };
  if (spec === undefined) return o;
  const keys: Record<string, keyof FetchOptions> = { land: 'landKm', sea: 'seaKm', blend: 'beltBlendDeg', mix: 'mixDeg' };
  for (const part of spec.split(',')) {
    const [k, v] = part.split('=');
    const n = Number(v);
    if (!keys[k] || v === undefined || v.trim() === '' || !Number.isFinite(n) || n < 0) throw new UsageError(`--fetch needs land=KM,sea=KM,blend=DEG,mix=DEG, got ${part}`);
    o[keys[k]] = n;
  }
  if (!(o.landKm > 0) || !(o.seaKm > 0)) throw new UsageError('--fetch: land and sea must be > 0');
  return o;
}

function stationsCmd(p: Params, fetchSpec: string | undefined, write: boolean, modified: boolean, json: boolean): string {
  if (!world) throw new UsageError('stations needs a map: --world FILE (Earth: tests/fixtures/earth.world)');
  if (write && (fetchSpec !== undefined || modified)) throw new UsageError('--write records the world as it is with the default lengths; do not combine it with --fetch, --set, --star, --au or --no-guest');
  const rep = stationReport(world.doc, p, world.file.replace(/\\/g, '/'), fetchOptions(fetchSpec));
  if (write) writeReport(rep);
  return json ? resultJson(rep).trimEnd() : reportText(rep) + (write ? '\nwrote CALIBRATION.md and config/stations-result.json' : '');
}

function moistureCmd(p: Params, spec: string | undefined, write: boolean, shot: boolean, modified: boolean, json: boolean): string {
  if (!world) throw new UsageError('moisture needs a map: --world FILE (Earth: tests/fixtures/earth.world)');
  if (write && (spec !== undefined || modified)) throw new UsageError('--write records the world as it is with the default values; do not combine it with --opt, --set, --star, --au or --no-guest');
  const o: MoistureOptions = { ...MOISTURE_DEFAULTS };
  for (const part of spec?.split(',') ?? []) {
    const [k, v, more] = part.split('=');
    const n = Number(v);
    if (!(k in o) || more !== undefined || v === undefined || !/^\d+(\.\d+)?(e[+-]?\d+)?$/i.test(v) || !Number.isFinite(n)) throw new UsageError(`--opt needs ${Object.keys(o).join('|')}=NUMBER, got ${part}`);
    o[k as keyof MoistureOptions] = n;
  }
  let rep;
  try {
    rep = moistureReport(world.doc, p, world.file.replace(/\\/g, '/'), o);
  } catch (e) {
    if (e instanceof RangeError) throw new UsageError(e.message);
    throw e;
  }
  if (write) writeMoisture(rep);
  const shots = shot ? `\nwrote ${writeShots(world.doc, p, o).join(' and ')}` : '';
  return json ? moistureJson(rep).trimEnd() : moistureText(rep) + (write ? '\nwrote CALIBRATION.md and config/moisture-result.json' : '') + shots;
}

function paramsCmd(p: Params, filter: string | undefined, json: boolean): string {
  const all = flatten(p).filter(([k]) => !filter || k.toLowerCase().includes(filter.toLowerCase()));
  if (!all.length) throw new UsageError(`no path contains ${filter}`);
  return json ? JSON.stringify(Object.fromEntries(all)) : all.map(([k, v]) => `${k} = ${v}`).join('\n');
}

function main(): void {
  setLang('en'); // the texts of src/ui/constellation.ts and src/ui/model-text.ts
  const a = parseArgs(process.argv.slice(2), COMMANDS);
  if (a.opts.help) return void console.log(HELP);
  for (const [k, v] of Object.entries(a.opts)) {
    if (k !== 'set' && v.length > 1) throw new UsageError(`option --${k} given twice`);
    if (OPT_CMD[k] && !OPT_CMD[k].includes(a.cmd)) throw new UsageError(`option --${k} only works with ${OPT_CMD[k].join('|')}`);
  }
  if (a.cmd !== 'scan' && a.pos.length) throw new UsageError(`unexpected argument ${a.pos[0]}; commands: ${COMMANDS.join('|')}`);
  const p = buildParams(a.opts);
  const json = !!a.opts.json;
  const num = (k: string, d: number, max: number) => {
    const v = a.opts[k]?.[0];
    if (v === undefined) return d;
    const n = Number(v);
    if (v.trim() === '' || !Number.isFinite(n) || n <= 0 || n > max) throw new UsageError(`--${k} needs a number > 0 and <= ${max}`);
    return n;
  };
  const iter = Math.max(1, Math.round(num('iter', 7, 20)));
  let out: string;
  switch (a.cmd) {
    case 'profile': out = profile(p, num('every', 10, 90), json); break;
    case 'checkpoints': out = checkpoints(p, json); break;
    case 'margin': out = marginCmd(p, iter, json); break;
    case 'scan': out = scanCmd(p, a.pos, !!a.opts.margin, iter, json); break;
    case 'params': out = paramsCmd(p, a.opts.filter?.[0], json); break;
    case 'stability': out = stabilityCmd(p, a.opts.x?.[0], a.opts.values?.[0], json); break;
    case 'stations': out = stationsCmd(p, a.opts.fetch?.[0], !!a.opts.write, !!a.opts.set || !!a.opts['no-guest'] || !!a.opts.star || !!a.opts.au, json); break;
    case 'moisture': out = moistureCmd(p, a.opts.opt?.[0], !!a.opts.write, !!a.opts.shot, !!a.opts.set || !!a.opts['no-guest'] || !!a.opts.star || !!a.opts.au, json); break;
    default: out = summary(p, json);
  }
  console.log(out);
}

try {
  main();
} catch (e) {
  // exitCode instead of exit(): this way the error line also gets through a pipe completely
  process.stderr.write(`error: ${e instanceof Error ? e.message : String(e)}\n`);
  process.exitCode = e instanceof UsageError ? 2 : 1;
}
