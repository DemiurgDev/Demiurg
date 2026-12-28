// Obsidian plugin (M13) against the in-repo stub of `obsidian` (tests/stubs/obsidian.ts): the globe view loads the
// world from a fake vault, reloads on a vault modify event and on an mtime change the vault does not report, shows
// a message for a world written by a newer Demiurg (and for no world at all) without throwing, and disposes the
// viewer on close. The viewer is a fake: no WebGL in Node.
import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App, Setting, WorkspaceLeaf, setLanguage, type Plugin, type PluginSettingTab } from './stubs/obsidian';
import { SAVE_DELAY_MS } from '../plugin/settings';
import DemiurgPlugin from '../plugin/main';
import { GlobeView, POLL_MS, VIEW_TYPE_GLOBE, type ViewerLike } from '../plugin/view';
import { REGION_TINT, resolveWorldPath, worldImage } from '../plugin/world';
import { getLang, setLang } from '../src/i18n/t';
import { createWorld, encodeWorld, type WorldDoc } from '../src/world';
import { FakeViewer } from './stubs/fake-viewer';

/** A small world with three regions on land. */
function threeRegionWorld(seaLevelM = 0): WorldDoc {
  const doc = createWorld({ height: 8, fill: -3000, seaLevelM });
  const w = doc.width;
  for (let j = 2; j < 6; j++) for (let i = 2; i < 14; i++) {
    doc.elevation[j * w + i] = 400;
    doc.regionMap[j * w + i] = i < 6 ? 1 : i < 10 ? 2 : 3;
  }
  doc.regions = [
    { index: 1, id: 'nordbund', name: 'Nordbund', color: '#257de0' },
    { index: 2, id: 'mittelreich', name: 'Mittelreich', color: '#f47230' },
    { index: 3, id: 'ostmark', name: 'Ostmark', color: '#00b894' },
  ];
  return doc;
}

/** Re-zips a world with an edited manifest. */
function withManifest(bytes: Uint8Array, patch: Record<string, unknown>): Uint8Array {
  const raw = unzipSync(bytes);
  const z: Zippable = {};
  for (const [n, b] of Object.entries(raw)) z[n] = n === 'manifest.json' ? strToU8(JSON.stringify({ ...JSON.parse(strFromU8(b)), ...patch })) : b;
  return zipSync(z);
}

async function openView(app: App, worldPath = '') {
  const viewers: FakeViewer[] = [];
  const leaf = new WorkspaceLeaf(app);
  const view = new GlobeView(leaf as never, { worldPath: () => worldPath, createViewer: () => { const v = new FakeViewer(); viewers.push(v); return v; } });
  await leaf.open(view as never);
  return { leaf, view, viewers };
}

beforeEach(() => {
  vi.useFakeTimers();
  setLang('de');
});
afterEach(() => {
  vi.useRealTimers();
  setLanguage('en');
});

describe('plugin: world path', () => {
  it('uses the setting when given, else the first .world file in path order', () => {
    const files = [{ path: 'b/Zwei.world', extension: 'world' }, { path: 'a/Eins.world', extension: 'world' }, { path: 'a/Notiz.md', extension: 'md' }];
    expect(resolveWorldPath('', files)).toBe('a/Eins.world');
    expect(resolveWorldPath(' /b/Zwei.world ', files)).toBe('b/Zwei.world');
    expect(resolveWorldPath('./b/Zwei.world', files)).toBe('b/Zwei.world');
    expect(resolveWorldPath('b\\Zwei.world', files)).toBe('b/Zwei.world');
    expect(resolveWorldPath('', files.slice(2))).toBeNull();
  });
});

