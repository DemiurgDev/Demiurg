// Obsidian plugin note links (M14) against the in-repo stub of `obsidian`: which region a note claims
// (resolveRegion: frontmatter wins, name fallback ignores case, two claimants give the first plus a warning), follow
// mode on `file-open`, a click on a region (linked: its file opens, never through openLinkText, which creates
// missing notes; unlinked: a notice, no file until
// `Notiz anlegen`), the protocol handler and the link settings. The viewer is a fake: no WebGL in Node.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App, Notice, Setting, WorkspaceLeaf, setLanguage, type FakeEl, type Plugin, type PluginSettingTab, type TFile } from './stubs/obsidian';
import { FakeViewer } from './stubs/fake-viewer';
import DemiurgPlugin, { PROTOCOL_ACTION } from '../plugin/main';
import { DEFAULT_SETTINGS, SAVE_DELAY_MS, parseSettings } from '../plugin/settings';
import { GlobeView, type LinkSettings } from '../plugin/view';
import { newNotePath, newNoteText, noteForRegion, regionAt, regionByKey, resolveRegion, type NoteRef } from '../plugin/links';
import { setLang } from '../src/i18n/t';
import { colLon, makeGrid, regionStats, rowLat } from '../src/map';
import { createWorld, encodeWorld, type Region, type WorldDoc } from '../src/world';

const REGIONS: Region[] = [
  { index: 1, id: 'aldmark', name: 'Aldmark', color: '#257de0' },
  { index: 2, id: 'nordbund-2', name: 'Nordbund', color: '#f47230' },
  { index: 3, id: 'nordbund-3', name: 'Nordbund', color: '#00b894' },
  { index: 4, id: 'ostmark', name: 'Ostmark', color: '#aa66cc' },
];

/** 16×8 world: Aldmark at columns 2–5, the two Nordbunds at 6–9 and 10–11, Ostmark at 12–13 (rows 2–5); sea elsewhere. */
function world(): WorldDoc {
  const doc = createWorld({ height: 8, fill: -3000, seaLevelM: 0 });
  const w = doc.width;
  for (let j = 2; j < 6; j++) for (let i = 2; i < 14; i++) {
    doc.elevation[j * w + i] = 400;
    doc.regionMap[j * w + i] = i < 6 ? 1 : i < 10 ? 2 : i < 12 ? 3 : 4;
  }
  doc.regions = REGIONS.map((r) => ({ ...r }));
  return doc;
}
const grid = makeGrid(16, 8);
/** Centre of cell (i, j) of the test world. */
const at = (i: number, j: number) => ({ latDeg: rowLat(grid, j), lonDeg: colLon(grid, i) });
const stat = (index: number) => regionStats(grid, world().regionMap).get(index)!;
const md = (s: string) => new TextEncoder().encode(s);

beforeEach(() => {
  vi.useFakeTimers();
  setLang('de');
  setLanguage('de'); // Obsidian's language: the plugin's onload follows it
  Notice.all.length = 0;
});
afterEach(() => {
  vi.useRealTimers();
  setLanguage('en');
});

