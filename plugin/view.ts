// GlobeView: the world as a 3D globe in an Obsidian side leaf. Viewer only: it never writes the world file.
// Contract: on open it resolves the world path (setting, else auto-detect), reads it with vault.readBinary and shows
// it on a GlobeViewer (terrain, regions; evenly lit). It reloads on a vault `modify` of that file and, as a
// fallback for changes the vault does not report (another program saving the file), when an mtime poll of the
// adapter sees a new modification time or the resolved path changes. A file it cannot read (too new, damaged)
// shows a message in the leaf and never throws; a globe already shown stays. On close it disposes the viewer.
// Links (M14, rules in plugin/links.ts): a click (not a drag) on a region opens its note through plugin/note-links.ts,
// or offers a new one; with follow mode on, a `file-open` of a note that claims a region flies there. showRegion
// (protocol handler) and follow mode wait for the first load of the view; the newest request wins, and a load that
// ends without a world drops it (a view without a world ignores them).
// Test hooks: status, doc, loads, message (text of the message line), clickAt; createViewer and pollMs are injectable.
import { ItemView, TFile, type WorkspaceLeaf } from 'obsidian';
import { GlobeViewer, type LatLonDeg, type RgbaImage, type SunRing } from '../src/globe/viewer';
import { t } from '../src/i18n/t';
import { regionStats, makeGrid, type RegionStat } from '../src/map';
import type { Region, WorldDoc } from '../src/world';
import { DEFAULT_REGION_PROPERTY, regionAt, regionByKey, resolveRegion } from './links';
import { noteRef, openRegionNote } from './note-links';
import { READER_VERSION, loadWorld, resolveWorldPath, worldImage } from './world';

export const VIEW_TYPE_GLOBE = 'demiurg-globe';
/** Period of the mtime poll, ms. */
export const POLL_MS = 2000;

/** The part of GlobeViewer the view uses (a fake in tests). */
export interface ViewerLike {
  readonly maxTextureSize: number;
  mount(host: HTMLElement): void;
  setSunRing(s: SunRing): void;
  setMapTexture(img: RgbaImage | null): void;
  pick(x: number, y: number): LatLonDeg | null;
  flyToRegion(r: LatLonDeg & { radiusDeg: number }): Promise<void>;
  dispose(): void;
}

/** Pointer travel (CSS px) up to which a press and release count as a click, not a drag of the globe. */
export const CLICK_SLOP_PX = 5;

/** The link settings the view reads at the moment of use. */
export interface LinkSettings {
  property: string;
  follow: boolean;
}

export interface GlobeViewOptions {
  /** The configured world path ('' = auto-detect). */
  worldPath: () => string;
  links?: () => LinkSettings;
  /** Shows an ambiguity of a note link (the plugin shows each text once). */
  warn?: (message: string) => void;
  createViewer?: () => ViewerLike;
  pollMs?: number;
}

export type ViewStatus = 'loading' | 'empty' | 'missing' | 'ok' | 'too-new' | 'error';

export class GlobeView extends ItemView {
  status: ViewStatus = 'loading';
  doc: WorldDoc | null = null;
  /** Completed reads of the world file (test hook). */
  loads = 0;
  message = '';
  private viewer: ViewerLike | null = null;
  private globeEl: HTMLElement | null = null;
  private msgEl: HTMLElement | null = null;
  private path: string | null = null;
  private mtime: number | null = null;
  /** Number of the newest reload; an older read that finishes late is dropped. */
  private seq = 0;
  private polling = false;
  private stats: { doc: WorldDoc; map: Map<number, RegionStat> } | null = null;
  /** A region asked for before the world was loaded (protocol handler, follow mode), run after the load. */
  private pending: (() => void) | null = null;
  private down: { x: number; y: number } | null = null;

  constructor(leaf: WorkspaceLeaf, private readonly opts: GlobeViewOptions) {
    super(leaf);
  }

  getViewType(): string {
    return VIEW_TYPE_GLOBE;
  }