describe('plugin: globe view', () => {
  it('loads the world from the vault and paints terrain with regions', async () => {
    const app = new App();
    app.vault.write('Welten/Beispiel.world', encodeWorld(threeRegionWorld()));
    const { view, viewers } = await openView(app);
    expect(view.getViewType()).toBe(VIEW_TYPE_GLOBE);
    expect(view.status).toBe('ok');
    expect(view.doc?.regions.map((r) => r.id)).toEqual(['nordbund', 'mittelreich', 'ostmark']);
    expect(viewers).toHaveLength(1);
    expect(viewers[0].mounted).toBe(1);
    const img = viewers[0].textures.at(-1)!;
    expect([img.width, img.height]).toEqual([16, 8]);
    // a region cell carries the tint of its colour: compare with the same world without regions
    const plain = threeRegionWorld();
    plain.regionMap.fill(0);
    const base = worldImage(plain, 4096);
    const q = 4 * (3 * 16 + 7); // inside region 2 (orange), not on a border
    const orange = [0xf4, 0x72, 0x30];
    for (let c = 0; c < 3; c++) expect(img.data[q + c]).toBe(Math.round(base.data[q + c] + REGION_TINT * (orange[c] - base.data[q + c])));
    expect(view.message).toBe('');
  });

  it('reloads on a vault modify event of the world file, not of other files', async () => {
    const app = new App();
    app.vault.write('Beispiel.world', encodeWorld(threeRegionWorld()));
    app.vault.write('Notiz.md', strToU8('# Notiz'));
    const { view, viewers } = await openView(app);
    expect(view.loads).toBe(1);
    app.vault.write('Notiz.md', strToU8('# Notiz 2'));
    await vi.advanceTimersByTimeAsync(0);
    expect(view.loads).toBe(1);
    app.vault.write('Beispiel.world', encodeWorld(threeRegionWorld(500))); // sea rises over the land
    await vi.advanceTimersByTimeAsync(0);
    expect(view.loads).toBe(2);
    expect(view.doc?.seaLevelM).toBe(500);
    expect(viewers).toHaveLength(1); // the same viewer, a new texture
    expect(viewers[0].textures).toHaveLength(2);
  });

  it('reloads when the mtime poll sees a change the vault did not report', async () => {
    const app = new App();
    app.vault.write('Beispiel.world', encodeWorld(threeRegionWorld()));
    const { view } = await openView(app);
    await vi.advanceTimersByTimeAsync(POLL_MS * 2);
    expect(view.loads).toBe(1); // unchanged file: the poll does not read it
    app.vault.write('Beispiel.world', encodeWorld(threeRegionWorld(500)), { silent: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(view.loads).toBe(1);
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(view.loads).toBe(2);
    expect(view.doc?.seaLevelM).toBe(500);
  });

  it('the poll also picks up a world that appears after the view opened', async () => {
    const app = new App();
    const { view, viewers } = await openView(app);
    expect(view.status).toBe('empty');
    expect(view.message).toMatch(/Keine \.world-Datei/);
    expect(viewers).toHaveLength(0);
    app.vault.write('Neu.world', encodeWorld(threeRegionWorld()));
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(view.status).toBe('ok');
    expect(viewers).toHaveLength(1);
  });

  it('a world from a newer format version shows a message and does not crash', async () => {
    const app = new App();
    app.vault.write('Zukunft.world', withManifest(encodeWorld(threeRegionWorld()), { formatVersion: 2, minReaderVersion: 2 }));
    const { view, viewers } = await openView(app);
    expect(view.status).toBe('too-new');
    expect(view.message).toMatch(/neueren Demiurg-Version.*Formatversion 1/);
    expect(viewers).toHaveLength(0);
    setLang('en');
    await view.reload();
    expect(view.message).toMatch(/newer version of Demiurg/);
  });

  it('a newer world that this reader may still read is shown, with a note', async () => {
    const app = new App();
    app.vault.write('Neuer.world', withManifest(encodeWorld(threeRegionWorld()), { formatVersion: 2, minReaderVersion: 1 }));
    const { view, viewers } = await openView(app);
    expect(view.status).toBe('ok');
    expect(viewers[0].textures).toHaveLength(1);
    expect(view.message).toMatch(/Formatversion 2/);
  });

  it('a damaged file shows a message; a globe already shown stays', async () => {
    const app = new App();
    app.vault.write('Beispiel.world', encodeWorld(threeRegionWorld()));
    const { view, viewers } = await openView(app);
    app.vault.write('Beispiel.world', strToU8('kein zip'));
    await vi.advanceTimersByTimeAsync(0);
    expect(view.status).toBe('error');
    expect(view.message).toMatch(/ist keine Demiurg-Welt/);
    expect(viewers[0].textures).toHaveLength(1);
    expect(viewers[0].disposed).toBe(0);
    const bad = encodeWorld(threeRegionWorld());
    bad[bad.length - 30] ^= 0xff; // damage the zip directory
    app.vault.write('Beispiel.world', bad);
    await vi.advanceTimersByTimeAsync(0);
    expect(view.status).toBe('error');
    expect(view.message).not.toMatch(/[a-z]+ is |file|entry/); // no English detail in the German leaf
  });

  it('a read that fails is retried only when the file changes again', async () => {
    const app = new App();
    app.vault.write('Beispiel.world', encodeWorld(threeRegionWorld()));
    const { view } = await openView(app);
    const read = app.vault.readBinary.bind(app.vault);
    let attempts = 0;
    app.vault.readBinary = async () => { attempts++; throw new Error('EBUSY: resource busy'); };
    app.vault.write('Beispiel.world', encodeWorld(threeRegionWorld(500)), { silent: true });
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(view.status).toBe('error');
    expect(view.message).toMatch(/EBUSY/);
    expect(attempts).toBe(1);
    await vi.advanceTimersByTimeAsync(POLL_MS * 5);
    expect(attempts).toBe(1); // the unchanged file is not read again on every poll
    expect(view.loads).toBe(1);
    app.vault.readBinary = read;
    app.vault.write('Beispiel.world', encodeWorld(threeRegionWorld(500)), { silent: true });
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(view.status).toBe('ok');
    expect(view.loads).toBe(2);
  });

  it('a configured path that does not exist says so', async () => {
    const app = new App();
    app.vault.write('Beispiel.world', encodeWorld(threeRegionWorld()));
    const { view } = await openView(app, 'Fehlt.world');
    expect(view.status).toBe('missing');
    expect(view.message).toMatch(/Fehlt\.world/);
  });

  it('disposes the viewer on close and stops listening and polling', async () => {
    const app = new App();
    app.vault.write('Beispiel.world', encodeWorld(threeRegionWorld()));
    const { leaf, view, viewers } = await openView(app);
    expect(app.vault.listenerCount).toBe(1);
    await leaf.detach();
    expect(viewers[0].disposed).toBe(1);
    expect(app.vault.listenerCount).toBe(0);
    app.vault.write('Beispiel.world', encodeWorld(threeRegionWorld(500)), { silent: true });
    await vi.advanceTimersByTimeAsync(POLL_MS * 3);
    expect(view.loads).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('plugin: main', () => {
  it('registers the view, ribbon icon, command and settings, in the language of Obsidian', async () => {
    const app = new App();
    setLanguage('de');
    const p = new DemiurgPlugin(app as never, {} as never);
    const stub = p as unknown as Plugin;
    stub.data = { worldPath: 'Welten/B.world' };
    await p.onload();
    expect(getLang()).toBe('de');
    expect([...stub.views.keys()]).toEqual([VIEW_TYPE_GLOBE]);
    expect(stub.ribbon.map((r) => r.icon)).toEqual(['globe']);
    expect(stub.commands.map((c) => [c.id, c.name])).toEqual([['open-globe', 'Globus öffnen']]);
    expect(stub.settingTabs).toHaveLength(1);
    expect(p.settings.worldPath).toBe('Welten/B.world');
    setLanguage('fr');
    await new DemiurgPlugin(app as never, {} as never).onload();
    expect(getLang()).toBe('en');
  });

  it('a changed world path is saved and reloads the open globe view', async () => {
    const app = new App();
    app.vault.write('A.world', encodeWorld(threeRegionWorld()));
    app.vault.write('B.world', encodeWorld(threeRegionWorld(500)));
    const p = new DemiurgPlugin(app as never, {} as never);
    const stub = p as unknown as Plugin;
    await p.onload();
    const leaf = new WorkspaceLeaf(app);
    const view = stub.views.get(VIEW_TYPE_GLOBE)!(leaf) as unknown as GlobeView;
    (view as unknown as { opts: { createViewer: () => ViewerLike } }).opts.createViewer = () => new FakeViewer();
    await leaf.open(view as never);
    expect(view.doc?.seaLevelM).toBe(0); // auto-detect: A.world
    p.settings.worldPath = 'B.world';
    await p.saveSettings();
    expect(stub.data).toMatchObject({ worldPath: 'B.world' });
    expect(view.doc?.seaLevelM).toBe(500);
    await leaf.detach();
  });
});

describe('plugin: robustness of the poll and the settings tab', () => {
  it('a configured path the vault does not list is not reloaded on every poll, even if the disk finds it', async () => {
    const app = new App();
    app.vault.write('Welten/Beispiel.world', encodeWorld(threeRegionWorld()));
    const stat = app.vault.adapter.stat;
    app.vault.adapter.stat = (p: string) => stat(p === 'welten/beispiel.world' ? 'Welten/Beispiel.world' : p); // case-insensitive disk
    const { view } = await openView(app, 'welten/beispiel.world');
    expect(view.status).toBe('missing');
    const spy = vi.spyOn(view, 'reload');
    await vi.advanceTimersByTimeAsync(POLL_MS * 5);
    expect(spy).not.toHaveBeenCalled();
  });

  it('a stat that throws during the poll is dropped; the globe stays', async () => {
    const app = new App();
    app.vault.write('Beispiel.world', encodeWorld(threeRegionWorld()));
    const { view } = await openView(app);
    app.vault.adapter.stat = async () => { throw new Error('EPERM stat'); };
    await vi.advanceTimersByTimeAsync(POLL_MS * 3); // an unhandled rejection would fail this test
    expect(view.status).toBe('ok');
  });

  it('typing a path reaches the globe only after the pause, once; closing the tab applies at once', async () => {
    const app = new App();
    app.vault.write('A.world', encodeWorld(threeRegionWorld()));
    app.vault.write('Welten/B.world', encodeWorld(threeRegionWorld(500)));
    const p = new DemiurgPlugin(app as never, {} as never);
    const stub = p as unknown as Plugin;
    await p.onload();
    const leaf = new WorkspaceLeaf(app);
    const view = stub.views.get(VIEW_TYPE_GLOBE)!(leaf) as unknown as GlobeView;
    (view as unknown as { opts: { createViewer: () => ViewerLike } }).opts.createViewer = () => new FakeViewer();
    await leaf.open(view as never);
    const tab = stub.settingTabs[0] as PluginSettingTab & { display(): void; hide(): void };
    Setting.all.length = 0;
    tab.display();
    expect(Setting.all[0].desc).toMatch(/A\.world/); // names the auto-detected world
    const field = Setting.all[0].texts[0];
    const statuses: string[] = [];
    const typed = ['W', 'We', 'Welt', 'Welten/', 'Welten/B', 'Welten/B.w', 'Welten/B.wor', 'Welten/B.world'];
    for (const v of typed) {
      field.type(v);
      await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS - 200); // faster than the pause; polls run meanwhile
      statuses.push(view.status);
    }
    expect((SAVE_DELAY_MS - 200) * typed.length).toBeGreaterThan(POLL_MS); // at least one poll saw a partial path
    expect(statuses).toEqual(typed.map(() => 'ok'));
    expect(view.doc?.seaLevelM).toBe(0); // still A.world
    expect(stub.data).toBeNull();
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);
    expect(stub.data).toMatchObject({ worldPath: 'Welten/B.world' });
    expect(view.doc?.seaLevelM).toBe(500);
    field.type('A.world');
    tab.hide();
    await vi.advanceTimersByTimeAsync(0);
    expect(stub.data).toMatchObject({ worldPath: 'A.world' });
    tab.hide(); // nothing pending: no second save
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);
    expect(view.doc?.seaLevelM).toBe(0);
    await leaf.detach();
  });
});
