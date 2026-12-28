// World file tool: npm run -s world -- <command> [options]. The way for agents to look into `.world`
// files without reading their bytes. Exit codes: 0 ok, 1 failed (also: file is not a valid world), 2 usage.
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { composeImage, planetRadiusM } from '../src/map/compose';
import { gridProblem, makeGrid, rowCellAreas } from '../src/map/grid';
import { refineFactor, refineWorld } from '../src/map/resample';
import { earthPreset } from '../src/model/params';
import { hexToRgb, terrainPalette } from '../src/ui/colors';
import {
  SEED_MAX, WorldError, createWorld, decodeWorld, drawSeed, encodeWorld, readZipDirectory, worldInputHash, type WorldDoc,
} from '../src/world';
import { PRESETS } from './lib/run';
import { encodePng } from './lib/png';
import { noiseTerrain, voronoiRegions } from './lib/terrain';

const HELP = `usage: npm run -s world -- <command> [options]
commands:
  inspect <file>                 summary: format, grid, entries, params, land share, regions, cache,
                                 unknown content, input hash, warnings
  validate <file>                "ok" (exit 0) or the typed error (exit 1)
  png <file> [--layer elevation|regions] [--out path]
                                 picture of a layer (elevation: the compositor's terrain
                                 tint and hillshade), default .shots/<name>-<layer>.png
  new <file> [--size H] [--terrain ocean|noise] [--regions N] [--preset earth|ring|guest|sky]
             [--seed N] [--force]
                                 write a new world: H rows (default 180, width 2H), all ocean
                                 (default) or synthetic noise terrain with N Voronoi regions on land; the
                                 seed (noise, regions: default 1, else drawn) is stored in the file
  refine <file> --out <file> [--size H] [--force]
                                 the same world on H rows (default 1440: 2880x1440 cells), H an integer
                                 multiple of its rows; coasts, regions and ids stay, heights are
                                 smoothed (small islands get lower), the climate cache is dropped`;

class UsageError extends Error {}
/** The file cannot be read (missing, a directory, no permission): exit 1 like an invalid world. */
class FileError extends Error {}

const VALUE_OPTS = new Set(['layer', 'out', 'size', 'terrain', 'regions', 'preset', 'seed']);
const FLAGS = new Set(['force', 'help']);

function parse(argv: string[]): { cmd: string; pos: string[]; opts: Map<string, string> } {
  const pos: string[] = [], opts = new Map<string, string>();
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] === '-h' ? '--help' : argv[i];
    if (!a.startsWith('--')) { pos.push(a); continue; }
    const [k, v] = a.slice(2).split(/=(.*)/s, 2);
    if (FLAGS.has(k)) { if (v !== undefined) throw new UsageError(`option --${k} takes no value`); opts.set(k, 'true'); continue; }
    if (!VALUE_OPTS.has(k)) throw new UsageError(`unknown option --${k}`);
    const val = v ?? argv[++i];
    if (val === undefined) throw new UsageError(`option --${k} needs a value`);
    opts.set(k, val);
  }
  return { cmd: pos.shift() ?? '', pos, opts };
}

const kb = (n: number) => (n < 1024 ? `${n} B` : n < 1 << 20 ? `${(n / 1024).toFixed(1)} kB` : `${(n / (1 << 20)).toFixed(2)} MB`);
const pct = (x: number) => `${(100 * x).toFixed(1)} %`;

function load(file: string): { bytes: Uint8Array; doc: WorldDoc; warnings: string[]; filled: string[]; newerVersion?: number } {
  if (!existsSync(file)) throw new FileError(`no such file: ${file}`);
  if (statSync(file).isDirectory()) throw new FileError(`${file} is a directory, not a world file`);
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(readFileSync(file));
  } catch (e) {
    throw new FileError(`cannot read ${file}: ${e instanceof Error ? e.message : String(e)}`);
  }
  return { bytes, ...decodeWorld(bytes) };
}

function landShare(doc: WorldDoc): number {
  const a = rowCellAreas(makeGrid(doc.width, doc.height));
  let land = 0, all = 0;
  for (let j = 0; j < doc.height; j++)
    for (let i = 0; i < doc.width; i++) {
      all += a[j];
      if (doc.elevation[j * doc.width + i] > doc.seaLevelM) land += a[j];
    }
  return land / all;
}

