// encodeWorld / decodeWorld: WorldDoc <-> `.world` bytes (format version 1), plus createWorld,
// worldInputHash and worldMapHash.
// Container (a ZIP, see zip.ts), entries in this order:
//   manifest.json         {format: "demiurg-world", formatVersion, minReaderVersion, grid: {width, height},
//                          entries: [every entry name written], layers: [layer records, see registry.ts]}
//   world.json            {params, seaLevelM, regions: [{index, id, name, color, kind?}], retiredRegionIds?: [slug],
//                          checkpoints?: {source, config}, seed?, generator?}; checkpoints as in checkpoints.ts, only when set;
//                          params.model holds only the keys that differ from MODEL_DEFAULTS (owner decision
//                          2026-12-19); retiredRegionIds only when not empty (owner decision 2026-12-21)
//                          seed and generator as in types.ts; seed is optional because older files have none
//   layers/elevation.i16  Int16 metres, row-delta coded (codec.ts)
//   layers/regions.u16    Uint16 region index per cell, row-delta coded
//   cache/climate.json    optional, opaque derived data
//   ...                   any other entry, kept unchanged
// Contract: decodeWorld returns a valid doc or throws a WorldError; it accepts any byte string without
// hanging and allocates at most the two layers, 1 MB of manifest, 64 MB of world.json and 256 MB of
// other entries together. encodeWorld(decodeWorld(x).doc)
// keeps unknown entries and unknown keys at any depth of manifest.json and world.json (region objects
// included, matched by id). Equal docs encode to equal bytes. Pure.

import { strFromU8, strToU8 } from 'fflate';
import { gridProblem } from '../map/grid';
import { earthPreset, MODEL_DEFAULTS, type Params } from '../model/params';
import { worldCheckpointsProblem, type WorldCheckpoints } from './checkpoints';
import { encodeRowDelta, decodeRowDeltaI16, decodeRowDeltaU16 } from './codec';
import { WorldError, asWorldError } from './errors';
import { Fnv64 } from './hash';
import { migrate } from './migrate';
import { modelDeviations, normalizeParams } from './params';
import { checkRegistry, layerRecords } from './registry';
import { SEED_MAX, isSeed } from './seed';
import { ENTRY, FORMAT_VERSION, WORLD_FORMAT, type DecodeResult, type Region, type WorldDoc, type WorldGenerator } from './types';
import { extractZipEntry, readZipDirectory, writeZip, type ZipEntries } from './zip';

const MB = 1 << 20;
/** Uncompressed limits: manifest, world.json, and all other non-layer entries together (cache included). */
const LIMIT = { manifest: 1 * MB, world: 64 * MB, rest: 256 * MB };
const FIXED = new Set<string>(Object.values(ENTRY));
const SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/;
const COLOR = /^#[0-9a-fA-F]{6}$/;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

function invalid(msg: string): never {
  throw new WorldError('invalid', msg);
}

/** Sets a key as an own data property, also "__proto__" (JSON.parse creates those as plain keys). */
function put(o: Obj, k: string, v: unknown): void {
  Object.defineProperty(o, k, { value: v, enumerable: true, writable: true, configurable: true });
}

/** `over` written onto a copy of `base`: objects merge recursively, everything else is replaced. */
function overlay(base: Obj, over: Obj): Obj {
  const out: Obj = {};
  for (const [k, v] of Object.entries(base)) put(out, k, v);
  for (const [k, v] of Object.entries(over)) put(out, k, isObj(v) && isObj(out[k]) ? overlay(out[k] as Obj, v) : v);
  return out;
}

function parseJson(bytes: Uint8Array, name: string): unknown {
  return asWorldError('invalid', `${name} is not valid JSON`, () => JSON.parse(strFromU8(bytes)));
}

function json(v: unknown): Uint8Array {
  return strToU8(JSON.stringify(v, null, 2) + '\n');
}

/** The first three problems, joined, and how many more there are. */
function listed(ps: string[]): string {
  return ps.slice(0, 3).join('; ') + (ps.length > 3 ? ` (and ${ps.length - 3} more)` : '');
}

