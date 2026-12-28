// The Obsidian side of the region links (plugin/links.ts holds the rules): the vault's notes as NoteRefs, opening the
// note of a clicked region, and the notice that offers a new note when there is none.
// Contract: a note is opened as the TFile it is (workspace.getLeaf(false).openFile), never through openLinkText:
// link text treats `#`, `^` and `|` in a path as link syntax, and a link that does not resolve makes Obsidian create
// a note. So a click never creates a file. A note is created only when the user presses `Notiz anlegen` in the
// notice (the ask), and only if the region still has no note at that moment (else that note opens): in the folder
// of the first note (path order) that claims a region of this world, else in the world file's folder; with the
// claiming property, never overwriting (newNotePath picks a free name). The world file is never written.
// Opening a region's note fires `file-open`, so with follow mode on the globe then flies to that region.
import { Notice, TFile, type App } from 'obsidian';
import { t } from '../src/i18n/t';
import type { Region, WorldDoc } from '../src/world';
import { folderOf, newNotePath, newNoteText, noteForRegion, resolveRegion, type NoteRef } from './links';

/** How long the notice for a region without a note stays, ms. */
export const OFFER_MS = 10000;

/** Every Markdown note of the vault with its cached frontmatter. */
export function vaultNotes(app: App): NoteRef[] {
  return app.vault.getMarkdownFiles().map((f) => ({ path: f.path, basename: f.basename, frontmatter: app.metadataCache.getFileCache(f)?.frontmatter ?? null }));
}

/** The note as a NoteRef (for follow mode). */
export function noteRef(app: App, file: TFile): NoteRef {
  return { path: file.path, basename: file.basename, frontmatter: app.metadataCache.getFileCache(file)?.frontmatter ?? null };
}

export interface LinkContext {
  app: App;
  doc: WorldDoc;
  /** Vault path of the shown world file. */
  worldPath: string;
  property: string;
  /** Shows an ambiguity once (the plugin dedupes). */
  warn: (message: string) => void;
}

/** Opens the note of a region; without one shows the notice with `Notiz anlegen`. Returns what it did. */
export async function openRegionNote(c: LinkContext, region: Region): Promise<'opened' | 'offered'> {
  const notes = vaultNotes(c.app);
  const hit = noteForRegion(region, notes, c.doc.regions, c.property);
  if (hit.warning) c.warn(hit.warning);
  const file = hit.path ? c.app.vault.getFileByPath(hit.path) : null;
  if (file) {
    await openNote(c.app, file);
    return 'opened';
  }
  offerNote(c, region);
  return 'offered';
}

/** Opens an existing note in the main area (the most recent tab), never creating anything. */
export async function openNote(app: App, file: TFile): Promise<void> {
  await app.workspace.getLeaf(false).openFile(file);
}

function offerNote(c: LinkContext, region: Region): Notice {
  const n = new Notice(t('Zu {name} gibt es noch keine Notiz.', { name: region.name }), OFFER_MS);
  const btn = n.messageEl.createEl('button', { text: t('Notiz anlegen'), cls: 'demiurg-notice-button' });
  btn.addEventListener('click', () => {
    n.hide();
    void createRegionNote(c, region).catch((e: unknown) => {
      new Notice(t('Die Notiz konnte nicht angelegt werden: {reason}', { reason: e instanceof Error ? e.message : String(e) }));
    });
  });
  return n;
}

/**
 * Creates the note of a region (after the user asked for it) and opens it. When a note claims the region by now
 * (a second notice, a note made meanwhile), that note opens instead. Returns the path opened.
 */
export async function createRegionNote(c: LinkContext, region: Region): Promise<string> {
  const notes = vaultNotes(c.app);
  const had = noteForRegion(region, notes, c.doc.regions, c.property).path;
  const existing = had ? c.app.vault.getFileByPath(had) : null;
  if (existing) {
    await openNote(c.app, existing);
    return existing.path;
  }
  const claimed = notes.filter((x) => resolveRegion(x, c.doc.regions, c.property).region).map((x) => x.path).sort();
  const folder = folderOf(claimed[0] ?? c.worldPath);
  const path = newNotePath(region, folder, (p) => c.app.vault.getAbstractFileByPath(p) !== null);
  const file = await c.app.vault.create(path, newNoteText(region, c.property));
  await openNote(c.app, file);
  return file.path;
}