describe('links: resolveRegion', () => {
  const note = (basename: string, frontmatter?: Record<string, unknown>): NoteRef => ({ path: `Länder/${basename}.md`, basename, frontmatter });
  const cases: [string, NoteRef, string, string | null, 'property' | 'name' | null, RegExp | null][] = [
    ['frontmatter id wins over the basename', note('Ostmark', { 'demiurg-region': 'aldmark' }), 'demiurg-region', 'aldmark', 'property', null],
    ['frontmatter by name, case and spaces ignored', note('X', { 'demiurg-region': ' ALDMARK ' }), 'demiurg-region', 'aldmark', 'property', null],
    ['frontmatter one-element list', note('X', { 'demiurg-region': ['ostmark'] }), 'demiurg-region', 'ostmark', 'property', null],
    ['frontmatter naming no region is a miss, the basename is not consulted', note('Ostmark', { 'demiurg-region': 'atlantis' }), 'demiurg-region', null, null, /atlantis.*kein Land/],
    ['an empty property counts as unset', note('Ostmark', { 'demiurg-region': null }), 'demiurg-region', 'ostmark', 'name', null],
    ['an empty string property counts as unset', note('Ostmark', { 'demiurg-region': '  ' }), 'demiurg-region', 'ostmark', 'name', null],
    ['a custom property name', note('X', { land: 'ostmark', 'demiurg-region': 'aldmark' }), 'land', 'ostmark', 'property', null],
    ['name fallback ignores case', note('aldMARK'), 'demiurg-region', 'aldmark', 'name', null],
    ['a basename equal to an id', note('nordbund-3'), 'demiurg-region', 'nordbund-3', 'name', null],
    ['two regions of one name: the first plus a warning', note('Nordbund'), 'demiurg-region', 'nordbund-2', 'name', /Nordbund.*2 Länder.*nordbund-2, nordbund-3.*verwendet wird nordbund-2/],
    ['two regions of one name through the property', note('X', { 'demiurg-region': 'nordbund' }), 'demiurg-region', 'nordbund-2', 'property', /2 Länder/],
    ['no claim at all', note('Willkommen'), 'demiurg-region', null, null, null],
    ['a property of another type gives a warning', note('Ostmark', { 'demiurg-region': true }), 'demiurg-region', null, null, /true/],
  ];
  it.each(cases)('%s', (_name, n, prop, id, via, warn) => {
    const m = resolveRegion(n, REGIONS, prop);
    expect(m.region?.id ?? null).toBe(id);
    expect(m.via).toBe(via);
    if (warn) expect(m.warning).toMatch(warn);
    else expect(m.warning).toBeUndefined();
  });

  it('regionByKey: id before name, empty key gives nothing', () => {
    const regions = [...REGIONS, { index: 5, id: 'x', name: 'aldmark-like', color: '#000000' }, { index: 6, id: 'y', name: 'Aldmark', color: '#000000' }];
    expect(regionByKey(regions, 'aldmark').region?.id).toBe('aldmark'); // the id, not the name of region 6
    expect(regionByKey(regions, 'Aldmark').warning).toMatch(/2 Länder/);
    expect(regionByKey(regions, '  ').region).toBeNull();
  });

  it('noteForRegion: property claims before name claims, path order; several give the first and a warning', () => {
    const notes: NoteRef[] = [
      { path: 'Länder/Aldmark.md', basename: 'Aldmark' },
      { path: 'Z/Hauptstadt.md', basename: 'Hauptstadt', frontmatter: { 'demiurg-region': 'aldmark' } },
      { path: 'A/Geschichte.md', basename: 'Geschichte', frontmatter: { 'demiurg-region': 'Aldmark' } },
      { path: 'Ostmark.md', basename: 'Ostmark' },
    ];
    const r = noteForRegion(REGIONS[0], notes, REGIONS);
    expect(r.path).toBe('A/Geschichte.md');
    expect(r.warning).toMatch(/3 Notizen.*aldmark.*verwendet wird A\/Geschichte\.md/);
    expect(noteForRegion(REGIONS[3], notes, REGIONS)).toEqual({ path: 'Ostmark.md' });
    expect(noteForRegion(REGIONS[1], notes, REGIONS)).toEqual({ path: null });
  });

  it('regionAt: the region of the cell under a point; sea and unknown raster values give null', () => {
    const doc = world();
    expect(regionAt(doc, at(3, 3).latDeg, at(3, 3).lonDeg)?.id).toBe('aldmark');
    expect(regionAt(doc, at(12, 4).latDeg, at(12, 4).lonDeg)?.id).toBe('ostmark');
    expect(regionAt(doc, at(0, 0).latDeg, at(0, 0).lonDeg)).toBeNull();
    doc.regionMap[3 * 16 + 3] = 99;
    expect(regionAt(doc, at(3, 3).latDeg, at(3, 3).lonDeg)).toBeNull();
    expect(regionAt(doc, NaN, 0)).toBeNull();
  });

  it('newNotePath cleans the name and never takes an existing path', () => {
    const r = (name: string): Region => ({ index: 1, id: 'land-1', name, color: '#000000' });
    expect(newNotePath(r('Nord/Süd: Land?'), 'Länder/', () => false)).toBe('Länder/Nord Süd Land.md');
    expect(newNotePath(r('???'), '', () => false)).toBe('land-1.md');
    const taken = new Set(['Länder/Aldmark.md', 'Länder/Aldmark 2.md']);
    expect(newNotePath(r('Aldmark'), 'Länder', (p) => taken.has(p))).toBe('Länder/Aldmark 3.md');
    expect(newNoteText(r('Aldmark'), 'land')).toBe('---\nland: "land-1"\n---\n# Aldmark\n');
    // ids that YAML would read as numbers stay strings; a property YAML cannot hold plain is quoted
    expect(newNoteText({ ...r('Bond'), id: '007' })).toBe('---\ndemiurg-region: "007"\n---\n# Bond\n');
    expect(newNoteText(r('X'), 'a: b')).toBe('---\n"a: b": "land-1"\n---\n# X\n');
    expect(newNoteText(r('X'), 'yes')).toMatch(/^---\n"yes": /);
  });
});

