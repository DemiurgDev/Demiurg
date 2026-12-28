// World seed, generator record and layer registry of the world file (docs/milestones/M27.md).
import { readFileSync } from 'node:fs';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { makeGrid } from '../src/map/grid';
import { NOISE_GENERATOR, randomElevation } from '../src/map/noise';
import { SEED_MAX, createWorld, decodeWorld, drawSeed, encodeWorld, fnv1a64, streamSeed, worldInputHash, type WorldDoc } from '../src/world';
import { randomWorld } from '../src/ui/start';

type Rec = Record<string, any>;
const manifestOf = (b: Uint8Array): Rec => JSON.parse(strFromU8(unzipSync(b)['manifest.json']));
const worldOf = (b: Uint8Array): Rec => JSON.parse(strFromU8(unzipSync(b)['world.json']));

/** The bytes with manifest.json and world.json edited, and entries added. */
function rewrite(bytes: Uint8Array, edit: (manifest: Rec, world: Rec) => void, add: Record<string, Uint8Array> = {}): Uint8Array {
  const files = { ...unzipSync(bytes), ...add }, m = manifestOf(bytes), w = worldOf(bytes);
  edit(m, w);
  return zipSync({ ...files, 'manifest.json': strToU8(JSON.stringify(m)), 'world.json': strToU8(JSON.stringify(w)) });
}

function cached(): WorldDoc {
  const doc = createWorld({ height: 3, seed: 5 });
  doc.cache = { version: 1, modelVersion: 2, inputHash: worldInputHash(doc) };
  return doc;
}

describe('streamSeed', () => {
  it('pinned values: they must never change', () => {
    expect([
      streamSeed(0, 'a', 0, 0), streamSeed(1, 'a', 0, 0), streamSeed(1, 'b', 0, 0), streamSeed(1, 'a', 1, 0),
      streamSeed(1, 'a', 0, 1), streamSeed(SEED_MAX, 'rivers', 'nordmark', 250),
    ]).toEqual([1061013970, 2700496454, 1556622079, 795702174, 1710311853, 252155294]);
  });

  it('arguments do not run into each other, and consecutive ticks spread over the whole range', () => {
    expect(streamSeed(1, 'a', 11, 2)).not.toBe(streamSeed(1, 'a', 1, 12));
    expect(streamSeed(1, 'a', 'x', 0)).not.toBe(streamSeed(1, 'ax', '', 0));
    const n = 16000, bins = new Array(16).fill(0);
    const seen = new Set<number>();
    for (let t = 0; t < n; t++) {
      const v = streamSeed(7, 'm', 3, t);
      expect(Number.isInteger(v) && v >= 0 && v < 2 ** 32).toBe(true);
      seen.add(v);
      bins[v >>> 28]++;
      bins[v & 15]++;
    }
    expect(seen.size).toBeGreaterThan(n - 5);
    for (const b of bins) expect(Math.abs(b - n / 8)).toBeLessThan(250); // 2000 expected per bin, sigma 43
  });
});

describe('seed and generator', () => {
  it('come back, change neither the input hash nor the next bytes', () => {
    const doc = createWorld({ height: 3 }), h = worldInputHash(doc);
    doc.seed = SEED_MAX;
    doc.generator = { name: 'noise', version: 1, oceanTarget: 0.7, grid: { width: 6, height: 3 } };
    expect(worldInputHash(doc)).toBe(h);
    const bytes = encodeWorld(doc), back = decodeWorld(bytes);
    expect(back.warnings).toEqual([]);
    expect([back.doc.seed, back.doc.generator]).toEqual([doc.seed, doc.generator]);
    expect(encodeWorld(back.doc)).toEqual(bytes);
    for (let k = 0; k < 100; k++) expect(encodeWorld({ ...doc, seed: drawSeed() }).length).toBeGreaterThan(0);
  });

  it('an unusable seed or a generator without one is reported and dropped; other generators are kept whole', () => {
    const base = encodeWorld(createWorld({ height: 2, seed: 3 }));
    for (const bad of [-1, 1.5, SEED_MAX + 1, '7', null]) {
      const r = decodeWorld(rewrite(base, (_m, w) => { w.seed = bad; w.generator = { name: 'noise', version: 1 }; }));
      expect(r.warnings.length, String(bad)).toBe(2);
      expect([r.doc.seed, r.doc.generator]).toEqual([undefined, undefined]);
      expect(worldOf(encodeWorld(r.doc))).not.toHaveProperty('generator');
    }
    const plates = { name: 'plates', version: 3, plates: { count: 12 } };
    const r = decodeWorld(rewrite(base, (_m, w) => { w.generator = plates; }));
    expect(r.warnings).toEqual([]);
    expect(worldOf(encodeWorld(r.doc)).generator).toEqual(plates);
    expect(() => encodeWorld({ ...createWorld({ height: 2 }), seed: 0.5 })).toThrow(/seed/);
    expect(() => encodeWorld({ ...createWorld({ height: 2 }), generator: plates })).toThrow(/seed/);
  });

  it('a random world of the start screen is made again from its file', async () => {
    const doc = (await randomWorld({ seed: 77, ocean: 0.62, grid: 'normal' }))!;
    const read = decodeWorld(encodeWorld(doc, { store: true })).doc, g = read.generator!;
    expect(g).toEqual({ ...NOISE_GENERATOR, oceanTarget: 0.62, grid: { width: 1440, height: 720 } });
    const raster = (e: Int16Array) => fnv1a64(new Uint8Array(e.buffer, e.byteOffset, e.byteLength));
    const again = randomElevation(makeGrid(g.grid!.width, g.grid!.height), read.seed!, g.oceanTarget!);
    expect(raster(again)).toBe(raster(doc.elevation));
  });

  it('noise version 1 is pinned: other heights for the same seed need a new version', () => {
    const e = randomElevation(makeGrid(72, 36), 7, 0.7);
    expect([NOISE_GENERATOR.version, fnv1a64(new Uint8Array(e.buffer))]).toEqual([1, '4e3eb40eb45d0065']);
  });
});

