// The desktop shell's file logic (electron/host.ts, electron/files.ts) under the ElectronFileStore adapter
// (src/io/electron.ts), on a real temp folder with scripted dialogs: the M8 FileStore contract, temp-plus-rename,
// granted paths only, command-line files. The IPC transport itself is covered by scripts/app-smoke.mjs.
import { afterAll, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DocumentManager, ElectronFileStore, MemoryDraftStore, NOT_GRANTED, type DesktopBridge, type DocHost } from '../src/io';
import { createWorld, encodeWorld, type WorldDoc } from '../src/world';
import { earthPreset, type Params } from '../src/model/params';
import { createHost, NOT_GRANTED as HOST_NOT_GRANTED, type Host } from '../electron/host';
import { withWorldExt, worldFileArg, writeFileAtomic } from '../electron/files';
import { createRecent, RECENT_MAX } from '../electron/recent';
import { fileStoreContract } from './io-contract';

const base = mkdtempSync(join(tmpdir(), 'demiurg-host-'));
afterAll(() => rmSync(base, { recursive: true, force: true }));
let n = 0;

function setup() {
  const dir = join(base, `d${++n}`);
  mkdirSync(dir);
  let nextOpen: string | null = null;
  let nextSaveAs: string | null | undefined = undefined;
  const dialogs = { asked: 0, suggested: [] as string[] };
  const host: Host = createHost({
    async open() {
      const p = nextOpen;
      nextOpen = null;
      return p;
    },
    async saveAs(suggested) {
      dialogs.asked++;
      dialogs.suggested.push(suggested);
      const p = nextSaveAs === undefined ? join(dir, suggested) : nextSaveAs;
      nextSaveAs = undefined;
      return p;
    },
  });
  let pendingCb: (() => void) | null = null;
  const bridge: DesktopBridge = { ...host, onPending: (cb) => void (pendingCb = cb) };
  const store = new ElectronFileStore(bridge);
  return {
    dir, host, store, dialogs,
    pending: () => pendingCb?.(),
    prepareOpen(name: string | null, bytes?: Uint8Array) {
      if (name === null) return void (nextOpen = null);
      if (bytes) writeFileSync(join(dir, name), bytes);
      nextOpen = join(dir, name);
    },
    prepareSaveAs(pick: string | null | undefined) {
      nextSaveAs = pick;
    },
    written(name: string) {
      const p = join(dir, name);
      return existsSync(p) ? new Uint8Array(readFileSync(p)) : undefined;
    },
  };
}

fileStoreContract('Electron (host on a temp folder)', setup);