/** A vault with the test world and notes; a globe view open on it. */
async function setup(notes: Record<string, string>, links: Partial<LinkSettings> = {}) {
  const app = new App();
  app.vault.write('Welten/Test.world', encodeWorld(world()));
  for (const [p, text] of Object.entries(notes)) app.vault.write(p, md(text));
  const viewers: FakeViewer[] = [];
  const warnings: string[] = [];
  const settings: LinkSettings = { property: 'demiurg-region', follow: true, ...links };
  const leaf = new WorkspaceLeaf(app);
  const view = new GlobeView(leaf as never, {
    worldPath: () => '', links: () => settings, warn: (m) => warnings.push(m),
    createViewer: () => { const v = new FakeViewer(); viewers.push(v); return v; },
  });
  await leaf.open(view as never);
  const globe = view.contentEl.find('demiurg-globe') as unknown as FakeEl;
  return { app, view, viewer: viewers[0], warnings, settings, globe, leaf };
}
const file = (app: App, path: string) => app.vault.getFileByPath(path) as TFile;
/** A press and release at (x, y) page pixels, `move` px apart. */
function click(el: FakeEl, x: number, y: number, move = 0): void {
  el.dispatch('pointerdown', { clientX: x, clientY: y });
  el.dispatch('click', { clientX: x + move, clientY: y });
}

describe('links: follow mode', () => {
  it('a file-open of Aldmark.md flies to Aldmark', async () => {
    const { app, viewer } = await setup({ 'Länder/Aldmark.md': '# Aldmark' });
    app.workspace.fileOpen(file(app, 'Länder/Aldmark.md'));
    expect(viewer.flights).toEqual([stat(1)]);
  });

  it('the frontmatter claim wins; an unclaimed note, a non-note and null do nothing', async () => {
    const { app, viewer } = await setup({ 'Länder/Aldmark.md': '---\ndemiurg-region: ostmark\n---\n# Aldmark', 'Willkommen.md': '# Hallo' });
    app.workspace.fileOpen(file(app, 'Länder/Aldmark.md'));
    app.workspace.fileOpen(file(app, 'Willkommen.md'));
    app.workspace.fileOpen(file(app, 'Welten/Test.world'));
    app.workspace.fileOpen(null);
    expect(viewer.flights).toEqual([stat(4)]);
  });

  it('follow off: no flight', async () => {
    const { app, viewer, settings } = await setup({ 'Aldmark.md': '' }, { follow: false });
    app.workspace.fileOpen(file(app, 'Aldmark.md'));
    expect(viewer.flights).toEqual([]);
    settings.follow = true; // read at the moment of use
    app.workspace.fileOpen(file(app, 'Aldmark.md'));
    expect(viewer.flights).toHaveLength(1);
  });

  it('an ambiguous name flies to the first and warns', async () => {
    const { app, viewer, warnings } = await setup({ 'Nordbund.md': '' });
    app.workspace.fileOpen(file(app, 'Nordbund.md'));
    expect(viewer.flights).toEqual([stat(2)]);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/Nordbund\.md.*nordbund-2, nordbund-3/);
  });

  it('the listener goes with the view', async () => {
    const { app, viewer, leaf } = await setup({ 'Aldmark.md': '' });
    await leaf.detach();
    app.workspace.fileOpen(file(app, 'Aldmark.md'));
    expect(viewer.flights).toEqual([]);
  });

  it('a region asked for before the world is loaded is shown once it is', async () => {
    const app = new App();
    app.vault.write('Test.world', encodeWorld(world()));
    const viewers: FakeViewer[] = [];
    const leaf = new WorkspaceLeaf(app);
    const view = new GlobeView(leaf as never, { worldPath: () => '', createViewer: () => { const v = new FakeViewer(); viewers.push(v); return v; } });
    expect(view.showRegion('Ostmark')).toBeNull();
    await leaf.open(view as never);
    expect(viewers[0].flights).toEqual([stat(4)]);
  });
});