describe('layer registry', () => {
  it('names the layers of the file, with input and version of the cache', () => {
    const doc = cached(), bytes = encodeWorld(doc);
    const authored = [
      { id: 'elevation', entry: 'layers/elevation.i16', kind: 'i16', origin: 'authored' },
      { id: 'regions', entry: 'layers/regions.u16', kind: 'u16', origin: 'authored' },
    ];
    expect(manifestOf(bytes).layers).toEqual([
      ...authored,
      { id: 'climate', entry: 'cache/climate.json', kind: 'json', origin: 'generated', module: 'climate', moduleVersion: 2, inputHash: worldInputHash(doc) },
    ]);
    const back = decodeWorld(bytes);
    expect(back.warnings).toEqual([]);
    expect(encodeWorld(back.doc)).toEqual(bytes);
    delete back.doc.cache;
    expect(manifestOf(encodeWorld(back.doc)).layers).toEqual(authored);
  });

  it('files without seed and registry open without a warning; writing them again adds the registry, no seed', () => {
    for (const f of ['v1-mini', 'earth']) {
      const r = decodeWorld(new Uint8Array(readFileSync(new URL(`./fixtures/${f}.world`, import.meta.url))));
      expect(r.doc.unknown.manifest).not.toHaveProperty('layers');
      expect(r.warnings, f).toEqual([]);
      expect(r.doc.seed).toBeUndefined();
      const bytes = encodeWorld(r.doc);
      expect(manifestOf(bytes).layers.length).toBeGreaterThanOrEqual(2);
      expect(worldOf(bytes)).not.toHaveProperty('seed');
    }
  });

  it('each record that contradicts the file is one line, and the file opens', () => {
    const doc = cached(), base = encodeWorld(doc);
    const open = (edit: (layers: Rec[], m: Rec) => void) => decodeWorld(rewrite(base, (m) => edit(m.layers, m)));
    const missing = open((l) => void l.push({ id: 'rivers', entry: 'layers/rivers.json', kind: 'json', origin: 'generated' }));
    expect(missing.warnings).toEqual(['layer registry: "layers/rivers.json" is not in the file']);
    expect(manifestOf(encodeWorld(missing.doc)).layers).toHaveLength(3);
    const kind = open((l) => void (l[0].kind = 'u16'));
    expect(kind.warnings).toEqual(['layer registry: "layers/elevation.i16" has kind "u16", read as "i16"']);
    expect(kind.doc.elevation).toEqual(doc.elevation);
    // a version without the registry wrote a new cache beside the old record: the cache is right
    const outdated = open((l) => void (l[2].inputHash = '0123456789abcdef'));
    expect(outdated.warnings).toEqual(['layer registry: "cache/climate.json" has an outdated record; the entry itself is current and is kept']);
    expect(outdated.doc.cache).toEqual(doc.cache);
    expect(encodeWorld(outdated.doc)).toEqual(base);
    expect(open((l) => void l.push({ ...l[0] })).warnings).toHaveLength(1);
    expect(open((l) => void l.push('x' as unknown as Rec)).warnings).toHaveLength(1);
    expect(open((_l, m) => void (m.layers = { elevation: 1 })).warnings).toEqual(['layer registry: not a list, ignored']);
    // a world edited after its cache was made
    const edited = cached();
    edited.seaLevelM = 4;
    const stale = decodeWorld(encodeWorld(edited));
    expect(stale.warnings).toEqual([]); // dropped silently: a recalibration does this to every saved cache
    expect(stale.doc.cache).toBeUndefined();
    // more records than a call can take as arguments
    expect(open((_l, m) => void (m.layers = new Array(200000).fill(0))).warnings).toHaveLength(200000);
  });

  it('unknown records and unknown keys inside a record survive open and save', () => {
    const rivers = { id: 'rivers', entry: 'layers/rivers.bin', kind: 'f32', origin: 'generated', module: 'hydro', moduleVersion: 4, inputHash: 'ab', seed: 9, note: { x: 1 } };
    const remote = { id: 'elsewhere', url: 'x' };
    const foreign = rewrite(encodeWorld(cached()), (m) => {
      m.layers[0].unit = 'm';
      m.layers[2].quality = 'draft';
      m.layers.unshift(rivers, remote);
    }, { 'layers/rivers.bin': new Uint8Array([1, 2, 3]) });
    const first = encodeWorld(decodeWorld(foreign).doc), l = manifestOf(first).layers;
    expect(l.map((r: Rec) => r.id)).toEqual(['elevation', 'regions', 'climate', 'rivers', 'elsewhere']);
    expect([l[0].unit, l[2].quality, l[3], l[4]]).toEqual(['m', 'draft', rivers, remote]);
    expect(unzipSync(first)['layers/rivers.bin']).toEqual(new Uint8Array([1, 2, 3]));
    expect(encodeWorld(decodeWorld(first).doc)).toEqual(first);
  });

  it('elevation is written as authored, whatever a record claimed: no generator may overwrite edits', () => {
    const foreign = rewrite(encodeWorld(cached()), (m) => Object.assign(m.layers[0], { origin: 'generated', module: 'plates', inputHash: 'ab', seed: 1 }));
    expect(manifestOf(encodeWorld(decodeWorld(foreign).doc)).layers[0]).toEqual({ id: 'elevation', entry: 'layers/elevation.i16', kind: 'i16', origin: 'authored' });
  });
});