describe('Electron shell file logic', () => {
  it('save writes in place and leaves no temp file', async () => {
    const h = setup();
    h.prepareOpen('a.world', Uint8Array.from([1, 2, 3]));
    const f = (await h.store.open())!;
    expect((f.ref as { path?: string }).path).toBe(join(h.dir, 'a.world'));
    await h.store.save(f.ref, Uint8Array.from([7, 7, 7, 7]));
    expect([...h.written('a.world')!]).toEqual([7, 7, 7, 7]);
    expect(readdirSync(h.dir)).toEqual(['a.world']);
  });

  it('the host refuses a path it did not hand out; the adapter then asks with that path preselected', async () => {
    const h = setup();
    const other = join(h.dir, 'other.world');
    writeFileSync(other, Uint8Array.from([5]));
    expect(HOST_NOT_GRANTED).toBe(NOT_GRANTED);
    await expect(h.host.save(other, Uint8Array.from([9]))).rejects.toThrow(new RegExp(`^${NOT_GRANTED}`));
    await expect(h.host.save(join(h.dir, 'x.world'), Uint8Array.from([1]))).rejects.toThrow(new RegExp(`^${NOT_GRANTED}`));
    h.prepareSaveAs(null);
    expect(await h.store.save({ name: 'other.world', path: other } as never, Uint8Array.from([9]))).toBeNull();
    expect(h.dialogs.suggested).toEqual([other]);
    expect([...readFileSync(other)]).toEqual([5]);
    expect(readdirSync(h.dir)).toEqual(['other.world']);
  });

  it('a draft keeps the path: after a restart Speichern asks once with the file preselected, then saves in place', async () => {
    class Doc implements DocHost {
      world: WorldDoc = createWorld({ height: 4 });
      params: Params = earthPreset();
      replace(doc: WorldDoc, params: Params): void {
        this.world = doc;
        this.params = params;
      }
      syncParams(): void {
        this.world.params = JSON.parse(JSON.stringify(this.params));
      }
    }
    const drafts = new MemoryDraftStore();
    const run1 = setup();
    run1.prepareOpen('w.world', encodeWorld(createWorld({ height: 4 })));
    const d1 = new DocumentManager(new Doc(), run1.store, drafts, { draftDelayMs: 1 });
    expect((await d1.open()).ok).toBe(true);
    d1.markDirty();
    await d1.flushDraft();
    const path = join(run1.dir, 'w.world');
    expect((await drafts.load())?.ref).toEqual({ name: 'w.world', path });
    // restart: a new host (no grants), the same draft
    const run2 = setup();
    run2.prepareSaveAs(path);
    const d2 = new DocumentManager(new Doc(), run2.store, drafts);
    expect(await d2.peekDraft()).toEqual({ name: 'w.world', dirty: true });
    expect(await d2.restore()).toBe(true);
    expect(await d2.save()).toMatchObject({ ok: true, name: 'w.world' });
    expect(run2.dialogs.suggested).toEqual([path]);
    expect(await d2.save()).toMatchObject({ ok: true });
    expect(run2.dialogs.asked).toBe(1);
    expect(readdirSync(run1.dir)).toEqual(['w.world']);
  });

  it('a ref without a path (restored draft) asks like saveAs; cancelling resolves null', async () => {
    const h = setup();
    expect(await h.store.save({ name: 'draft.world' }, Uint8Array.from([4]))).toMatchObject({ name: 'draft.world' });
    expect(h.dialogs.asked).toBe(1);
    expect([...h.written('draft.world')!]).toEqual([4]);
    h.prepareSaveAs(null);
    expect(await h.store.save({ name: 'draft.world' }, Uint8Array.from([5]))).toBeNull();
    expect([...h.written('draft.world')!]).toEqual([4]);
  });

  it('saveAs adds .world to a name without extension and grants the path', async () => {
    const h = setup();
    h.prepareSaveAs(join(h.dir, 'Planet'));
    const ref = (await h.store.saveAs('x.world', Uint8Array.from([1])))!;
    expect(ref.name).toBe('Planet.world');
    expect(await h.store.save(ref, Uint8Array.from([2]))).toMatchObject({ name: 'Planet.world' });
    expect([...h.written('Planet.world')!]).toEqual([2]);
  });

  it('a failed rename removes the temp file and keeps the target', async () => {
    const h = setup();
    const target = join(h.dir, 'dir.world');
    mkdirSync(target);
    writeFileSync(join(target, 'keep'), 'x');
    await expect(writeFileAtomic(target, Uint8Array.from([1, 2]))).rejects.toThrow();
    expect(readdirSync(h.dir)).toEqual(['dir.world']);
    expect(readdirSync(target)).toEqual(['keep']);
  });

  it('a queued command-line file is granted, taken once, and announced to the page', async () => {
    const h = setup();
    writeFileSync(join(h.dir, 'arg.world'), Uint8Array.from([3, 1]));
    let heard = 0;
    h.store.listen(() => heard++);
    h.host.queue(join(h.dir, 'arg.world'));
    h.pending();
    expect(heard).toBe(1);
    const f = (await h.store.take())!;
    expect([f.ref.name, [...f.bytes]]).toEqual(['arg.world', [3, 1]]);
    expect(await h.store.take()).toBeNull();
    await h.store.save(f.ref, Uint8Array.from([8]));
    expect([...h.written('arg.world')!]).toEqual([8]);
  });

  it('a missing command-line file rejects with the system message, without the IPC prefix', async () => {
    const h = setup();
    h.host.queue(join(h.dir, 'gone.world'));
    const bridge: DesktopBridge = {
      ...h.host,
      onPending: () => {},
      takePending: () => h.host.takePending().catch((e: Error) => Promise.reject(new Error(`Error invoking remote method 'demiurg:take-pending': Error: ${e.message}`))),
    };
    await expect(new ElectronFileStore(bridge).take()).rejects.toThrow(/^ENOENT/);
  });

  it('worldFileArg picks the last .world argument and skips flags', () => {
    const cwd = join(base, 'cwd');
    expect(worldFileArg(['electron.exe', 'main.cjs', '--user-data-dir=x', 'a.world'], cwd)).toBe(join(cwd, 'a.world'));
    expect(worldFileArg(['demiurg.exe', 'A.WORLD', '--flag'], cwd)).toBe(join(cwd, 'A.WORLD'));
    expect(worldFileArg(['demiurg.exe', '--x.world'], cwd)).toBeNull();
    expect(worldFileArg(['a.world'], cwd)).toBeNull();
    expect(withWorldExt('x')).toBe('x.world');
    expect(withWorldExt('x.zip')).toBe('x.zip');
  });
});

