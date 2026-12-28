// src/world: codec, container round trip, unknown content, versions, damaged files, the v1 fixture.
import { readFileSync } from 'node:fs';
import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate';
import { describe, expect, it } from 'vitest';
import { earthPreset, MODEL_DEFAULTS } from '../src/model/params';
import {
  WorldError, crc32, createWorld, decodeRowDeltaI16, decodeRowDeltaU16, decodeWorld, encodeRowDelta, encodeWorld,
  fnv1a64, migrate, normalizeParams, runMigrations, worldInputHash, type RawWorld, type WorldDoc,
} from '../src/world';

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

function randomWorld(height: number, seed: number): WorldDoc {
  const r = rng(seed);
  const doc = createWorld({ height });
  for (let k = 0; k < doc.elevation.length; k++) doc.elevation[k] = Math.floor(r() * 65536) - 32768;
  doc.regions = [
    { index: 1, id: 'nordmark', name: 'Nordmark', color: '#257de0' },
    { index: 65535, id: 'ostreich', name: 'Östreich ✓', color: '#F47230', kind: 'country' },
  ];
  for (let k = 0; k < doc.regionMap.length; k++) doc.regionMap[k] = r() < 0.5 ? 0 : r() < 0.5 ? 1 : 65535;
  doc.seaLevelM = Math.round(r() * 200 - 100) + 0.25;
  doc.params.planet.obliquityDeg = 31.5;
  return doc;
}

/** Unpacks, lets `edit` change the entries (parsed JSON for .json), packs again with fflate. */
function rewrite(bytes: Uint8Array, edit: (files: Record<string, unknown>) => void): Uint8Array {
  const raw = unzipSync(bytes);
  const files: Record<string, unknown> = {};
  for (const [n, b] of Object.entries(raw)) files[n] = n.endsWith('.json') ? JSON.parse(strFromU8(b)) : b;
  edit(files);
  const z: Zippable = {};
  for (const [n, v] of Object.entries(files)) z[n] = v instanceof Uint8Array ? v : strToU8(JSON.stringify(v).replaceAll('"PROTO_MARK"', '"__proto__"'));
  return zipSync(z);
}

function code(fn: () => unknown): string {
  try {
    fn();
  } catch (e) {
    if (e instanceof WorldError) return e.code;
    throw e;
  }
  return 'ok';
}

const FIXTURE = new URL('./fixtures/v1-mini.world', import.meta.url);

describe('hashes', () => {
  it('FNV-1a 64 and CRC-32 match the reference vectors', () => {
    expect(fnv1a64('')).toBe('cbf29ce484222325');
    expect(fnv1a64('a')).toBe('af63dc4c8601ec8c');
    expect(fnv1a64('foobar')).toBe('85944171f73967e8');
    expect(crc32(strToU8('123456789'))).toBe(0xcbf43926);
    expect(crc32(new Uint8Array(0))).toBe(0);
  });
});

describe('row-delta codec', () => {
  it('random rasters round-trip bit-exact', () => {
    const r = rng(7);
    for (const [w, h] of [[1, 1], [2, 1], [7, 3], [72, 36], [513, 5]]) {
      const i16 = new Int16Array(w * h).map(() => Math.floor(r() * 65536) - 32768);
      i16[0] = -32768;
      i16[i16.length - 1] = 32767;
      const u16 = new Uint16Array(w * h).map(() => Math.floor(r() * 65536));
      expect(decodeRowDeltaI16(encodeRowDelta(i16, w), w, w * h)).toEqual(i16);
      expect(decodeRowDeltaU16(encodeRowDelta(u16, w), w, w * h)).toEqual(u16);
    }
  });

  it('a constant row codes to zeros after its first value', () => {
    const b = encodeRowDelta(new Int16Array(8).fill(-3800), 4);
    expect([...b.subarray(0, 8)].filter((_, k) => k % 4 !== 0).every((x) => x === 0)).toBe(true);
  });
});