/** Paths in `raw` (an object read from world.json) that `known` does not have. */
function extraPaths(raw: unknown, known: unknown, prefix: string, out: string[]): string[] {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return out;
  for (const k of Object.keys(raw)) {
    const p = prefix ? `${prefix}.${k}` : k;
    const kn = typeof known === 'object' && known !== null ? (known as Record<string, unknown>)[k] : undefined;
    if (kn === undefined || !Object.prototype.hasOwnProperty.call(known, k)) out.push(p);
    else extraPaths((raw as Record<string, unknown>)[k], kn, p, out);
  }
  return out;
}

const LAYER_KEYS = ['id', 'entry', 'kind', 'origin', 'module', 'moduleVersion', 'inputHash', 'seed'];
/** One registry record as read from the file, known keys first. */
function layerLine(r: unknown): string {
  if (typeof r !== 'object' || r === null || Array.isArray(r)) return JSON.stringify(r);
  const o = r as Record<string, unknown>, extra = Object.keys(o).filter((k) => !LAYER_KEYS.includes(k));
  const s = LAYER_KEYS.filter((k) => o[k] !== undefined).map((k) => (k === 'id' ? String(o[k]) : `${k} ${String(o[k])}`)).join('  ');
  return s + (extra.length ? `  unknown keys ${extra.join(', ')}` : '');
}

function inspect(file: string): void {
  const { bytes, doc, warnings, filled } = load(file);
  const dir = readZipDirectory(bytes);
  let min = Infinity, max = -Infinity, withRegion = 0;
  for (let k = 0; k < doc.elevation.length; k++) {
    if (doc.elevation[k] < min) min = doc.elevation[k];
    if (doc.elevation[k] > max) max = doc.elevation[k];
    if (doc.regionMap[k]) withRegion++;
  }
  const hash = worldInputHash(doc);
  const cacheHash = doc.cache?.inputHash;
  const known = { params: earthPreset(), seaLevelM: 0, regions: [], retiredRegionIds: [], seed: 0 };
  const { checkpoints: _set, generator: _gen, ...rawWorld } = doc.unknown.world; // read on their own lines below
  const extra = extraPaths(rawWorld, known, '', []);
  const knownManifest = { format: '', formatVersion: 1, minReaderVersion: 1, grid: { width: 0, height: 0 }, entries: [], layers: [] };
  const extraManifest = extraPaths(doc.unknown.manifest, knownManifest, '', []);
  const regionKeys = new Set(['index', 'id', 'name', 'color', 'kind']);
  const extraRegion = [...new Set(Object.values(doc.unknown.regions).flatMap((r) => Object.keys(r).filter((k) => !regionKeys.has(k))))];
  const regionList = doc.regions.slice(0, 6).map((r) => r.id).join(', ') + (doc.regions.length > 6 ? `, ... (${doc.regions.length - 6} more)` : '');
  const layers = doc.unknown.manifest.layers;
  const lines = [
    ['file', `${file}  ${kb(bytes.length)}`],
    ['format', `demiurg-world v1`],
    ['grid', `${doc.width}x${doc.height} (${(180 / doc.height).toFixed(3).replace(/\.?0+$/, '')} deg cells)`],
    ['entries', [...dir.values()].map((e) => `${e.name} ${kb(e.usize)}->${kb(e.csize)}`).join(', ')],
    ['params', `"${doc.params.name}"`],
    ['terrain', `sea level ${doc.seaLevelM} m; land ${pct(landShare(doc))} of the area; elevation ${min}..${max} m`],
    ['regions', (doc.regions.length ? `${doc.regions.length} (${regionList}); ${pct(withRegion / doc.elevation.length)} of the cells assigned` : `none; ${withRegion} cells assigned`) + (doc.retiredRegionIds?.length ? `; ${doc.retiredRegionIds.length} retired ids` : '')],
    ['checkpoints', doc.checkpoints ? `${doc.checkpoints.config.pruefpunkte.length} from "${doc.checkpoints.source}"` : 'none (the standard set)'],
    ['seed', doc.seed === undefined ? 'none (drawn at the next save)' : String(doc.seed)],
    ['generator', doc.generator ? JSON.stringify(doc.generator) : 'none'],
    ...(Array.isArray(layers) && layers.length ? layers.map((r) => ['layer', layerLine(r)]) : [['layer', 'no registry (read by the fixed names)']]),
    ['cache', doc.cache ? `inputHash ${String(cacheHash)} (${cacheHash === hash ? 'current' : 'stale'})` : dir.has('cache/climate.json') ? 'in the file, but stale or unusable: dropped on opening' : 'none'],
    ['unknown', [
      extraManifest.length ? `manifest keys ${extraManifest.join(', ')}` : '',
      extraRegion.length ? `region keys ${extraRegion.slice(0, 8).join(', ')}` : '',
      extra.length ? `world.json keys ${extra.slice(0, 8).join(', ')}${extra.length > 8 ? ', ...' : ''}` : '',
      doc.unknown.entries.size ? `entries ${[...doc.unknown.entries.keys()].join(', ')}` : '',
    ].filter(Boolean).join('; ') || 'none (all content understood)'],
    ['input hash', hash],
    ['filled', filled.length ? `${filled.length} parameters missing in the file, today's defaults used (${filled.slice(0, 4).join(', ')}${filled.length > 4 ? ', ...' : ''})` : 'none'],
    ['warnings', warnings.length ? `${warnings.length}` : 'none'],
  ];
  for (const [k, v] of lines) console.log(`${k.padEnd(13)}${v}`);
  for (const w of warnings.slice(0, 20)) console.log(`  - ${w}`);
  if (warnings.length > 20) console.log(`  ... ${warnings.length - 20} more`);
}

