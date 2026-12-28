// Settings of the Demiurg plugin: the path of the world file inside the vault ('' = the first .world file found),
// the frontmatter property through which a note claims a region, and follow mode (opening a note turns the globe).
// Contract: the tab writes only the plugin's own data.json (through saveSettings), never the world file. Typing is
// kept in the tab and applied (settings, save, globe reload) SAVE_DELAY_MS after the last keystroke or when the tab
// closes, so partial paths do not reach the globe. A property name is applied the same way (no reload: it is read
// at the moment of use; an empty one means the default); the follow toggle is saved at once.
import { PluginSettingTab, Setting, type App } from 'obsidian';
import { t } from '../src/i18n/t';
import { DEFAULT_REGION_PROPERTY } from './links';
import type DemiurgPlugin from './main';
import { resolveWorldPath } from './world';

export interface DemiurgSettings {
  /** Vault-relative path of the world file; '' = auto-detect. */
  worldPath: string;
  /** Frontmatter property through which a note claims a region. */
  regionProperty: string;
  /** Opening a note that claims a region turns the globe to it. */
  follow: boolean;
}

export const DEFAULT_SETTINGS: DemiurgSettings = { worldPath: '', regionProperty: DEFAULT_REGION_PROPERTY, follow: true };
export const SAVE_DELAY_MS = 600;

/** Settings from data.json: every key of the wrong type (or missing) falls back to its default. */
export function parseSettings(data: unknown): DemiurgSettings {
  const d = data && typeof data === 'object' ? (data as Record<string, unknown>) : {};
  const prop = typeof d.regionProperty === 'string' ? d.regionProperty.trim() : '';
  return {
    worldPath: typeof d.worldPath === 'string' ? d.worldPath : DEFAULT_SETTINGS.worldPath,
    regionProperty: prop || DEFAULT_SETTINGS.regionProperty,
    follow: typeof d.follow === 'boolean' ? d.follow : DEFAULT_SETTINGS.follow,
  };
}

export class DemiurgSettingTab extends PluginSettingTab {
  private timer = 0;
  /** What was typed and not yet applied, or null. */
  private draft: string | null = null;
  private propDraft: string | null = null;

  constructor(app: App, private readonly host: DemiurgPlugin) {
    super(app, host);
    host.register(() => window.clearTimeout(this.timer)); // no save after the plugin unloaded
  }

  /** Applies the typed path: into the settings, saved, open globes reloaded. */
  private apply(): void {
    window.clearTimeout(this.timer);
    this.timer = 0;
    if (this.draft === null && this.propDraft === null) return;
    const reload = this.draft !== null;
    if (this.draft !== null) this.host.settings.worldPath = this.draft;
    if (this.propDraft !== null) this.host.settings.regionProperty = this.propDraft || DEFAULT_REGION_PROPERTY;
    this.draft = this.propDraft = null;
    void this.host.saveSettings({ reload });
  }

  private later(): void {
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.apply(), SAVE_DELAY_MS);
  }

  display(): void {
    const el = this.containerEl;
    el.empty();
    const found = resolveWorldPath('', this.app.vault.getFiles());
    new Setting(el)
      .setName(t('Welt-Datei'))
      .setDesc(found
        ? t('Pfad der .world-Datei im Vault. Leer: die erste gefundene ({path}).', { path: found })
        : t('Pfad der .world-Datei im Vault. Leer: die erste gefundene (zurzeit keine).'))
      .addText((text) => text
        .setPlaceholder('Welten/Beispiel.world') // a path, the one in the test vault; not translated
        .setValue(this.host.settings.worldPath)
        .onChange((v) => {
          this.draft = v.trim();
          this.later();
        }));
    new Setting(el)
      .setName(t('Eigenschaft für Länder'))
      .setDesc(t('Frontmatter-Eigenschaft, mit der eine Notiz ein Land beansprucht (Wert: die Kennung oder der Name des Landes). Ohne sie gilt der Dateiname. Leer: {prop}.', { prop: DEFAULT_REGION_PROPERTY }))
      .addText((text) => text
        .setPlaceholder(DEFAULT_REGION_PROPERTY)
        .setValue(this.host.settings.regionProperty)
        .onChange((v) => {
          this.propDraft = v.trim();
          this.later();
        }));
    new Setting(el)
      .setName(t('Globus folgt der Notiz'))
      .setDesc(t('Öffnest du die Notiz eines Landes, dreht sich der Globus zu ihm.'))
      .addToggle((tg) => tg
        .setValue(this.host.settings.follow)
        .onChange((v) => {
          this.host.settings.follow = v;
          void this.host.saveSettings({ reload: false });
        }));
  }

  hide(): void {
    this.apply(); // closing the tab applies what was typed at once
  }
}
