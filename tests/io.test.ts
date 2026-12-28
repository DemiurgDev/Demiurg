// src/io: the adapter contract suites for the memory adapters, and the DocumentManager (new, open, save, draft) on them.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MODEL_DEFAULTS, earthPreset, type Params } from '../src/model/params';
import { DocumentManager, MemoryDraftStore, MemoryFileStore, GRID_ROWS, worldFileName, type DocHost } from '../src/io';
import { createWorld, decodeWorld, encodeWorld, worldInputHash, type WorldDoc } from '../src/world';
import { draftStoreContract, fileStoreContract } from './io-contract';
import { strToU8, unzipSync, zipSync } from 'fflate';

fileStoreContract('memory', () => {
  const store = new MemoryFileStore();
  return {
    store,
    prepareOpen: (name, bytes) => {
      if (name !== null && bytes) store.disk.set(name, bytes);
      store.nextOpen = name;
    },
    prepareSaveAs: (pick) => void (store.nextSaveAs = pick),
    written: (name) => store.disk.get(name),
  };
});
draftStoreContract('memory', () => new MemoryDraftStore());

class Host implements DocHost {
  world: WorldDoc;
  params: Params = earthPreset();
  readOnly = false;
  replaced = 0;
  constructor(rows = 4) {
    this.world = createWorld({ height: rows });
  }
  replace(doc: WorldDoc, params: Params, readOnly = false): void {
    this.world = doc;
    this.params = params;
    this.readOnly = readOnly;
    this.replaced++;
  }
  syncParams(): void {
    this.world.params = JSON.parse(JSON.stringify(this.params));
  }
}

function setup(delay = 1000) {
  const host = new Host();
  const files = new MemoryFileStore();
  const drafts = new MemoryDraftStore();
  const docs = new DocumentManager(host, files, drafts, { draftDelayMs: delay });
  return { host, files, drafts, docs };
}

const paint = (h: Host): void => void (h.world.elevation[3] = 1500);

describe('worldFileName', () => {
  it('gives exactly one .world extension and no path characters', () => {
    expect(worldFileName('Talmora')).toBe('Talmora.world');
    expect(worldFileName('Talmora.world')).toBe('Talmora.world');
    expect(worldFileName('a/b: c.txt')).toBe('a-b- c.txt.world');
    expect(worldFileName('Planet 2.5')).toBe('Planet 2.5.world');
    expect(worldFileName('Talmora v2.0.WORLD')).toBe('Talmora v2.0.world');
    expect(worldFileName('')).toBe('welt.world');
  });
});