describe('world container', () => {
  it('random worlds round-trip bit-exact and encode deterministically', () => {
    for (const [h, seed] of [[2, 1], [3, 2], [36, 3], [90, 4]]) {
      const doc = randomWorld(h, seed);
      const bytes = encodeWorld(doc);
      const { doc: back, warnings } = decodeWorld(bytes);
      expect(warnings).toEqual([]);
      expect(back.elevation).toEqual(doc.elevation);
      expect(back.regionMap).toEqual(doc.regionMap);
      expect(back.params).toEqual(doc.params);
      expect(back.regions).toEqual(doc.regions);
      expect(back.seaLevelM).toBe(doc.seaLevelM);
      expect([back.width, back.height]).toEqual([2 * h, h]);
      expect(encodeWorld(back)).toEqual(bytes);
      expect(encodeWorld(randomWorld(h, seed))).toEqual(bytes);
      expect(worldInputHash(back)).toBe(worldInputHash(doc));
    }
  });

  it('the input hash follows params, sea level and elevation, not regions or key order', () => {
    const doc = randomWorld(3, 9), h = worldInputHash(doc);
    const { model, ...rest } = doc.params;
    const shuffled = { ...doc, params: { model, ...rest } };
    expect(Object.keys(shuffled.params)[0]).toBe('model');
    expect(worldInputHash(shuffled)).toBe(h);
    expect(worldInputHash({ ...doc, regions: [] })).toBe(h);
    expect(worldInputHash({ ...doc, seaLevelM: doc.seaLevelM + 1 })).not.toBe(h);
    const e = doc.elevation.slice();
    e[5] ^= 1;
    expect(worldInputHash({ ...doc, elevation: e })).not.toBe(h);
  });

  it('a cache entry is kept as opaque JSON', () => {
    const doc = createWorld({ height: 2 });
    doc.cache = { inputHash: worldInputHash(doc), modelVersion: 'test', bands: [1, 2, 3] };
    expect(decodeWorld(encodeWorld(doc)).doc.cache).toEqual(doc.cache);
  });

  it('unknown zip entries and unknown JSON keys survive load and save', () => {
    const note = strToU8('# notes from a future Demiurg\n');
    const foreign = rewrite(encodeWorld(randomWorld(3, 5)), (f) => {
      (f['manifest.json'] as Record<string, unknown>).futureManifestKey = { a: 1 };
      const w = f['world.json'] as Record<string, any>;
      w.climate2d = { grid: 'fine', weights: [1, 2] };
      w.params.planet.futureParam = 7;
      w.params.PROTO_MARK = { polluted: true }; // becomes a literal "__proto__" key, see rewrite()
      f['notes/readme.md'] = note;
    });
    const first = decodeWorld(foreign);
    expect(first.warnings).toEqual([]);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    const again = decodeWorld(encodeWorld(first.doc));
    const files = unzipSync(encodeWorld(again.doc));
    expect(files['notes/readme.md']).toEqual(note);
    const m = JSON.parse(strFromU8(files['manifest.json']));
    expect(m.futureManifestKey).toEqual({ a: 1 });
    expect(m.entries).toContain('notes/readme.md');
    const w = JSON.parse(strFromU8(files['world.json']));
    expect(w.climate2d).toEqual({ grid: 'fine', weights: [1, 2] });
    expect(w.params.planet.futureParam).toBe(7);
    expect(Object.prototype.hasOwnProperty.call(w.params, '__proto__')).toBe(true);
    expect(again.doc.params.planet).not.toHaveProperty('futureParam');
  });

  it('unknown keys inside region objects and the manifest grid survive; known fields win', () => {
    const doc = randomWorld(2, 6);
    const foreign = rewrite(encodeWorld(doc), (f) => {
      (f['manifest.json'] as Record<string, any>).grid.projection = 'equirect';
      const w = f['world.json'] as Record<string, any>;
      w.regions[0].population = 1234;
      w.regions[1].future = { x: 1 };
    });
    const d = decodeWorld(foreign).doc;
    d.regions[0].name = 'Nordmark (renamed)';
    delete d.regions[1].kind;
    const files = unzipSync(encodeWorld(d));
    const w = JSON.parse(strFromU8(files['world.json']));
    expect(w.regions[0]).toEqual({ ...doc.regions[0], name: 'Nordmark (renamed)', population: 1234 });
    expect(w.regions[1]).toEqual({ index: 65535, id: 'ostreich', name: 'Östreich ✓', color: '#F47230', future: { x: 1 } });
    expect(JSON.parse(strFromU8(files['manifest.json'])).grid).toEqual({ width: 4, height: 2, projection: 'equirect' });
  });

  it('refuses entries that share bytes or claim too much before allocating', () => {
    const base = zipSync({ 'manifest.json': strToU8('{}'), 'big.bin': new Uint8Array(1000) }, { mtime: new Date(1980, 0, 1) });
    const dv = new DataView(base.buffer, base.byteOffset, base.byteLength);
    const eocd = base.length - 22, cdOff = dv.getUint32(eocd + 16, true), cdSize = dv.getUint32(eocd + 12, true);
    // copy the central record of big.bin under a new name: same local data, named twice
    let o = cdOff, rec: Uint8Array | null = null;
    for (let k = 0; k < 2; k++) {
      const len = 46 + dv.getUint16(o + 28, true) + dv.getUint16(o + 30, true) + dv.getUint16(o + 32, true);
      if (strFromU8(base.subarray(o + 46, o + 46 + dv.getUint16(o + 28, true))) === 'big.bin') rec = base.slice(o, o + len);
      o += len;
    }
    const copy = rec!.slice();
    copy[46] = 'B'.charCodeAt(0);
    const forged = new Uint8Array(base.length + copy.length);
    forged.set(base.subarray(0, cdOff + cdSize));
    forged.set(copy, cdOff + cdSize);
    forged.set(base.subarray(eocd), cdOff + cdSize + copy.length);
    const fv = new DataView(forged.buffer);
    const e2 = forged.length - 22;
    fv.setUint16(e2 + 8, 3, true);
    fv.setUint16(e2 + 10, 3, true);
    fv.setUint32(e2 + 12, cdSize + copy.length, true);
    expect(() => decodeWorld(forged)).toThrow(/overlap/);
    // an entry that claims 300 MB is refused from its directory record alone
    const huge = encodeWorld(createWorld({ height: 2 }));
    const withNote = rewrite(huge, (f) => { f['note.bin'] = new Uint8Array(10); });
    const hv = new DataView(withNote.buffer, withNote.byteOffset, withNote.byteLength);
    let p = hv.getUint32(withNote.length - 22 + 16, true);
    for (;;) {
      const nlen = hv.getUint16(p + 28, true);
      if (strFromU8(withNote.subarray(p + 46, p + 46 + nlen)) === 'note.bin') break;
      p += 46 + nlen + hv.getUint16(p + 30, true) + hv.getUint16(p + 32, true);
    }
    hv.setUint32(p + 24, 300 * 1024 * 1024, true);
    const t0 = performance.now();
    expect(() => decodeWorld(withNote)).toThrow(/more than/);
    expect(performance.now() - t0).toBeLessThan(200);
  });

  it('refuses to write what would not read back the same', () => {
    const doc = createWorld({ height: 2 });
    doc.params.sun.luminosity = NaN;
    expect(() => encodeWorld(doc)).toThrow(/sun\.luminosity is not a valid value/);
    expect(code(() => encodeWorld({ ...createWorld({ height: 2 }), unknown: {} as WorldDoc['unknown'] }))).toBe('invalid');
    const d2 = createWorld({ height: 2 });
    delete (d2.params as unknown as Record<string, any>).ring.enabled;
    expect(() => encodeWorld(d2)).toThrow(/ring\.enabled is missing/);
  });

  it('the display name does not enter the input hash', () => {
    const doc = createWorld({ height: 2 }), h = worldInputHash(doc);
    doc.params.name = 'Renamed';
    expect(worldInputHash(doc)).toBe(h);
  });

  it('format version 2 is rejected with a clear message when it needs a newer reader; otherwise it opens flagged', () => {
    const v2 = rewrite(encodeWorld(createWorld({ height: 2 })), (f) => {
      Object.assign(f['manifest.json'] as object, { formatVersion: 2, minReaderVersion: 2 });
    });
    expect(code(() => decodeWorld(v2))).toBe('too-new');
    expect(() => decodeWorld(v2)).toThrow(/format version 2.*reads up to version 1.*Update Demiurg/s);
    const v2compat = rewrite(encodeWorld(createWorld({ height: 2 })), (f) => {
      Object.assign(f['manifest.json'] as object, { formatVersion: 2, minReaderVersion: 1 });
    });
    const compat = decodeWorld(v2compat); // newer, but its minReaderVersion allows us: read-only
    expect(compat.newerVersion).toBe(2);
    expect(decodeWorld(encodeWorld(createWorld({ height: 2 }))).newerVersion).toBeUndefined();
    const minNew = rewrite(encodeWorld(createWorld({ height: 2 })), (f) => {
      Object.assign(f['manifest.json'] as object, { minReaderVersion: 3 });
    });
    expect(code(() => decodeWorld(minNew))).toBe('too-new');
    expect(code(() => decodeWorld(rewrite(encodeWorld(createWorld({ height: 2 })), (f) => {
      (f['manifest.json'] as Record<string, unknown>).minReaderVersion = null;
    })))).toBe('invalid');
    for (const bad of [0, '1', 1.5, null])
      expect(code(() => decodeWorld(rewrite(encodeWorld(createWorld({ height: 2 })), (f) => {
        (f['manifest.json'] as Record<string, unknown>).formatVersion = bad;
      })))).toBe('invalid');
  });

  it('rejects what is not a world with typed errors', () => {
    expect(code(() => decodeWorld(new Uint8Array(0)))).toBe('not-a-world');
    expect(code(() => decodeWorld(strToU8('hello world, definitely not a zip file')))).toBe('not-a-world');
    expect(code(() => decodeWorld(zipSync({ 'a.txt': strToU8('x') })))).toBe('not-a-world');
    expect(code(() => decodeWorld(zipSync({ 'manifest.json': strToU8('{"format":"other"}') })))).toBe('not-a-world');
    const base = encodeWorld(createWorld({ height: 2 }));
    const edit = (fn: (f: Record<string, any>) => void) => code(() => decodeWorld(rewrite(base, fn)));
    expect(edit((f) => { f['manifest.json'].grid = { width: 5, height: 2 }; })).toBe('invalid');
    expect(edit((f) => { f['manifest.json'].grid = { width: 4, height: 3 }; })).toBe('invalid');
    expect(edit((f) => { delete f['layers/elevation.i16']; })).toBe('corrupt');
    expect(edit((f) => { f['layers/regions.u16'] = new Uint8Array(7); })).toBe('invalid');
    expect(edit((f) => { f['world.json'] = []; })).toBe('invalid');
    expect(edit((f) => { f['world.json'].regions = [{ index: 1, id: 'Bad Id', name: 'x', color: '#000000' }]; })).toBe('invalid');
    expect(edit((f) => { f['world.json'].regions = [{ index: 1, id: 'a', name: 'x', color: '#000000' }, { index: 1, id: 'b', name: 'y', color: '#000000' }]; })).toBe('invalid');
    expect(edit((f) => { f['world.json'].regions = 5; })).toBe('invalid');
  });

  it('repairs parameter values with warnings instead of failing', () => {
    const bytes = rewrite(encodeWorld(createWorld({ height: 2 })), (f) => {
      const w = f['world.json'] as Record<string, any>;
      w.params.planet.obliquityDeg = 'steep';
      delete w.params.sun;
      w.seaLevelM = null;
    });
    const { doc, warnings, filled } = decodeWorld(bytes);
    expect(doc.params.planet.obliquityDeg).toBe(earthPreset().planet.obliquityDeg);
    expect(doc.params.sun).toEqual(earthPreset().sun);
    expect(doc.seaLevelM).toBe(0);
    expect(warnings.join('\n')).toMatch(/params\.planet\.obliquityDeg: invalid/);
    expect(warnings.join('\n')).toMatch(/seaLevelM/);
    expect(filled).toEqual(['params.sun']);
  });

  it('truncated and bit-flipped files give typed errors without hanging, never a different world', () => {
    const bytes = new Uint8Array(readFileSync(FIXTURE));
    const ref = decodeWorld(bytes).doc;
    const same = (d: WorldDoc) =>
      d.elevation.every((v, k) => v === ref.elevation[k]) && d.regionMap.every((v, k) => v === ref.regionMap[k])
      && JSON.stringify([d.params, d.regions, d.seaLevelM, d.cache ?? null, [...d.unknown.entries.keys()], d.unknown.manifest])
        === JSON.stringify([ref.params, ref.regions, ref.seaLevelM, ref.cache ?? null, [...ref.unknown.entries.keys()], ref.unknown.manifest]);
    const check = (b: Uint8Array, what: string) => {
      try {
        expect(same(decodeWorld(b).doc), `${what} decoded to a different world`).toBe(true);
      } catch (e) {
        if (!(e instanceof WorldError)) throw new Error(`${what}: untyped error ${String(e)}`);
      }
    };
    const t0 = performance.now();
    for (let n = 0; n < bytes.length; n += 3) check(bytes.subarray(0, n), `prefix ${n}`);
    const r = rng(11);
    const flips: number[] = [];
    for (let k = 0; k < 1500; k++) flips.push(Math.floor(r() * bytes.length * 8));
    for (let bit = Math.max(0, bytes.length - 400) * 8; bit < bytes.length * 8; bit++) flips.push(bit); // central directory
    for (let bit = 0; bit < 100 * 8; bit++) flips.push(bit); // first local header
    let typed = 0;
    for (const bit of flips) {
      const b = bytes.slice();
      b[bit >> 3] ^= 1 << (bit & 7);
      check(b, `bit ${bit}`);
      if (code(() => decodeWorld(b)) !== 'ok') typed++;
    }
    expect(typed).toBeGreaterThan(flips.length / 2);
    expect(performance.now() - t0).toBeLessThan(20000);
  });

  it('the committed v1 fixture loads (format version 1 must load forever)', () => {
    const { doc, warnings } = decodeWorld(new Uint8Array(readFileSync(FIXTURE)));
    expect(warnings).toEqual([]);
    expect([doc.width, doc.height]).toEqual([72, 36]);
    expect(doc.params.name).toBe('Erde (Eichung)');
    expect(doc.regions.map((r) => r.id)).toEqual(['region-1', 'region-2', 'region-3']);
    expect(doc.seaLevelM).toBe(0);
    // pins on the stored data only: adding a model parameter later changes the input hash, not these
    expect(fnv1a64(encodeRowDelta(doc.elevation, doc.width))).toBe(ELEVATION_HASH);
    expect(fnv1a64(encodeRowDelta(doc.regionMap, doc.width))).toBe(REGION_HASH);
    expect(decodeWorld(encodeWorld(doc)).doc.elevation).toEqual(doc.elevation);
  });
});