describe('links: click on a region', () => {
  it('a linked region opens its note by its path, even one with link syntax in it', async () => {
    const { app, viewer, globe } = await setup({ 'Länder/Ald#mark^1.md': '---\ndemiurg-region: aldmark\n---\n', 'Ostmark.md': '' });
    globe.rect = { left: 100, top: 50, width: 300, height: 300 };
    viewer.pickAt = at(3, 3);
    click(globe, 130, 90, 2); // within the slop: a click
    await vi.advanceTimersByTimeAsync(0);
    expect(viewer.picks).toEqual([[32, 40]]); // canvas pixels
    expect(app.workspace.opened).toEqual(['Länder/Ald#mark^1.md']);
    expect(app.workspace.linked).toEqual([]); // openLinkText would read `#` as a heading and create `Länder/Ald.md`
    expect(app.vault.created).toEqual([]);
    expect(Notice.all).toHaveLength(0);
  });

  it('a drag is not a click', async () => {
    const { app, viewer, globe } = await setup({ 'Aldmark.md': '' });
    viewer.pickAt = at(3, 3);
    click(globe, 10, 10, 40);
    await vi.advanceTimersByTimeAsync(0);
    expect(viewer.picks).toEqual([]);
    expect(app.workspace.opened).toEqual([]);
  });

  it('an unlinked region creates nothing and offers a note; only the button creates it, in the notes folder', async () => {
    const { app, view, viewer, globe } = await setup({ 'Länder/Aldmark.md': '---\ndemiurg-region: aldmark\n---\n' });
    viewer.pickAt = at(12, 4); // Ostmark: no note
    const linkSpy = vi.spyOn(app.workspace, 'openLinkText');
    const createSpy = vi.spyOn(app.vault, 'create');
    click(globe, 10, 10);
    await vi.advanceTimersByTimeAsync(0);
    expect(linkSpy).not.toHaveBeenCalled();
    expect(app.workspace.opened).toEqual([]);
    expect(createSpy).not.toHaveBeenCalled();
    expect(Notice.all).toHaveLength(1);
    const n = Notice.all[0];
    expect(n.messageEl.text).toBe('Zu Ostmark gibt es noch keine Notiz.');
    const [button] = n.messageEl.findAll('button');
    expect(button.text).toBe('Notiz anlegen');
    button.dispatch('click');
    await vi.advanceTimersByTimeAsync(0);
    expect(n.hidden).toBe(true);
    expect(app.vault.created).toEqual(['Länder/Ostmark.md']);
    expect(app.vault.text('Länder/Ostmark.md')).toBe('---\ndemiurg-region: "ostmark"\n---\n# Ostmark\n');
    expect(app.workspace.opened).toEqual(['Länder/Ostmark.md']);
    // the new note now claims Ostmark: the next click opens it
    await view.clickAt(1, 1);
    expect(app.workspace.opened).toEqual(['Länder/Ostmark.md', 'Länder/Ostmark.md']);
    expect(app.vault.created).toHaveLength(1);
  });

  it('two notices for one region: the second button opens the note the first made', async () => {
    const { app, view, viewer } = await setup({});
    viewer.pickAt = at(12, 4);
    await view.clickAt(0, 0);
    await view.clickAt(0, 0);
    expect(Notice.all).toHaveLength(2);
    for (const n of Notice.all) {
      n.messageEl.findAll('button')[0].dispatch('click');
      await vi.advanceTimersByTimeAsync(0);
    }
    expect(app.vault.created).toEqual(['Welten/Ostmark.md']);
    expect(app.workspace.opened).toEqual(['Welten/Ostmark.md', 'Welten/Ostmark.md']);
  });

  it('a request while the vault has no world is dropped, not run when a world appears later', async () => {
    const app = new App();
    const viewers: FakeViewer[] = [];
    const leaf = new WorkspaceLeaf(app);
    const view = new GlobeView(leaf as never, { worldPath: () => '', createViewer: () => { const v = new FakeViewer(); viewers.push(v); return v; } });
    await leaf.open(view as never);
    expect(view.status).toBe('empty');
    view.showRegion('ostmark');
    app.vault.write('Test.world', encodeWorld(world()));
    await view.reload();
    expect(view.status).toBe('ok');
    expect(viewers[0].flights).toEqual([]);
  });

  it('without any region note the new note goes next to the world, under a free name', async () => {
    const { app, view, viewer } = await setup({ 'Welten/Ostmark.md': '---\ndemiurg-region: aldmark\n---\n' });
    viewer.pickAt = at(12, 4);
    await view.clickAt(0, 0);
    Notice.all[0].messageEl.findAll('button')[0].dispatch('click');
    await vi.advanceTimersByTimeAsync(0);
    expect(app.vault.created).toEqual(['Welten/Ostmark 2.md']); // Welten/Ostmark.md claims Aldmark; never overwritten
  });

  it('sea and a missing pick do nothing', async () => {
    const { app, view, viewer } = await setup({ 'Aldmark.md': '' });
    viewer.pickAt = at(0, 0);
    expect(await view.clickAt(0, 0)).toBeNull();
    viewer.pickAt = null;
    expect(await view.clickAt(0, 0)).toBeNull();
    expect(app.workspace.opened).toEqual([]);
    expect(Notice.all).toHaveLength(0);
  });
});