function png(file: string, layer: string, out?: string): void {
  if (layer !== 'elevation' && layer !== 'regions') throw new UsageError(`--layer must be elevation or regions, got ${layer}`);
  const { doc } = load(file);
  const n = doc.width * doc.height, rgb = new Uint8Array(3 * n);
  const grid = makeGrid(doc.width, doc.height);
  const img = composeImage({ grid, elevation: doc.elevation, seaLevelM: doc.seaLevelM }, { palette: terrainPalette(), radiusM: planetRadiusM(doc.params.planet.radiusRE) });
  const colors = new Map(doc.regions.map((r) => [r.index, hexToRgb(r.color)]));
  for (let k = 0; k < n; k++) {
    let c = [img.data[4 * k], img.data[4 * k + 1], img.data[4 * k + 2]];
    // regions layer: region colour where assigned, the terrain washed out elsewhere
    if (layer === 'regions') c = doc.regionMap[k] ? colors.get(doc.regionMap[k]) ?? [0, 0, 0] : c.map((v) => Math.round(v * 0.5 + 127));
    rgb.set(c, 3 * k);
  }
  const path = out ?? join('.shots', `${basename(file).replace(/\.world$/, '')}-${layer}.png`);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, encodePng(doc.width, doc.height, rgb));
  console.log(`wrote ${path} (${doc.width}x${doc.height}, ${layer})`);
  if (!(doc.params.planet.radiusRE > 0)) console.log(`  - planet.radiusRE ${doc.params.planet.radiusRE} is not positive: hillshade uses Earth's radius`);
}

function intOpt(opts: Map<string, string>, k: string, dflt: number): number {
  const v = opts.get(k);
  if (v === undefined) return dflt;
  if (!/^\d+$/.test(v)) throw new UsageError(`--${k} must be a non-negative integer, got ${v}`);
  return Number(v);
}

