// The list of recent world files (desktop app only, M22): the same panel on the start screen and behind the header
// button "Zuletzt". Contract: DOM only; the list belongs to the shell (electron/recent.ts, src/io RecentFiles). The
// shell names an entry whose file is gone once, when it drops it, so the panels keep naming it until it is listed
// again, "Liste leeren" or the next file opened from here. All panels show one list, read again after every change.
// Opening is the document bar's job (`open`), and it calls refresh() after it opened or saved a file.
// Test hooks: data-recent="open" (with data-path) | "clear" | "gone" | "empty", class "recent" on the panel.
import { t } from '../i18n/t';
import type { DesktopRef, RecentFiles } from '../io';
import { el } from './views/common';

export interface Recents {
  /** A panel that fills itself. `hideEmpty`: show nothing at all while there is nothing to say. */
  panel(o?: { title?: string; hideEmpty?: boolean }): HTMLElement;
  /** Opens a listed file; null when it is gone (the panels then show the list without it). */
  pick(ref: DesktopRef): Promise<Awaited<ReturnType<RecentFiles['openEntry']>>>;
  /** Reads the list again into every panel; after a file was opened or saved. */
  refresh(): void;
}

const folderOf = (f: DesktopRef): string => f.path.slice(0, f.path.length - f.name.length).replace(/[\\/]+$/, '');
const keyOf = (f: DesktopRef): string => f.path.toLowerCase();

export function createRecents(api: RecentFiles, open: (ref: DesktopRef) => void): Recents {
  let gone: DesktopRef[] = [];
  const panels = new Set<{ box: HTMLElement; shown: boolean; draw: (files: DesktopRef[]) => void }>();

  function refresh(): void {
    void api.list().then(
      ({ files, dropped }) => {
        // a file that is listed again (it came back) is not gone any more
        const listed = new Set(files.map(keyOf));
        gone = [...new Map([...gone, ...dropped].map((f) => [keyOf(f), f])).values()].filter((f) => !listed.has(keyOf(f)));
        for (const p of panels) {
          if (p.shown && !p.box.isConnected) panels.delete(p); // the view or the note was closed
          else {
            p.shown ||= p.box.isConnected;
            p.draw(files);
          }
        }
      },
      () => {}, // without a list there is nothing to offer
    );
  }

  function panel(o: { title?: string; hideEmpty?: boolean } = {}): HTMLElement {
    const box = el('div', 'recent');
    if (o.hideEmpty) box.hidden = true;

    const draw = (files: DesktopRef[]): void => {
      box.hidden = !!o.hideEmpty && !files.length && !gone.length;
      box.replaceChildren();
      if (o.title) box.append(el('h3', undefined, o.title));
      const list = el('ul');
      for (const f of files) {
        const li = el('li');
        const b = el('button', undefined, f.name);
        b.dataset.recent = 'open';
        b.dataset.path = f.path;
        b.title = f.path;
        b.addEventListener('click', () => open(f));
        li.append(b, el('span', 'note', folderOf(f)));
        list.append(li);
      }
      if (files.length) box.append(list);
      else {
        const none = el('p', 'note', t('Noch keine Dateien.'));
        none.dataset.recent = 'empty';
        box.append(none);
      }
      if (gone.length) {
        const n = el('p', 'note', t('Nicht mehr vorhanden und aus der Liste genommen: {list}', { list: gone.map((f) => f.path).join(', ') }));
        n.dataset.recent = 'gone';
        box.append(n);
      }
      if (files.length || gone.length) {
        const clear = el('button', undefined, t('Liste leeren'));
        clear.dataset.recent = 'clear';
        clear.addEventListener('click', () => {
          gone = [];
          void api.clear().then(refresh);
        });
        box.append(clear);
      }
    };

    panels.add({ box, shown: false, draw });
    refresh();
    return box;
  }

  return {
    panel,
    refresh,
    async pick(ref) {
      const file = await api.openEntry(ref.path);
      if (file) gone = [];
      refresh();
      return file;
    },
  };
}