  getDisplayText(): string {
    return t('Demiurg-Globus');
  }

  getIcon(): string {
    return 'globe';
  }

  async onOpen(): Promise<void> {
    const root = this.contentEl;
    root.empty();
    root.addClass('demiurg-view');
    this.globeEl = root.createDiv({ cls: 'demiurg-globe' });
    this.msgEl = root.createDiv({ cls: 'demiurg-message' });
    this.registerEvent(this.app.vault.on('modify', (f) => {
      if (f.path === this.path) void this.reload();
    }));
    this.registerInterval(window.setInterval(() => void this.poll(), this.opts.pollMs ?? POLL_MS));
    this.registerEvent(this.app.workspace.on('file-open', (f) => {
      if (f && f.extension === 'md' && this.links().follow) this.followNote(f);
    }));
    const el = this.globeEl;
    this.registerDomEvent(el, 'pointerdown', (e) => void (this.down = { x: e.clientX, y: e.clientY }));
    this.registerDomEvent(el, 'click', (e) => {
      const d = this.down;
      this.down = null;
      if (d && Math.hypot(e.clientX - d.x, e.clientY - d.y) > CLICK_SLOP_PX) return; // the end of a drag
      const r = el.getBoundingClientRect();
      void this.clickAt(e.clientX - r.left, e.clientY - r.top);
    });
    await this.reload();
  }

  async onClose(): Promise<void> {
    this.seq++; // drop a read still in flight
    this.viewer?.dispose();
    this.viewer = null;
    this.globeEl = this.msgEl = null;
  }

