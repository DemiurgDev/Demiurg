// The layer registry (manifest.json key `layers`): one record per raster or cache entry, saying where it is, who
// made it and from what. Contract: pure. It never stops a file from opening: checkRegistry returns one line per
// record that contradicts the file, except for a stale climate cache, which is dropped silently. The fixed
// layers are read by their entry names whatever the registry says, and written with the records of LAYERS; records of other entries, and unknown keys inside any record, are kept.
// Not checked: the kind and the inputs of a layer this version does not know.
import { ENTRY, type WorldDoc } from './types';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The layers this version knows. `authored`: the user's work, which no generator may overwrite. */
const LAYERS = [
  { id: 'elevation', entry: ENTRY.elevation, kind: 'i16', origin: 'authored' },
  { id: 'regions', entry: ENTRY.regions, kind: 'u16', origin: 'authored' },
  { id: 'climate', entry: ENTRY.cache, kind: 'json', origin: 'generated' },
] as const;

/** Keys that only a generated layer has; always taken from the doc, never from the record read. */
const GENERATED_KEYS = ['module', 'moduleVersion', 'inputHash', 'seed'];

/** The records of a manifest as read; [] when it has no usable registry. */
const recordsOf = (manifest: Obj): unknown[] => (Array.isArray(manifest.layers) ? manifest.layers : []);

export interface RegistryCheck {
  warnings: string[];
  /** The climate cache was computed from another input than this world: the caller drops it. */
  staleCache: boolean;
}

/** Compares the registry of `manifest` with the file: `has` tells its entries, `inputHash` the world's input now. */
export function checkRegistry(manifest: Obj, has: (entry: string) => boolean, cache: Obj | undefined, inputHash: () => string): RegistryCheck {
  const warnings: string[] = [], seen = new Set<string>();
  let staleCache = false;
  if (manifest.layers !== undefined && !Array.isArray(manifest.layers)) warnings.push('layer registry: not a list, ignored');
  recordsOf(manifest).forEach((r, k) => {
    if (!isObj(r) || typeof r.entry !== 'string') return void warnings.push(`layer registry: record ${k + 1} names no entry`);
    const at = `layer registry: ${JSON.stringify(r.entry)}`, known = LAYERS.find((l) => l.entry === r.entry);
    if (!has(r.entry)) return void warnings.push(`${at} is not in the file`);
    if (!known) return;
    if (seen.has(r.entry)) return void warnings.push(`${at} has more than one record, the first is used`);
    seen.add(r.entry);
    if (r.kind !== known.kind) warnings.push(`${at} has kind ${JSON.stringify(r.kind)}, read as "${known.kind}"`);
    if (known.id !== 'climate' || !cache) return;
    // the cache's own hash decides: a version without the registry writes a new cache and leaves the old record
    const now = inputHash(), own = cache.inputHash ?? r.inputHash;
    staleCache = own !== undefined && own !== now;
    // a stale cache is no warning: every recalibration makes one of each saved cache (owner decision 2026-12-28)
    if (!staleCache && r.inputHash !== undefined && r.inputHash !== now) warnings.push(`${at} has an outdated record; the entry itself is current and is kept`);
  });
  return { warnings, staleCache };
}

/** The registry to write for `doc`: the known layers first, then the records read whose entry is still written. */
export function layerRecords(doc: WorldDoc, written: (entry: string) => boolean): unknown[] {
  const read = recordsOf(doc.unknown.manifest);
  const entryOf = (r: unknown): unknown => (isObj(r) ? r.entry : undefined);
  const known = LAYERS.filter((l) => written(l.entry)).map((l) => {
    const kept: Obj = { ...(read.find((r) => entryOf(r) === l.entry) as Obj | undefined) };
    for (const k of GENERATED_KEYS) delete kept[k];
    const out: Obj = { ...kept, ...l };
    if (l.id === 'climate') {
      out.module = 'climate';
      if (doc.cache?.modelVersion !== undefined) out.moduleVersion = doc.cache.modelVersion;
      if (doc.cache?.inputHash !== undefined) out.inputHash = doc.cache.inputHash;
    }
    return out;
  });
  const others = read.filter((r) => {
    const e = entryOf(r);
    return typeof e !== 'string' || (written(e) && !LAYERS.some((l) => l.entry === e));
  });
  return [...known, ...others];
}