/** Problems of a region table (format rules), each as one line; empty when valid. */
export function regionProblems(regions: unknown): string[] {
  if (!Array.isArray(regions)) return ['regions must be an array'];
  const out: string[] = [];
  const idx = new Set<number>(), ids = new Set<string>();
  regions.forEach((r: unknown, k) => {
    const at = `regions[${k}]`;
    if (!isObj(r)) return void out.push(`${at} is not an object`);
    if (!Number.isInteger(r.index) || (r.index as number) < 1 || (r.index as number) > 65535) out.push(`${at}.index must be an integer 1..65535`);
    else if (idx.has(r.index as number)) out.push(`${at}.index ${r.index as number} is used twice`);
    else idx.add(r.index as number);
    if (typeof r.id !== 'string' || !SLUG.test(r.id)) out.push(`${at}.id must be a slug (a-z, 0-9, -; at most 64 characters)`);
    else if (ids.has(r.id)) out.push(`${at}.id "${r.id}" is used twice`);
    else ids.add(r.id);
    if (typeof r.name !== 'string') out.push(`${at}.name must be a string`);
    if (typeof r.color !== 'string' || !COLOR.test(r.color)) out.push(`${at}.color must be #rrggbb`);
    if (r.kind !== undefined && typeof r.kind !== 'string') out.push(`${at}.kind must be a string`);
  });
  return out;
}

function cleanRegion(r: Obj): Region {
  const out: Region = { index: r.index as number, id: r.id as string, name: r.name as string, color: r.color as string };
  if (typeof r.kind === 'string') out.kind = r.kind;
  return out;
}

const isGenerator = (v: unknown): v is WorldGenerator => isObj(v) && typeof v.name === 'string' && Number.isInteger(v.version);