describe('DocumentManager', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('new makes an all-ocean world of the app size with the live params and clears the draft', async () => {
    const { host, docs, drafts } = setup();
    host.params.sun.luminosity = 1.07;
    await drafts.save({ bytes: new Uint8Array(1), name: 'old', dirty: true, savedAt: 0 });
    docs.newWorld();
    await docs.flushDraft();
    expect(host.world.height).toBe(GRID_ROWS.normal);
    expect(host.world.params.sun.luminosity).toBe(1.07);
    expect(host.world.elevation.every((z) => z === -3800)).toBe(true);
    expect(docs.state).toEqual({ name: null, dirty: false, readOnlyVersion: null });
    expect(await drafts.load()).toBeNull();
    docs.newWorld('fine');
    expect([host.world.width, host.world.height, host.world.elevation.length]).toEqual([2880, 1440, 2880 * 1440]);
  });

  it('startFrom makes generated content the document: its own params, no name, clean, and drafted', async () => {
    const { host, docs, drafts } = setup();
    const doc = createWorld({ height: 4 });
    doc.params.name = 'Zufallswelt 1';
    doc.elevation[2] = 900;
    docs.markDirty();
    docs.startFrom(doc);
    expect(host.world).toBe(doc);
    expect(host.params.name).toBe('Zufallswelt 1');
    expect(host.params).not.toBe(doc.params);
    expect(docs.state).toEqual({ name: null, dirty: false, readOnlyVersion: null });
    await docs.flushDraft();
    const d = await drafts.load();
    expect(d && { name: d.name, dirty: d.dirty, z: decodeWorld(d.bytes).doc.elevation[2] }).toEqual({ name: null, dirty: false, z: 900 });
  });

  it('a file without a seed gets one when it is saved, not when it is opened, and keeps it', async () => {
    const { docs, files, drafts, host } = setup();
    files.disk.set('a.world', encodeWorld(createWorld({ height: 4 })));
    files.nextOpen = 'a.world';
    await docs.open();
    await docs.flushDraft();
    expect([host.world.seed, docs.state.dirty, decodeWorld((await drafts.load())!.bytes).doc.seed]).toEqual([undefined, false, undefined]);
    await docs.save();
    const first = files.disk.get('a.world')!, seed = decodeWorld(first).doc.seed;
    expect(seed).toBeTypeOf('number');
    await docs.open();
    expect(host.world.seed).toBe(seed);
    await docs.save();
    expect(files.disk.get('a.world')).toEqual(first);
    docs.newWorld();
    expect(host.world.seed).toBeTypeOf('number');
  });

  it('the draft is stored uncompressed and reads back as the same world; a saved file is packed', async () => {
    const { host, docs, drafts, files } = setup();
    docs.newWorld();
    host.world.elevation[5] = 77;
    docs.markDirty();
    await docs.flushDraft();
    const d = (await drafts.load())!.bytes, cells = host.world.elevation.length;
    expect(d.length).toBeGreaterThan(4 * cells);
    expect(worldInputHash(decodeWorld(d).doc)).toBe(worldInputHash(host.world));
    expect((await docs.save()).ok).toBe(true);
    expect([...files.disk.values()][0].length).toBeLessThan(cells / 50);
  });

  it('save with no file asks for a name, then writes in place; dirty follows edits and saves', async () => {
    const { host, docs, files } = setup();
    paint(host);
    docs.markDirty();
    expect(docs.state.dirty).toBe(true);
    host.params.name = 'Talmora';
    const r = await docs.save();
    expect(r).toEqual({ ok: true, name: 'Talmora.world' });
    expect(docs.state).toEqual({ name: 'Talmora.world', dirty: false, readOnlyVersion: null });
    expect(decodeWorld(files.disk.get('Talmora.world')!).doc.elevation[3]).toBe(1500);
    host.world.elevation[3] = 700;
    docs.markDirty();
    files.nextSaveAs = 'never-asked.world';
    await docs.save();
    expect(files.disk.has('never-asked.world')).toBe(false);
    expect(decodeWorld(files.disk.get('Talmora.world')!).doc.elevation[3]).toBe(700);
  });

  it('a cancelled save changes nothing', async () => {
    const { host, docs, files } = setup();
    paint(host);
    docs.markDirty();
    files.nextSaveAs = null;
    expect(await docs.save()).toMatchObject({ ok: false, cancelled: true });
    expect(docs.state.dirty).toBe(true);
    expect(files.disk.size).toBe(0);
  });

  it('the saved file carries the live model params (only deviations of the model block)', async () => {
    const { host, docs, files } = setup();
    host.params.model.D = 0.9;
    host.params.planet.obliquityDeg = 31;
    await docs.save();
    const bytes = [...files.disk.values()][0];
    const stored = JSON.parse(new TextDecoder().decode(unzipSync(bytes)['world.json'])).params;
    expect(stored.model).toEqual({ D: 0.9 });
    expect(stored.planet.obliquityDeg).toBe(31);
  });

  it('open replaces world and params, reports warnings and filled, and starts clean', async () => {
    const { host, docs, files } = setup();
    const src = createWorld({ height: 6 });
    src.params.planet.obliquityDeg = 12;
    src.elevation[0] = 321;
    const raw = unzipSync(encodeWorld(src));
    const w = JSON.parse(new TextDecoder().decode(raw['world.json']));
    delete w.params.ring.enabled;
    w.params.sun.luminosity = 'bright';
    files.disk.set('in.world', zipSync({ ...raw, 'world.json': strToU8(JSON.stringify(w)) }));
    files.nextOpen = 'in.world';
    const r = await docs.open();
    expect(r).toMatchObject({ ok: true, name: 'in.world', readOnlyVersion: null });
    if (!r.ok) throw new Error('unreachable');
    expect(r.filled).toEqual(['params.ring.enabled']);
    expect(r.warnings.some((s) => s.includes('sun.luminosity'))).toBe(true);
    expect(host.world.height).toBe(6);
    expect(host.params.planet.obliquityDeg).toBe(12);
    expect(host.readOnly).toBe(false);
    expect(docs.state).toEqual({ name: 'in.world', dirty: false, readOnlyVersion: null });
  });

  it('a file that cannot be read is reported and the document stays as it was', async () => {
    const { host, docs, files } = setup();
    const before = host.world;
    files.disk.set('bad.world', strToU8('this is not a world'));
    files.nextOpen = 'bad.world';
    const r = await docs.open();
    expect(r).toMatchObject({ ok: false, cancelled: false, error: { code: 'not-a-world' } });
    files.nextOpen = null;
    expect(await docs.open()).toEqual({ ok: false, cancelled: true });
    expect(host.world).toBe(before);
    expect(host.replaced).toBe(0);
  });

  it('a newer file opens read-only: no save, no draft', async () => {
    const { host, docs, files, drafts } = setup();
    const raw = unzipSync(encodeWorld(createWorld({ height: 2 })));
    const m = JSON.parse(new TextDecoder().decode(raw['manifest.json']));
    Object.assign(m, { formatVersion: 2, minReaderVersion: 1 });
    files.disk.set('new.world', zipSync({ ...raw, 'manifest.json': strToU8(JSON.stringify(m)) }));
    files.nextOpen = 'new.world';
    const r = await docs.open();
    expect(r).toMatchObject({ ok: true, readOnlyVersion: 2 });
    expect(host.readOnly).toBe(true);
    docs.markDirty();
    expect(docs.state.dirty).toBe(false);
    expect(await docs.save()).toMatchObject({ ok: false, reason: 'read-only' });
    await docs.flushDraft();
    expect(await drafts.load()).toBeNull();
    expect(files.disk.has('new.world.world')).toBe(false);
  });

  it('the draft is written after the delay, not before, and restores the same world', async () => {
    const { host, docs, drafts } = setup(1000);
    paint(host);
    docs.markDirty();
    await vi.advanceTimersByTimeAsync(900);
    expect(await drafts.load()).toBeNull();
    await vi.advanceTimersByTimeAsync(200);
    const d = await drafts.load();
    expect(d).toMatchObject({ name: null, dirty: true });
    const hash = worldInputHash(host.world);

    const again = new Host(2);
    const docs2 = new DocumentManager(again, new MemoryFileStore(), drafts);
    expect(await docs2.restore()).toBe(true);
    expect(worldInputHash(again.world)).toBe(hash);
    expect(again.world.elevation[3]).toBe(1500);
    expect(docs2.state.dirty).toBe(true);
  });

  it('many edits write one draft; flushDraft writes a waiting one at once', async () => {
    const { host, docs, drafts } = setup(1000);
    const save = vi.spyOn(drafts, 'save');
    for (let k = 0; k < 20; k++) {
      docs.markDirty();
      await vi.advanceTimersByTimeAsync(100);
    }
    expect(save).toHaveBeenCalledTimes(0);
    paint(host);
    await docs.flushDraft();
    expect(save).toHaveBeenCalledTimes(1);
    expect((await drafts.load())!.bytes.length).toBeGreaterThan(0);
    await vi.advanceTimersByTimeAsync(5000);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('restore does nothing when the user already started something else, or the draft is broken', async () => {
    const { docs, drafts } = setup();
    await drafts.save({ bytes: encodeWorld(createWorld({ height: 2 })), name: null, dirty: false, savedAt: 1 });
    docs.newWorld();
    expect(await docs.restore()).toBe(false);
    await drafts.save({ bytes: strToU8('garbage'), name: null, dirty: false, savedAt: 1 });
    const fresh = new DocumentManager(new Host(), new MemoryFileStore(), drafts);
    expect(await fresh.restore()).toBe(false);
  });

  it('a file opened and then saved keeps its draft in step (name, clean)', async () => {
    const { host, docs, files, drafts } = setup();
    files.disk.set('w.world', encodeWorld(createWorld({ height: 2 })));
    files.nextOpen = 'w.world';
    await docs.open();
    await docs.flushDraft();
    expect(await drafts.load()).toMatchObject({ name: 'w.world', dirty: false });
    host.world.elevation[0] = 5;
    docs.markDirty();
    await docs.flushDraft();
    expect(await drafts.load()).toMatchObject({ name: 'w.world', dirty: true });
    await docs.save();
    await docs.flushDraft();
    expect(await drafts.load()).toMatchObject({ name: 'w.world', dirty: false });
  });

  it('a draft that cannot be written is reported, not thrown', async () => {
    const { docs, drafts } = setup(10);
    vi.spyOn(drafts, 'save').mockRejectedValue(new Error('quota exceeded'));
    docs.markDirty();
    await vi.advanceTimersByTimeAsync(50);
    expect(docs.draftError).toBe('quota exceeded');
  });

  it('after a save whose draft write fails no older draft is left to come back', async () => {
    const { docs, drafts, host } = setup(10);
    paint(host);
    docs.markDirty();
    await docs.flushDraft();
    vi.spyOn(drafts, 'save').mockRejectedValue(new Error('quota exceeded'));
    host.world.elevation[0] = 5;
    docs.markDirty();
    await docs.flushDraft();
    expect(await drafts.load()).toMatchObject({ dirty: true }); // unsaved work: the older draft is better than none
    await docs.save();
    await docs.flushDraft();
    expect(await drafts.load()).toBeNull();
  });
});

describe('model deviations through a saved world (recalibration)', () => {
  it('a world saved before a recalibration picks up the new default through open', async () => {
    const { docs, host, files } = setup();
    host.params.model.D = 0.9;
    await docs.save();
    const name = [...files.disk.keys()][0];
    const old = MODEL_DEFAULTS.B;
    MODEL_DEFAULTS.B = old + 0.5;
    try {
      files.nextOpen = name;
      const r = await docs.open();
      expect(r).toMatchObject({ ok: true, filled: [] });
      expect(host.params.model.B).toBe(old + 0.5);
      expect(host.params.model.D).toBe(0.9);
    } finally {
      MODEL_DEFAULTS.B = old;
    }
  });
});