function create(file: string, opts: Map<string, string>): void {
  if (existsSync(file) && statSync(file).isDirectory()) throw new FileError(`${file} is a directory`);
  if (existsSync(file) && !opts.has('force')) throw new UsageError(`${file} exists; add --force to overwrite`);
  const preset = opts.get('preset') ?? 'earth', terrain = opts.get('terrain') ?? 'ocean';
  if (!Object.prototype.hasOwnProperty.call(PRESETS, preset)) throw new UsageError(`--preset must be one of ${Object.keys(PRESETS).join(' ')}`);
  if (terrain !== 'ocean' && terrain !== 'noise') throw new UsageError('--terrain must be ocean or noise');
  const height = intOpt(opts, 'size', 180);
  const gp = gridProblem(2 * height, height);
  if (gp) throw new UsageError(`--size: ${gp}`);
  const nr = intOpt(opts, 'regions', 0);
  if (nr > 65535) throw new UsageError(`--regions must be at most 65535, got ${nr}`);
  const seed = intOpt(opts, 'seed', terrain === 'noise' || nr ? 1 : drawSeed());
  if (seed > SEED_MAX) throw new UsageError(`--seed must be at most ${SEED_MAX}, got ${seed}`);
  const doc = createWorld({ height, params: PRESETS[preset](), seed });
  if (terrain === 'noise') noiseTerrain(doc, seed);
  if (nr) voronoiRegions(doc, nr, seed);
  const bytes = encodeWorld(doc);
  mkdirSync(dirname(file) || '.', { recursive: true });
  writeFileSync(file, bytes);
  console.log(`wrote ${file} (${doc.width}x${doc.height}, ${terrain}, ${nr} regions, ${kb(bytes.length)})`);
}

function refine(file: string, opts: Map<string, string>): void {
  const out = opts.get('out');
  if (!out) throw new UsageError('refine needs --out <file>');
  if (existsSync(out) && statSync(out).isDirectory()) throw new FileError(`${out} is a directory`);
  if (existsSync(out) && !opts.has('force')) throw new UsageError(`${out} exists; add --force to overwrite`);
  const { doc, warnings, newerVersion } = load(file);
  if (newerVersion !== undefined) throw new FileError(`${file} has format ${newerVersion}, newer than this version: writing it would drop what it does not know`);
  const rows = intOpt(opts, 'size', 1440);
  if (!refineFactor(doc.height, rows)) throw new UsageError(`--size: ${rows} rows are not an integer multiple (at least 2, at most 4320 rows) of the ${doc.height} of ${file}`);
  doc.seed ??= drawSeed(); // a file without a seed gets one when it is written
  const bytes = encodeWorld(refineWorld(doc, rows));
  mkdirSync(dirname(out) || '.', { recursive: true });
  writeFileSync(out, bytes);
  console.log(`wrote ${out} (${doc.width}x${doc.height} -> ${2 * rows}x${rows}, ${doc.regions.length} regions, ${kb(bytes.length)})`);
  for (const w of warnings) console.log(`  - ${w}`);
}

function main(argv: string[]): number {
  const { cmd, pos, opts } = parse(argv);
  if (opts.has('help') || !cmd) { console.log(HELP); return cmd || opts.has('help') ? 0 : 2; }
  const allowed: Record<string, string[]> = { inspect: [], validate: [], png: ['layer', 'out'], new: ['size', 'terrain', 'regions', 'preset', 'seed', 'force'], refine: ['out', 'size', 'force'] };
  if (!Object.prototype.hasOwnProperty.call(allowed, cmd)) throw new UsageError(`unknown command ${cmd}; commands: ${Object.keys(allowed).join(' ')}`);
  for (const k of opts.keys()) if (!allowed[cmd].includes(k)) throw new UsageError(`option --${k} does not belong to ${cmd}`);
  if (pos.length !== 1) throw new UsageError(`${cmd} takes exactly one file`);
  const file = pos[0];
  if (cmd === 'inspect') inspect(file);
  else if (cmd === 'validate') {
    const { doc, warnings, filled } = load(file);
    console.log(`ok ${file}: ${doc.width}x${doc.height}, ${doc.regions.length} regions, ${warnings.length} warnings, ${filled.length} parameters filled with defaults`);
    for (const w of warnings) console.log(`  - ${w}`);
  } else if (cmd === 'png') png(file, opts.get('layer') ?? 'elevation', opts.get('out'));
  else if (cmd === 'refine') refine(file, opts);
  else create(file, opts);
  return 0;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (e) {
  if (e instanceof UsageError) {
    console.error(`error: ${e.message}\n${HELP}`);
    process.exitCode = 2;
  } else if (e instanceof FileError) {
    console.error(`error: ${e.message}`);
    process.exitCode = 1;
  } else if (e instanceof WorldError) {
    console.error(`invalid world file [${e.code}]: ${e.message}`);
    process.exitCode = 1;
  } else throw e;
}