export function decodeWorld(bytes: Uint8Array): DecodeResult {
  const dir = readZipDirectory(bytes);
  const mInfo = dir.get(ENTRY.manifest);
  if (!mInfo) throw new WorldError('not-a-world', `not a world file: the container has no ${ENTRY.manifest}`);
  const manifest = parseJson(extractZipEntry(bytes, mInfo, LIMIT.manifest), ENTRY.manifest);
  if (!isObj(manifest) || manifest.format !== WORLD_FORMAT) throw new WorldError('not-a-world', `not a world file: ${ENTRY.manifest} does not declare format "${WORLD_FORMAT}"`);
  const gp = isObj(manifest.grid) ? gridProblem(manifest.grid.width, manifest.grid.height) : 'grid is missing';
  if (gp) invalid(`manifest.json: ${gp}`);
  const { width, height } = manifest.grid as { width: number; height: number };
  const cells = width * height;
  const named = manifest.entries;
  if (!Array.isArray(named) || !named.every((n) => typeof n === 'string')) invalid('manifest.json: entries must be a list of names');
  for (const n of named as string[]) if (!dir.has(n)) throw new WorldError('corrupt', `entry ${n} is listed in the manifest but missing`);

  const wInfo = dir.get(ENTRY.world);
  if (!wInfo) throw new WorldError('corrupt', `${ENTRY.world} is missing`);
  const world = parseJson(extractZipEntry(bytes, wInfo, LIMIT.world), ENTRY.world);
  if (!isObj(world)) invalid(`${ENTRY.world} must hold an object`);
  const entries: ZipEntries = new Map();
  let rest = 0;
  for (const [name, info] of dir) {
    if (name === ENTRY.manifest || name === ENTRY.world || name === ENTRY.elevation || name === ENTRY.regions) continue;
    rest += info.usize;
    if (rest > LIMIT.rest) throw new WorldError('corrupt', `the entries besides the layers claim more than ${LIMIT.rest} bytes together`);
  }
  for (const [name, info] of dir) {
    if (name === ENTRY.manifest || name === ENTRY.world) continue;
    entries.set(name, extractZipEntry(bytes, info, name === ENTRY.elevation || name === ENTRY.regions ? 2 * cells : LIMIT.rest));
  }

  const raw = migrate({ manifest, world, entries });
  const declared = manifest.formatVersion;
  const newerVersion = typeof declared === 'number' && declared > FORMAT_VERSION ? declared : undefined;
  const warnings: string[] = [];
  const layer = (name: string): Uint8Array => {
    const b = raw.entries.get(name);
    if (!b) throw new WorldError('corrupt', `layer ${name} is missing`);
    if (b.length !== 2 * cells) invalid(`layer ${name} has ${b.length} bytes, expected ${2 * cells} for ${width}x${height}`);
    return b;
  };
  const elevation = decodeRowDeltaI16(layer(ENTRY.elevation), width, cells);
  const regionMap = decodeRowDeltaU16(layer(ENTRY.regions), width, cells);

  const w = raw.world;
  const np = normalizeParams(w.params, { sparseModel: true });
  warnings.push(...np.warnings.map((s) => `params.${s}`));
  let seaLevelM = 0;
  if (typeof w.seaLevelM === 'number' && Number.isFinite(w.seaLevelM)) seaLevelM = w.seaLevelM;
  else warnings.push(`seaLevelM: ${w.seaLevelM === undefined ? 'missing' : `invalid value ${JSON.stringify(w.seaLevelM)}`}, 0 used`);
  const rp = regionProblems(w.regions ?? []);
  if (rp.length) invalid(`${ENTRY.world}: ${listed(rp)}`);
  const rawRegions = (w.regions ?? []) as Obj[];
  const regions = rawRegions.map(cleanRegion);
  const unknownRegions: Record<string, Obj> = {};
  for (const r of rawRegions) put(unknownRegions, r.id as string, r);
  const known = new Set(regions.map((r) => r.index));
  let orphans = 0;
  for (let k = 0; k < cells; k++) if (regionMap[k] !== 0 && !known.has(regionMap[k])) orphans++;
  if (orphans) warnings.push(`${orphans} cells carry a region index that is not in the region table`);
  const retired = readRetired(w.retiredRegionIds, new Set(regions.map((r) => r.id)), warnings);

  let cache: Obj | undefined;
  const cb = raw.entries.get(ENTRY.cache);
  if (cb) {
    try {
      const c = JSON.parse(strFromU8(cb));
      if (isObj(c)) cache = c;
      else warnings.push(`${ENTRY.cache} is not an object and was dropped`);
    } catch {
      warnings.push(`${ENTRY.cache} is not valid JSON and was dropped`);
    }
  }

  const unknownEntries: ZipEntries = new Map();
  for (const [n, b] of raw.entries) if (!FIXED.has(n)) unknownEntries.set(n, b);

  const doc: WorldDoc = {
    width, height, params: np.params, seaLevelM, regions, elevation, regionMap,
    unknown: { manifest: raw.manifest, world: w, regions: unknownRegions, entries: unknownEntries },
  };
  if (cache) doc.cache = cache;
  if (retired.length) doc.retiredRegionIds = retired;
  if (w.checkpoints !== undefined) {
    const problem = worldCheckpointsProblem(w.checkpoints);
    if (problem) warnings.push(`${problem}; the standard checkpoints are used`);
    else doc.checkpoints = w.checkpoints as WorldCheckpoints;
  }
  if (isSeed(w.seed)) doc.seed = w.seed;
  else if (w.seed !== undefined) warnings.push(`seed: ${JSON.stringify(w.seed)} is not a whole number 0..${SEED_MAX}, dropped`);
  if (w.generator !== undefined) {
    // without its seed the record would claim a world that the seed drawn at the next save does not make
    if (isGenerator(w.generator) && doc.seed !== undefined) doc.generator = w.generator;
    else warnings.push(`generator: ${doc.seed === undefined ? 'the file has no seed for it' : 'it needs a name and a whole number as version'}, dropped`);
  }
  const reg = checkRegistry(raw.manifest, (n) => dir.has(n), doc.cache, () => worldInputHash(doc));
  for (const s of reg.warnings) warnings.push(s); // not spread: a hostile registry may hold 100 000s of records
  if (reg.staleCache) delete doc.cache;
  const result: DecodeResult = { doc, warnings, filled: np.filled.map((s) => `params.${s}`) };
  if (newerVersion !== undefined) result.newerVersion = newerVersion;
  return result;
}

