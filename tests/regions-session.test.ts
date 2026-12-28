// Region operations of the edit session (src/editor/session.ts): one undo journal for raster and table, ids that are
// never handed out twice (also across save and load), fill with the land lock, and the retired ids in the file.
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { EditSession } from '../src/editor/session';
import { fnv1a64 } from '../src/world/hash';
import { createWorld, decodeWorld, encodeWorld, type WorldDoc } from '../src/world';

const raster = (d: WorldDoc) => fnv1a64(new Uint8Array(d.regionMap.buffer, d.regionMap.byteOffset, d.regionMap.byteLength));
const table = (d: WorldDoc) => JSON.stringify([d.regions, d.retiredRegionIds ?? []]);

function landWorld(): WorldDoc {
  const d = createWorld({ height: 180 });
  // a continent west of 0° (all latitudes), sea east of it
  for (let k = 0; k < d.elevation.length; k++) if (k % d.width < d.width / 2) d.elevation[k] = 400;
  return d;
}

describe('region operations', () => {
  it('a region stroke paints, undo and redo restore raster and table', () => {
    const s = new EditSession(landWorld());
    const r = s.createRegion('Testland', '#257de0');
    expect(r).toMatchObject({ index: 1, id: 'testland' });
    const h0 = raster(s.doc);
    s.beginRegionStroke({ value: r.index, radiusKm: 500, landOnly: true });
    const rows = s.strokeTo(10, -40);
    s.strokeTo(10, 40); // over the sea: land only keeps it on the continent
    expect(s.endStroke()).toBe(true);
    expect(rows).not.toBeNull();
    const st = s.regionStats().get(1)!;
    expect(st.cells).toBeGreaterThan(0);
    expect(st.lonDeg).toBeLessThan(0);
    for (let k = 0; k < s.doc.regionMap.length; k++) if (s.doc.regionMap[k]) expect(s.doc.elevation[k]).toBeGreaterThan(0);
    const h1 = raster(s.doc);
    expect(s.undoStep()).toBe(true);
    expect(raster(s.doc)).toBe(h0);
    expect(s.redoStep()).toBe(true);
    expect(raster(s.doc)).toBe(h1);
  });

  it('undo of a delete restores cells, table and the free id', () => {
    const s = new EditSession(landWorld());
    const a = s.createRegion('Aldmark', '#257de0');
    s.createRegion('Brel', '#f47230');
    s.fillRegion(0, -90, a.index, true);
    const h = raster(s.doc), t = table(s.doc);
    expect(s.deleteRegion('aldmark')).not.toBeNull();
    expect(s.doc.regions.map((r) => r.id)).toEqual(['brel']);
    expect(s.doc.retiredRegionIds).toEqual(['aldmark']);
    expect(s.doc.regionMap.every((v) => v === 0)).toBe(true);
    expect(s.regionStats().size).toBe(0);
    s.undoStep();
    expect(raster(s.doc)).toBe(h);
    expect(table(s.doc)).toBe(t);
    expect(s.regionStats().get(a.index)!.cells).toBeGreaterThan(0);
    s.redoStep();
    expect(s.doc.regions.map((r) => r.id)).toEqual(['brel']);
  });

  it('ids are never handed out twice, also after save and load', () => {
    const s = new EditSession(landWorld());
    s.createRegion('Testland', '#257de0');
    s.deleteRegion('testland');
    const again = s.createRegion('Testland', '#257de0');
    expect(again.id).toBe('testland-2');
    s.deleteRegion('testland-2');
    const loaded = decodeWorld(encodeWorld(s.doc));
    expect(loaded.warnings).toEqual([]);
    expect(loaded.doc.retiredRegionIds).toEqual(['testland', 'testland-2']);
    const s2 = new EditSession(loaded.doc);
    expect(s2.createRegion('Testland', '#257de0').id).toBe('testland-3');
    // a rename keeps the id
    expect(s2.renameRegion('testland-3', 'Neuland')).toBe(true);
    expect(s2.doc.regions[0]).toMatchObject({ id: 'testland-3', name: 'Neuland' });
    s2.undoStep();
    expect(s2.doc.regions[0].name).toBe('Testland');
  });

  it('save and load keep table and raster', () => {
    const s = new EditSession(landWorld());
    const a = s.createRegion('Ödland', '#00b894');
    s.fillRegion(30, -10, a.index, true);
    s.recolorRegion(a.id, '#ec4647');
    const back = decodeWorld(encodeWorld(s.doc)).doc;
    expect(raster(back)).toBe(raster(s.doc));
    expect(table(back)).toBe(table(s.doc));
    expect(back.regions[0]).toMatchObject({ id: 'oedland', color: '#ec4647' });
  });

  it('undo of a create retires the id, redo takes it back', () => {
    const s = new EditSession(landWorld());
    s.createRegion('Testland', '#257de0');
    s.undoStep();
    expect(s.doc.regions).toEqual([]);
    expect(s.doc.retiredRegionIds).toEqual(['testland']);
    const s2 = new EditSession(decodeWorld(encodeWorld(s.doc)).doc);
    expect(s2.createRegion('Testland', '#257de0').id).toBe('testland-2');
    s.redoStep();
    expect(s.doc.regions.map((r) => r.id)).toEqual(['testland']);
    expect(s.doc.retiredRegionIds).toBeUndefined();
  });

  it('no sequence of undos frees an issued id', () => {
    const s = new EditSession(landWorld());
    s.createRegion('Testland', '#257de0');
    s.createRegion('Zweitland', '#f47230');
    s.undoStep();
    s.undoStep();
    expect(s.doc.retiredRegionIds).toEqual(['testland', 'zweitland']);
    expect(new EditSession(decodeWorld(encodeWorld(s.doc)).doc).createRegion('Zweitland', '#257de0').id).toBe('zweitland-2');
    const t = new EditSession(landWorld());
    t.createRegion('Y', '#257de0');
    t.deleteRegion('y');
    t.createRegion('X', '#257de0');
    t.undoStep();
    expect(t.doc.retiredRegionIds).toEqual(['y', 'x']);
    t.undoStep(); // undo of the delete: y is live again, x stays retired
    expect(t.doc.regions.map((r) => r.id)).toEqual(['y']);
    expect(t.doc.retiredRegionIds).toEqual(['x']);
    t.redoStep();
    t.redoStep();
    expect(t.doc.regions.map((r) => r.id)).toEqual(['x']);
    expect(t.doc.retiredRegionIds).toEqual(['y']);
  });

  it('a world without retired ids writes no key; encode refuses a retired live id', () => {
    const d = createWorld({ height: 90 });
    const world = JSON.parse(strFromU8(unzipSync(encodeWorld(d))['world.json']));
    expect('retiredRegionIds' in world).toBe(false);
    d.regions = [{ index: 1, id: 'aldmark', name: 'Aldmark', color: '#257de0' }];
    d.retiredRegionIds = ['aldmark'];
    expect(() => encodeWorld(d)).toThrow(/also the id/);
  });

  it('decode drops bad retired ids with a warning and keeps the good ones', () => {
    const d = createWorld({ height: 90 });
    d.regions = [{ index: 1, id: 'aldmark', name: 'Aldmark', color: '#257de0' }];
    const files = unzipSync(encodeWorld(d));
    const world = JSON.parse(strFromU8(files['world.json']));
    world.retiredRegionIds = ['brel', 'Not A Slug', 'aldmark', 'brel', 7, 'cor'];
    files['world.json'] = strToU8(JSON.stringify(world));
    const r = decodeWorld(zipSync(files));
    expect(r.doc.retiredRegionIds).toEqual(['brel', 'cor']);
    expect(r.warnings.some((w) => /retiredRegionIds: 4 entries dropped/.test(w))).toBe(true);
    world.retiredRegionIds = 'brel';
    files['world.json'] = strToU8(JSON.stringify(world));
    const r2 = decodeWorld(zipSync(files));
    expect(r2.doc.retiredRegionIds).toBeUndefined();
    expect(r2.warnings.some((w) => /not an array/.test(w))).toBe(true);
  });

  it('fill without the land lock spreads over the sea; erase fill clears a region', () => {
    const s = new EditSession(landWorld());
    const a = s.createRegion('Alles', '#257de0');
    const rows = s.fillRegion(0, 90, a.index, false);
    expect(rows).toEqual([0, 180]);
    expect(s.doc.regionMap.every((v) => v === a.index)).toBe(true);
    expect(s.fillRegion(0, 90, 0, true)).toEqual([0, 180]);
    expect(s.doc.regionMap.every((v) => v === 0)).toBe(true);
    expect(() => s.fillRegion(0, 0, 99, true)).toThrow(RangeError);
  });
});