describe('recent files (electron/recent.ts and host.ts)', () => {
  const listed = async (h: Host) => (await h.recent()).files.map((f) => f.name);
  /** A host whose list is kept in `<dir>/list.json`, and a dialog that opens whatever `next` names. */
  function recentSetup(dir = join(base, `r${++n}`)) {
    mkdirSync(dir, { recursive: true });
    const file = join(dir, 'list.json');
    let next: string | null = null;
    const host = createHost({ open: async () => next, saveAs: async () => next }, createRecent(file));
    return {
      dir, file, host,
      async open(name: string) {
        if (!existsSync(join(dir, name))) writeFileSync(join(dir, name), name);
        next = join(dir, name);
        const f = (await host.open())!;
        await host.remember(f.path);
        return f;
      },
    };
  }

  it('keeps the last 8 paths, newest first, each once, and nothing else; a new run reads them', async () => {
    const a = recentSetup();
    const names = Array.from({ length: RECENT_MAX + 2 }, (_, k) => `w${k}.world`);
    for (const x of names) await a.open(x);
    await a.open('w5.world');
    const want = ['w5', 'w9', 'w8', 'w7', 'w6', 'w4', 'w3', 'w2'].map((x) => `${x}.world`);
    expect(await listed(a.host)).toEqual(want);
    expect(JSON.parse(readFileSync(a.file, 'utf8'))).toEqual(want.map((x) => join(a.dir, x)));
    expect(await listed(recentSetup(a.dir).host)).toEqual(want);
  });

  it('after a restart a listed file opens and saves in place; any other path is refused', async () => {
    const a = recentSetup();
    await a.open('one.world');
    const b = recentSetup(a.dir);
    const path = join(a.dir, 'one.world'), other = join(a.dir, 'other.world');
    writeFileSync(other, 'secret');
    await expect(b.host.openRecent(other)).rejects.toThrow(new RegExp(`^${NOT_GRANTED}`));
    await expect(b.host.remember(other)).rejects.toThrow(new RegExp(`^${NOT_GRANTED}`));
    await expect(b.host.save(path, Uint8Array.from([1]))).rejects.toThrow(new RegExp(`^${NOT_GRANTED}`));
    const f = (await b.host.openRecent(path))!;
    expect([f.name, Buffer.from(f.bytes).toString()]).toEqual(['one.world', 'one.world']);
    await b.host.save(path, Uint8Array.from([50]));
    expect([...readFileSync(path)]).toEqual([50]);
  });

  it('a file that is gone is dropped, named once', async () => {
    const a = recentSetup();
    await a.open('keep.world');
    await a.open('lose.world');
    await a.open('late.world');
    rmSync(join(a.dir, 'lose.world'));
    const r = await a.host.recent();
    expect([r.files.map((f) => f.name), r.dropped.map((f) => f.name)]).toEqual([['late.world', 'keep.world'], ['lose.world']]);
    expect((await a.host.recent()).dropped).toEqual([]);
    rmSync(join(a.dir, 'late.world')); // deleted between listing and the click
    expect(await a.host.openRecent(join(a.dir, 'late.world'))).toBeNull();
    expect(await listed(a.host)).toEqual(['keep.world']);
  });

  it.runIf(process.platform === 'win32')('a file on a drive that is not there stays listed', async () => {
    const drive = [...'ZYXWVUTSRQ'].find((d) => !existsSync(`${d}:\\`))!;
    const stick = `${drive}:\\Welten\\stick.world`;
    const list = createRecent(null);
    await list.add(stick);
    const host = createHost({ open: async () => null, saveAs: async () => null }, list);
    await expect(host.openRecent(stick)).rejects.toThrow(/ENOENT/);
    const r = await host.recent();
    expect([r.files.map((f) => f.path), r.dropped]).toEqual([[stick], []]);
  });

  it('"Liste leeren" empties it; a broken list file counts as empty', async () => {
    const a = recentSetup();
    await a.open('x.world');
    await a.host.clearRecent();
    expect(await listed(a.host)).toEqual([]);
    expect(JSON.parse(readFileSync(a.file, 'utf8'))).toEqual([]);
    writeFileSync(a.file, '{ not json');
    expect(await listed(recentSetup(a.dir).host)).toEqual([]);
  });

  it('the document manager lists what was opened or saved, not what failed to open', async () => {
    const dir = join(base, `r${++n}`);
    mkdirSync(dir);
    const file = join(dir, 'w.world'), junk = join(dir, 'junk.world'), saved = join(dir, 'new.world');
    writeFileSync(file, encodeWorld(createWorld({ height: 4 })));
    writeFileSync(junk, 'not a world');
    let next = junk;
    const host = createHost({ open: async () => next, saveAs: async () => saved }, createRecent(null));
    const store = new ElectronFileStore({ ...host, onPending: () => {} });
    const doc = { world: createWorld({ height: 4 }), params: earthPreset(), replace() {}, syncParams() {} };
    const docs = new DocumentManager(doc, store, new MemoryDraftStore());
    expect((await docs.open()).ok).toBe(false);
    expect(await listed(host)).toEqual([]);
    docs.newWorld();
    expect((await docs.save()).ok).toBe(true);
    next = file;
    expect((await docs.open()).ok).toBe(true);
    expect(await listed(host)).toEqual(['w.world', 'new.world']);
  });
});