/** Throws WorldError('invalid') when the doc cannot be written as format version 1. */
export function checkWorld(doc: WorldDoc): void {
  const gp = gridProblem(doc.width, doc.height);
  if (gp) invalid(gp);
  const cells = doc.width * doc.height;
  if (!(doc.elevation instanceof Int16Array) || doc.elevation.length !== cells) invalid(`elevation must be an Int16Array of ${cells} cells`);
  if (!(doc.regionMap instanceof Uint16Array) || doc.regionMap.length !== cells) invalid(`regionMap must be a Uint16Array of ${cells} cells`);
  if (!Number.isFinite(doc.seaLevelM)) invalid('seaLevelM must be a finite number');
  if (!isObj(doc.unknown) || !isObj(doc.unknown.manifest) || !isObj(doc.unknown.world) || !isObj(doc.unknown.regions) || !(doc.unknown.entries instanceof Map))
    invalid('unknown must hold manifest, world, regions (objects) and entries (a Map); createWorld() makes an empty one');
  const np = normalizeParams(doc.params);
  const pp = [...np.invalid.map((s) => `${s} is not a valid value`), ...np.filled.map((s) => `${s} is missing`)];
  if (pp.length) invalid(`params: ${listed(pp)}`);
  const rp = regionProblems(doc.regions);
  if (rp.length) invalid(listed(rp));
  if (doc.checkpoints !== undefined) {
    const problem = worldCheckpointsProblem(doc.checkpoints);
    if (problem) invalid(problem);
  }
  if (doc.seed !== undefined && !isSeed(doc.seed)) invalid(`seed must be a whole number 0..${SEED_MAX}`);
  if (doc.generator !== undefined && (!isGenerator(doc.generator) || doc.seed === undefined)) invalid('generator needs a name, a version and the seed of the world');
  if (doc.retiredRegionIds !== undefined) {
    const ids = new Set(doc.regions.map((r) => r.id)), seen = new Set<string>();
    if (!Array.isArray(doc.retiredRegionIds)) invalid('retiredRegionIds must be an array of slugs');
    for (const id of doc.retiredRegionIds) {
      if (typeof id !== 'string' || !SLUG.test(id)) invalid(`retiredRegionIds: ${JSON.stringify(id)} is not a slug`);
      if (ids.has(id)) invalid(`retiredRegionIds: "${id}" is also the id of a region in the table`);
      if (seen.has(id)) invalid(`retiredRegionIds: "${id}" is listed twice`);
      seen.add(id);
    }
  }
}

/** The retired ids of world.json: slugs only, none twice, none that a region of the table carries. */
function readRetired(v: unknown, live: ReadonlySet<string>, warnings: string[]): string[] {
  if (v === undefined) return [];
  if (!Array.isArray(v)) {
    warnings.push('retiredRegionIds is not an array and was dropped');
    return [];
  }
  const out: string[] = [], seen = new Set<string>();
  let bad = 0;
  for (const id of v) {
    if (typeof id !== 'string' || !SLUG.test(id) || live.has(id) || seen.has(id)) { bad++; continue; }
    seen.add(id);
    out.push(id);
  }
  if (bad) warnings.push(`retiredRegionIds: ${bad} entries dropped (not a slug, listed twice, or the id of a live region)`);
  return out;
}

/**
 * The stored `params`: the doc's params with `model` reduced to its deviations from MODEL_DEFAULTS. Unknown keys inside
 * the `model` object read from the file are kept; keys of the known model are taken from the doc only, so a value that
 * went back to its default disappears from the file.
 */
function storedParams(doc: WorldDoc): { base: Obj; over: Obj } {
  const known = new Set(Object.keys(MODEL_DEFAULTS));
  const base: Obj = { ...doc.unknown.world };
  const oldParams = base.params;
  if (isObj(oldParams)) {
    const p: Obj = { ...oldParams };
    if (isObj(p.model)) {
      const m: Obj = {};
      for (const [k, v] of Object.entries(p.model)) if (!known.has(k)) put(m, k, v);
      p.model = m;
    }
    base.params = p;
  }
  return { base, over: { ...(doc.params as unknown as Obj), model: modelDeviations(doc.params.model) } };
}

/**
 * The `.world` bytes of `doc`. `store`: leave the entries uncompressed, about 15 times faster and 4 times the size
 * (for the draft, which is written while the user works); any reader of the format reads both.
 */
