// Demiurg plugin for Obsidian. Registers the globe view (right side leaf), a ribbon icon and a command to open it,
// the settings tab, and the protocol handler `obsidian://demiurg?region=<id or name>` (opens the globe and turns it
// to that region). The plugin never writes the world file; a note is created only on the user's `Notiz anlegen`.
// Contract: settings are { worldPath, regionProperty, follow } in data.json (parseSettings); saving them reloads
// every open globe view unless only link settings changed. Each ambiguity warning of the note links is shown once
// per session as a notice (and logged). The UI language follows Obsidian's (German when Obsidian is German, else
// English). Test hook: createViewer (passed to every globe view; a fake in tests, no WebGL in Node).
import { Notice, Plugin, getLanguage } from 'obsidian';
import { setLang, t } from '../src/i18n/t';
import { DemiurgSettingTab, DEFAULT_SETTINGS, parseSettings, type DemiurgSettings } from './settings';
import { GlobeView, VIEW_TYPE_GLOBE, type ViewerLike } from './view';

/** Protocol action: obsidian://demiurg?region=… */
export const PROTOCOL_ACTION = 'demiurg';

export default class DemiurgPlugin extends Plugin {
  settings: DemiurgSettings = { ...DEFAULT_SETTINGS };
  createViewer?: () => ViewerLike;
  /** Warnings already shown this session. */
  readonly warned = new Set<string>();

  async onload(): Promise<void> {
    setLang(getLanguage().toLowerCase().startsWith('de') ? 'de' : 'en');
    await this.loadSettings();
    this.registerView(VIEW_TYPE_GLOBE, (leaf) => new GlobeView(leaf, {
      worldPath: () => this.settings.worldPath,
      links: () => ({ property: this.settings.regionProperty, follow: this.settings.follow }),
      warn: (m) => this.warn(m),
      createViewer: this.createViewer,
    }));
    this.addRibbonIcon('globe', t('Demiurg-Globus öffnen'), () => void this.openGlobe());
    this.addCommand({ id: 'open-globe', name: t('Globus öffnen'), callback: () => void this.openGlobe() });
    this.addSettingTab(new DemiurgSettingTab(this.app, this));
    this.registerObsidianProtocolHandler(PROTOCOL_ACTION, (p) => void this.showRegion(p.region));
  }

  /** Opens (or reveals) the globe in the right side leaf. */
  async openGlobe(): Promise<GlobeView | null> {
    const leaf = await this.app.workspace.ensureSideLeaf(VIEW_TYPE_GLOBE, 'right', { active: true, reveal: true });
    await leaf.loadIfDeferred();
    return leaf.view instanceof GlobeView ? leaf.view : null;
  }

  /** Protocol handler: opens the globe and turns it to the region (id, else name); no region parameter only opens. */
  async showRegion(key: string | undefined): Promise<void> {
    const view = await this.openGlobe();
    const k = (key ?? '').trim();
    if (!view || !k) return;
    if (view.doc && !view.showRegion(k)) new Notice(t('Das Land {key} gibt es in dieser Welt nicht.', { key: k }));
    else if (!view.doc) view.showRegion(k);
  }

  warn(message: string): void {
    console.warn(`Demiurg: ${message}`);
    if (this.warned.has(message)) return;
    this.warned.add(message);
    new Notice(`Demiurg: ${message}`);
  }

  async loadSettings(): Promise<void> {
    this.settings = parseSettings(await this.loadData());
  }

  async saveSettings(opts: { reload?: boolean } = {}): Promise<void> {
    await this.saveData(this.settings);
    if (opts.reload === false) return;
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_GLOBE)) {
      if (leaf.view instanceof GlobeView) await leaf.view.reload();
    }
  }
}