describe('links: plugin', () => {
  async function plugin(data: unknown = null) {
    const app = new App();
    app.vault.write('Welten/Test.world', encodeWorld(world()));
    const p = new DemiurgPlugin(app as never, {} as never);
    const stub = p as unknown as Plugin;
    stub.data = data;
    const viewers: FakeViewer[] = [];
    p.createViewer = () => { const v = new FakeViewer(); viewers.push(v); return v; };
    await p.onload();
    return { app, p, stub, viewers };
  }

  it('settings: defaults, and wrong types fall back', () => {
    expect(parseSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(DEFAULT_SETTINGS).toEqual({ worldPath: '', regionProperty: 'demiurg-region', follow: true });
    expect(parseSettings({ worldPath: 'a.world', regionProperty: ' land ', follow: false })).toEqual({ worldPath: 'a.world', regionProperty: 'land', follow: false });
    expect(parseSettings({ regionProperty: '', follow: 'nein' })).toEqual(DEFAULT_SETTINGS);
  });

  it('obsidian://demiurg?region= opens the globe and flies there; an unknown region gives a notice', async () => {
    const { app, stub, viewers } = await plugin();
    const handler = stub.protocolHandlers.get(PROTOCOL_ACTION)!;
    handler({ action: PROTOCOL_ACTION, region: 'ostmark' });
    await vi.advanceTimersByTimeAsync(0);
    expect(app.workspace.leaves).toHaveLength(1);
    expect(viewers[0].flights).toEqual([stat(4)]);
    handler({ action: PROTOCOL_ACTION, region: 'aldmark' });
    await vi.advanceTimersByTimeAsync(0);
    expect(app.workspace.leaves).toHaveLength(1); // the same leaf
    expect(viewers[0].flights).toEqual([stat(4), stat(1)]);
    handler({ action: PROTOCOL_ACTION, region: 'Atlantis' });
    await vi.advanceTimersByTimeAsync(0);
    expect(Notice.all.map((n) => n.messageEl.text)).toEqual(['Das Land Atlantis gibt es in dieser Welt nicht.']);
    handler({ action: PROTOCOL_ACTION });
    await vi.advanceTimersByTimeAsync(0);
    expect(viewers[0].flights).toHaveLength(2);
  });

  it('the settings tab: property name (no reload) and follow toggle are saved; the view reads them', async () => {
    const { app, p, stub, viewers } = await plugin();
    app.vault.write('Aldmark.md', md('---\nland: ostmark\n---\n'));
    const view = (await p.openGlobe())!;
    const tab = stub.settingTabs[0] as PluginSettingTab & { display(): void; hide(): void };
    Setting.all.length = 0;
    tab.display();
    const [, propSetting, followSetting] = Setting.all;
    expect(propSetting.name).toBe('Eigenschaft für Länder');
    propSetting.texts[0].type('land');
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);
    expect(stub.data).toMatchObject({ regionProperty: 'land', follow: true });
    expect(view.loads).toBe(1); // no reload for a link setting
    app.workspace.fileOpen(file(app, 'Aldmark.md'));
    expect(viewers[0].flights).toEqual([stat(4)]); // claimed through `land`
    followSetting.toggles[0].flip();
    await vi.advanceTimersByTimeAsync(0);
    expect(stub.data).toMatchObject({ follow: false });
    app.workspace.fileOpen(file(app, 'Aldmark.md'));
    expect(viewers[0].flights).toHaveLength(1);
    propSetting.texts[0].type('');
    tab.hide();
    await vi.advanceTimersByTimeAsync(0);
    expect(stub.data).toMatchObject({ regionProperty: 'demiurg-region' }); // empty: the default
  });

  it('a warning is shown once per session', async () => {
    const { p } = await plugin();
    const log = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    p.warn('zwei Länder');
    p.warn('zwei Länder');
    expect(Notice.all.map((n) => n.messageEl.text)).toEqual(['Demiurg: zwei Länder']);
    expect(log).toHaveBeenCalledTimes(2);
  });
});