export function encodeWorld(doc: WorldDoc, o: { store?: boolean } = {}): Uint8Array {
  checkWorld(doc);
  const sp = storedParams(doc);
  const world = overlay(sp.base, {
    params: sp.over,
    seaLevelM: doc.seaLevelM,
    regions: doc.regions.map((r) => {
      const o = overlay(doc.unknown.regions[r.id] ?? {}, { ...r });
      if (r.kind === undefined) delete o.kind;
      return o;
    }),
  });
  if (doc.retiredRegionIds?.length) world.retiredRegionIds = [...doc.retiredRegionIds];
  else delete world.retiredRegionIds;
  // replaced as a whole, not merged: a newly loaded set must not inherit keys of the one before
  if (doc.checkpoints) world.checkpoints = doc.checkpoints;
  else delete world.checkpoints;
  if (doc.seed !== undefined) world.seed = doc.seed;
  else delete world.seed;
  if (doc.generator) world.generator = doc.generator;
  else delete world.generator;
  const body: ZipEntries = new Map([
    [ENTRY.world, json(world)],
    [ENTRY.elevation, encodeRowDelta(doc.elevation, doc.width)],
    [ENTRY.regions, encodeRowDelta(doc.regionMap, doc.width)],
  ]);
  if (doc.cache) body.set(ENTRY.cache, json(doc.cache));
  for (const [n, b] of doc.unknown.entries) if (!FIXED.has(n)) body.set(n, b);
  const manifest = overlay(doc.unknown.manifest, {
    format: WORLD_FORMAT,
    formatVersion: FORMAT_VERSION,
    minReaderVersion: 1,
    grid: { width: doc.width, height: doc.height },
    entries: [ENTRY.manifest, ...body.keys()],
    layers: layerRecords(doc, (n) => body.has(n)),
  });
  return writeZip(new Map([[ENTRY.manifest, json(manifest)], ...body]), o.store ? 0 : 6);
}

export interface CreateWorldOptions {
  /** Rows; the width is twice this. Default 180 (1° cells). */
  height?: number;
  params?: Params;
  seaLevelM?: number;
  /** Elevation of every cell, metres. Default -3800 (mean ocean depth): an all-ocean world. */
  fill?: number;
  /** World seed; default none, so that this function stays deterministic. Callers that make a world for the user pass drawSeed(). */
  seed?: number;
}

/** A new, valid world: one elevation everywhere, no regions. */
export function createWorld(o: CreateWorldOptions = {}): WorldDoc {
  const height = o.height ?? 180, width = 2 * height;
  const gp = gridProblem(width, height);
  if (gp) invalid(gp);
  const elevation = new Int16Array(width * height).fill(o.fill ?? -3800);
  return {
    width, height,
    ...(o.seed !== undefined ? { seed: o.seed } : {}),
    params: JSON.parse(JSON.stringify(o.params ?? earthPreset())) as Params,
    seaLevelM: o.seaLevelM ?? 0,
    regions: [],
    elevation,
    regionMap: new Uint16Array(width * height),
    unknown: { manifest: {}, world: {}, regions: {}, entries: new Map() },
  };
}

function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (isObj(v)) return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`;
  return JSON.stringify(v) ?? 'null';
}

/**
 * FNV-1a 64 of what the climate depends on: parameters without the display name (key order
 * irrelevant), sea level and elevation. Regions, names and the cache do not enter it. Key for
 * cache/climate.json.
 */
export function worldInputHash(doc: WorldDoc): string {
  const params: Obj = { ...(doc.params as unknown as Obj) };
  delete params.name;
  return new Fnv64()
    .updateString(`demiurg-input-1\n${canonical(params)}\n${canonical(doc.seaLevelM)}\n${doc.width}x${doc.height}\n`)
    .update(encodeRowDelta(doc.elevation, doc.width))
    .digest();
}

/**
 * FNV-1a 64 (over 16-bit words) of the map part of that input alone: grid size, sea level and elevation. Equal for two worlds whose
 * maps are equal, whatever their parameters; the app uses it to tell whether the map still is the one the shown
 * climate was computed from. Never written to a file.
 */
export function worldMapHash(doc: Pick<WorldDoc, 'width' | 'height' | 'seaLevelM' | 'elevation'>): string {
  return new Fnv64()
    .updateString(`demiurg-map-2\n${canonical(doc.seaLevelM)}\n${doc.width}x${doc.height}\n`)
    .updateWords(doc.elevation)
    .digest();
}