const REGION_HASH = '3ff13709598edb75';
const ELEVATION_HASH = 'b47ff2e5ee7c6088';

describe('sparse model constants (owner decision 2026-12-19)', () => {
  const storedModel = (bytes: Uint8Array): Record<string, unknown> =>
    JSON.parse(strFromU8(unzipSync(bytes)['world.json'])).params.model;

  it('a world with default constants stores none; an override stores exactly that key', () => {
    const doc = createWorld({ height: 2 });
    expect(storedModel(encodeWorld(doc))).toEqual({});
    doc.params.model.D = 0.7;
    doc.params.model.seaIce = !doc.params.model.seaIce;
    expect(Object.keys(storedModel(encodeWorld(doc))).sort()).toEqual(['D', 'seaIce']);
    const back = decodeWorld(encodeWorld(doc));
    expect(back.doc.params.model).toEqual(doc.params.model);
    expect(back.filled).toEqual([]);
    expect(back.warnings).toEqual([]);
  });

  it('a file saved before a change of a default picks up the new default; an override stays', () => {
    const doc = createWorld({ height: 2 });
    doc.params.model.D = 0.7;
    const bytes = encodeWorld(doc);
    const old = MODEL_DEFAULTS.A;
    MODEL_DEFAULTS.A = old + 1; // a recalibration
    try {
      const r = decodeWorld(bytes);
      expect(r.doc.params.model.A).toBe(old + 1);
      expect(r.doc.params.model.D).toBe(0.7);
      expect(r.filled).toEqual([]);
    } finally {
      MODEL_DEFAULTS.A = old;
    }
  });

  it('a value set back to its default leaves the file; unknown model keys survive', () => {
    const doc = createWorld({ height: 2 });
    doc.params.model.D = 0.7;
    const foreign = rewrite(encodeWorld(doc), (f) => {
      ((f['world.json'] as any).params.model as Record<string, unknown>).futureConstant = 3;
    });
    const loaded = decodeWorld(foreign).doc;
    loaded.params.model.D = MODEL_DEFAULTS.D;
    expect(storedModel(encodeWorld(loaded))).toEqual({ futureConstant: 3 });
  });

  it('a file with a full model block (older writer) still loads without `filled`', () => {
    const doc = createWorld({ height: 2 });
    const full = rewrite(encodeWorld(doc), (f) => {
      (f['world.json'] as any).params.model = { ...MODEL_DEFAULTS };
    });
    const r = decodeWorld(full);
    expect(r.filled).toEqual([]);
    expect(r.doc.params.model).toEqual(MODEL_DEFAULTS);
  });

  it('other parameter groups are still reported when missing', () => {
    const full = rewrite(encodeWorld(createWorld({ height: 2 })), (f) => {
      delete (f['world.json'] as any).params.ring.enabled;
      delete (f['world.json'] as any).params.model;
    });
    expect(decodeWorld(full).filled).toEqual(['params.ring.enabled']);
  });
});