  /** Reads the world again (also after a settings change). */
  async reload(): Promise<void> {
    const seq = ++this.seq;
    const vault = this.app.vault;
    const path = resolveWorldPath(this.opts.worldPath(), vault.getFiles());
    this.path = path;
    if (!path) {
      this.mtime = null;
      return this.show('empty', t('Keine .world-Datei im Vault gefunden. Lege eine an oder trage den Pfad in den Einstellungen ein.'));
    }
    const file = vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) {
      this.mtime = null; // the poll waits until the file appears
      return this.show('missing', t('Die Welt {path} gibt es nicht.', { path }));
    }
    let bytes: ArrayBuffer;
    try {
      // the mtime is taken first: a read that fails is retried only when the file changes again
      const st = await vault.adapter.stat(path);
      if (seq !== this.seq) return;
      this.mtime = st?.mtime ?? null;
      bytes = await vault.readBinary(file);
    } catch (e) {
      if (seq === this.seq) this.show('error', t('Die Welt {path} konnte nicht gelesen werden: {reason}', { path, reason: e instanceof Error ? e.message : String(e) }));
      return;
    }
    if (seq !== this.seq) return;
    this.loads++;
    const r = loadWorld(bytes);
    if (!r.ok) {
      if (r.code === 'too-new') return this.show('too-new', t('Die Welt {path} stammt aus einer neueren Demiurg-Version; dieses Plugin liest bis Formatversion {v}. Bitte das Plugin aktualisieren.', { path, v: READER_VERSION }));
      console.warn(`Demiurg: ${path}: ${r.message}`); // the reader's detail is English; the leaf names the kind
      return this.show('error', r.code === 'not-a-world'
        ? t('Die Datei {path} ist keine Demiurg-Welt.', { path })
        : t('Die Welt {path} ist beschädigt oder verletzt das Format und kann nicht angezeigt werden.', { path }));
    }
    this.doc = r.doc;
    const viewer = this.ensureViewer();
    viewer?.setMapTexture(worldImage(r.doc, viewer.maxTextureSize));
    this.show('ok', r.newerVersion ? t('Formatversion {v} ist neuer als dieses Plugin; manches wird nicht angezeigt.', { v: r.newerVersion }) : '');
    const pending = this.pending;
    this.pending = null;
    pending?.();
  }

  /** Flies to the region a key names (id, else name ignoring case); waits for a world still loading. */
  showRegion(key: string): Region | null {
    if (!this.doc) {
      if (this.status === 'loading') this.pending = () => this.showRegion(key);
      return null;
    }
    const m = regionByKey(this.doc.regions, key);
    if (m.warning) this.warnOnce(m.warning);
    if (m.region) this.flyTo(m.region);
    return m.region;
  }

  /** Follow mode: flies to the region the note claims, if any. */
  followNote(file: TFile): Region | null {
    if (!this.doc) {
      if (this.status === 'loading') this.pending = () => this.followNote(file);
      return null;
    }
    const m = resolveRegion(noteRef(this.app, file), this.doc.regions, this.links().property);
    if (m.warning) this.warnOnce(m.warning);
    if (m.region) this.flyTo(m.region);
    return m.region;
  }

  /** A click at canvas pixel (x, y): the region there opens its note, or offers one. Returns the region or null. */
  async clickAt(x: number, y: number): Promise<Region | null> {
    const doc = this.doc, path = this.path, p = this.viewer?.pick(x, y);
    if (!doc || !path || !p || this.status !== 'ok') return null;
    const region = regionAt(doc, p.latDeg, p.lonDeg);
    if (!region) return null;
    await openRegionNote({ app: this.app, doc, worldPath: path, property: this.links().property, warn: (w) => this.warnOnce(w) }, region);
    return region;
  }

  private flyTo(region: Region): void {
    const doc = this.doc;
    if (!doc || !this.viewer) return;
    if (this.stats?.doc !== doc) this.stats = { doc, map: regionStats(makeGrid(doc.width, doc.height), doc.regionMap) };
    const st = this.stats.map.get(region.index);
    if (st) void this.viewer.flyToRegion(st).catch(() => undefined); // a region without cells has nowhere to go
  }

  private links(): LinkSettings {
    return this.opts.links?.() ?? { property: DEFAULT_REGION_PROPERTY, follow: true };
  }

  private warnOnce(message: string): void {
    if (this.opts.warn) this.opts.warn(message);
    else console.warn(`Demiurg: ${message}`);
  }

  /**
   * mtime poll: reloads when the resolved path changed, or the file's modification time on disk did. A world the
   * vault does not list ('missing') is read again only once the vault lists it (the disk may still find it under
   * another letter case or in a folder the vault does not index). Errors of the poll itself are dropped.
   */
  private async poll(): Promise<void> {
    if (this.polling || !this.msgEl) return;
    this.polling = true;
    try {
      const vault = this.app.vault;
      const path = resolveWorldPath(this.opts.worldPath(), vault.getFiles());
      if (path !== this.path) return void (await this.reload());
      if (!path) return;
      if (this.status === 'missing') {
        if (vault.getAbstractFileByPath(path) instanceof TFile) await this.reload();
        return;
      }
      const st = await vault.adapter.stat(path);
      if ((st?.mtime ?? null) !== this.mtime) await this.reload();
    } catch {
      // a failing stat (I/O error) is tried again at the next poll; the shown globe stays
    } finally {
      this.polling = false;
    }
  }

  private ensureViewer(): ViewerLike | null {
    if (this.viewer || !this.globeEl) return this.viewer;
    const v = this.opts.createViewer ? this.opts.createViewer() : new GlobeViewer();
    v.mount(this.globeEl);
    v.setSunRing({ sun: [1, 0, 0], night: 1 }); // evenly lit: the map is not a moment in time
    this.viewer = v;
    return v;
  }

  private show(status: ViewStatus, message: string): void {
    this.status = status;
    if (!this.doc) this.pending = null; // no world to show it on: a request must not fire much later
    this.message = message;
    if (status === 'empty') { // no world in the vault any more: clear the globe as well (a missing file keeps it)
      this.doc = null;
      this.viewer?.setMapTexture(null);
    }
    this.msgEl?.setText(message);
    this.msgEl?.toggleClass('is-hidden', !message);
  }
}
