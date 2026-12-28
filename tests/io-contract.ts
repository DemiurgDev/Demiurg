// Contract suites for FileStore and DraftStore (src/io/types.ts). An adapter passes when its factory's stores satisfy
// every case. `prepare` puts a file into the store's reach and makes the next open() pick it (null = the user cancels);
// `prepareSaveAs` makes the next saveAs() accept (a name) or cancel (null).
import { describe, expect, it } from 'vitest';
import type { DraftStore, FileStore } from '../src/io';

export interface FileStoreHarness {
  store: FileStore;
  /** Makes `name` exist with `bytes` and the next open() choose it; null: the next open() is cancelled. */
  prepareOpen(name: string | null, bytes?: Uint8Array): void;
  /** The next saveAs() is cancelled (null) or accepted as the suggested name (undefined). */
  prepareSaveAs(pick: null | undefined): void;
  /** Bytes the adapter wrote under `name`, or undefined. */
  written(name: string): Uint8Array | undefined;
}

const bytes = (...v: number[]): Uint8Array => Uint8Array.from(v);

export function fileStoreContract(label: string, make: () => FileStoreHarness): void {
  describe(`FileStore contract: ${label}`, () => {
    it('open returns the chosen file name and its exact bytes', async () => {
      const h = make();
      h.prepareOpen('a.world', bytes(1, 2, 3, 255, 0));
      const f = await h.store.open();
      expect(f?.ref.name).toBe('a.world');
      expect([...f!.bytes]).toEqual([1, 2, 3, 255, 0]);
    });

    it('open resolves null (not an error) when the user cancels', async () => {
      const h = make();
      h.prepareOpen(null);
      expect(await h.store.open()).toBeNull();
    });

    it('the bytes of open are a copy the caller may change', async () => {
      const h = make();
      h.prepareOpen('a.world', bytes(9, 9));
      const f = await h.store.open();
      f!.bytes[0] = 0;
      h.prepareOpen('a.world');
      expect([...(await h.store.open())!.bytes]).toEqual([9, 9]);
    });

    it('saveAs writes the bytes under a name and returns a ref to it', async () => {
      const h = make();
      const ref = await h.store.saveAs('neu.world', bytes(5, 6, 7));
      expect(ref?.name).toBe('neu.world');
      expect([...h.written('neu.world')!]).toEqual([5, 6, 7]);
    });

    it('saveAs resolves null when the user cancels and writes nothing', async () => {
      const h = make();
      h.prepareSaveAs(null);
      expect(await h.store.saveAs('neu.world', bytes(1))).toBeNull();
      expect(h.written('neu.world')).toBeUndefined();
    });

    it('save overwrites the file of a ref and keeps its name', async () => {
      const h = make();
      const ref = (await h.store.saveAs('x.world', bytes(1)))!;
      const again = await h.store.save(ref, bytes(2, 2));
      expect(again?.name).toBe('x.world');
      expect([...h.written('x.world')!]).toEqual([2, 2]);
    });

    it('written bytes are a copy: changing the input afterwards does not change the file', async () => {
      const h = make();
      const b = bytes(1, 2, 3);
      await h.store.saveAs('c.world', b);
      b[0] = 99;
      expect(h.written('c.world')![0]).toBe(1);
    });

    it('a saved file can be opened again, byte for byte', async () => {
      const h = make();
      const data = Uint8Array.from({ length: 5000 }, (_, k) => (k * 31) % 256);
      await h.store.saveAs('r.world', data);
      h.prepareOpen('r.world', h.written('r.world'));
      expect([...(await h.store.open())!.bytes]).toEqual([...data]);
    });
  });
}

export function draftStoreContract(label: string, make: () => DraftStore): void {
  describe(`DraftStore contract: ${label}`, () => {
    const draft = (b: number[], name: string | null = 'a.world', dirty = true) => ({ bytes: Uint8Array.from(b), name, dirty, savedAt: 1234 });

    it('an empty store loads null', async () => {
      expect(await make().load()).toBeNull();
    });

    it('load returns what save stored; a second save replaces the first', async () => {
      const s = make();
      await s.save(draft([1, 2, 3]));
      const a = await s.load();
      expect([...a!.bytes]).toEqual([1, 2, 3]);
      expect([a!.name, a!.dirty, a!.savedAt]).toEqual(['a.world', true, 1234]);
      await s.save(draft([4], null, false));
      const b = await s.load();
      expect([[...b!.bytes], b!.name, b!.dirty]).toEqual([[4], null, false]);
    });

    it('clear empties the slot, also when it is already empty', async () => {
      const s = make();
      await s.clear();
      await s.save(draft([1]));
      await s.clear();
      expect(await s.load()).toBeNull();
    });

    it("the adapter's file ref comes back as stored (plain data), and a draft without one has none", async () => {
      const s = make();
      await s.save({ ...draft([1]), ref: { name: 'a.world', path: 'C:/x/a.world' } as never });
      expect((await s.load())!.ref).toEqual({ name: 'a.world', path: 'C:/x/a.world' });
      await s.save(draft([2]));
      expect((await s.load())!.ref).toBeUndefined();
    });

    it('the stored bytes are a copy', async () => {
      const s = make();
      const d = draft([1, 2]);
      await s.save(d);
      d.bytes[0] = 77;
      expect((await s.load())!.bytes[0]).toBe(1);
    });
  });
}