describe('normalizeParams and migrate', () => {
  it('the Earth preset passes unchanged; junk becomes the defaults with warnings', () => {
    expect(normalizeParams(earthPreset())).toEqual({ params: earthPreset(), warnings: [], filled: [], invalid: [] });
    const junk = normalizeParams(42);
    expect(junk.params).toEqual(earthPreset());
    expect(junk.warnings).toEqual(['params: not an object, defaults used']);
    const p = earthPreset() as unknown as Record<string, any>;
    p.planet.landMode = 'moon';
    p.model.seaIce = 1;
    p.sun.luminosity = Infinity;
    p.extra = 1;
    const n = normalizeParams(p);
    expect(n.params.planet.landMode).toBe('earth');
    expect(n.params.model.seaIce).toBe(earthPreset().model.seaIce);
    expect(n.params).not.toHaveProperty('extra');
    expect(n.warnings).toHaveLength(3);
    delete p.ring.enabled;
    expect(normalizeParams(p).filled).toEqual(['ring.enabled']);
  });

  it('the chain runs step by step and refuses gaps', () => {
    const raw: RawWorld = { manifest: { formatVersion: 1 }, world: { trail: [] }, entries: new Map() };
    const step = (v: number) => (r: RawWorld): RawWorld => ({ ...r, world: { trail: [...(r.world.trail as number[]), v] } });
    expect(runMigrations(raw, 1, 3, { 1: step(1), 2: step(2) }).world.trail).toEqual([1, 2]);
    expect(code(() => runMigrations(raw, 1, 3, { 1: step(1) }))).toBe('too-old');
    expect(migrate(raw)).toBe(raw);
  });
});
