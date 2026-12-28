// Document bar in the header: buttons Neu, Öffnen, Speichern, the file name with an "unsaved" mark, the cell size of
// the open world, and the notes after opening, saving or restoring (reader warnings, filled parameters, model values the world overrides).
// `incoming` (the desktop shell): a file it was given on the command line opens at start-up instead of the draft
// (the draft comes back when that file cannot be read), and a file from a second launch opens like "Öffnen".
// In the desktop shell a button "Zuletzt" lists the recent files (src/ui/recent.ts); `recentPanel` is the same list
// for the start screen.
// "Neu" first shows the choice of the grid (normal preselected, or fine) in the note area; "Anlegen" makes the world.
// `onWorld` is called when "Neu" or "Öffnen" replaced the world (not at start-up: that is `ready`).
// Contract: DOM only; all file logic is in src/io/documents.ts (DocumentManager). Test hooks: data-doc="new|open|save"
// on the buttons, data-doc="name" on the file label, data-doc="note" on each note, data-doc="cell" on the cell size,
// data-doc="choose|create|cancel" and data-grid="normal|fine" on the grid choice, data-doc="recent|recent-box",
// window.__app.docs.
import { MODEL_DEFAULTS } from '../model/params';
import { fmtNum } from '../i18n/format';
import { t } from '../i18n/t';
import { GRID_ROWS, type DocumentManager, type GridChoice, type IncomingFiles, type OpenResult, type RecentFiles, type SaveResult } from '../io';
import { FORMAT_VERSION, modelDeviations } from '../world';
import { cellDegText, cellKmText } from './cell-size';
import { createRecents } from './recent';
import { store } from './store';
import { card, el } from './views/common';

const SHOWN = 8;

const fmtVal = (v: unknown): string => (typeof v === 'number' ? fmtNum(v, Math.abs(v) < 10 ? 3 : 1) : String(v));

/** The model values the live parameters set away from MODEL_DEFAULTS, as "key: default → value". */
export function overrides(): string[] {
  const def = MODEL_DEFAULTS as unknown as Record<string, unknown>;
  return Object.entries(modelDeviations(store.params.model)).map(([k, v]) => `${k}: ${fmtVal(def[k])} → ${fmtVal(v)}`);
}

function list(items: string[]): string {
  return items.slice(0, SHOWN).join(', ') + (items.length > SHOWN ? t(' … (und {n} weitere)', { n: items.length - SHOWN }) : '');
}

/** The card "Diese Welt weicht von der Eichung ab" for the Annahmen tab (physical honesty: what is not the calibration). */
export function overridesCard(): HTMLElement {
  const o = overrides();
  const c = card(
    t('Modellwerte dieser Welt'),
    t('Eine Weltdatei speichert nur die Modellwerte, die von der Erd-Eichung (MODEL_DEFAULTS) abweichen; alle anderen folgen der Eichung, auch nach einer Neueichung.'),
  );
  c.append(el('p', 'note', o.length ? t('Abweichungen ({n}): {list}', { n: o.length, list: list(o) }) : t('Keine Abweichungen: alle Modellwerte sind die der Eichung.')));
  return c;
}

type NoteKind = 'warn' | 'crit' | 'info';

export interface Docbar {
  /** Start-up is over; true when a file or a draft was opened. */
  ready: Promise<boolean>;
  /** The button "Öffnen". */
  open(): void;
  note(kind: NoteKind, lines: string[]): void;
  /** The list of recent files for the start screen; only in the desktop shell. */
  recentPanel?: () => HTMLElement;
}

export function mountDocbar(
  bar: HTMLElement, notes: HTMLElement, docs: DocumentManager, incoming?: IncomingFiles & Partial<RecentFiles>, onWorld: (how: 'new' | 'open') => void = () => {},
): Docbar {
  const recents = incoming?.list
    ? createRecents(incoming as RecentFiles, (ref) => {
        let missing = false;
        void onOpen(async () => {
          const file = await recents!.pick(ref);
          missing = !file;
          return file;
        }).then(() => {
          if (missing) note('warn', [t('„{name}“ gibt es nicht mehr; der Eintrag wurde aus der Liste genommen.', { name: ref.name })]);
        });
      })
    : undefined;
  const btn = (id: string, label: string, tip: string, on: () => void): HTMLButtonElement => {
    const b = el('button', undefined, label);
    b.dataset.doc = id;
    b.title = tip;
    b.addEventListener('click', on);
    return b;
  };
  const name = el('span', 'docname');
  name.dataset.doc = 'name';
  const mark = el('span', 'badge offen');
  mark.dataset.doc = 'dirty';
  const cell = el('span', 'docname');
  cell.dataset.doc = 'cell';
  cell.title = t('Zellgröße der offenen Welt am Äquator. Feiner geht es mit „Raster verfeinern“ im Tab Karte.');
  const ro = el('span', 'badge referenz', t('schreibgeschützt'));
  ro.dataset.doc = 'readonly';
  ro.title = t('Die Datei stammt aus einer neueren Demiurg-Version: ansehen ja, ändern und speichern nein.');
  bar.append(
    btn('new', t('Neu'), t('Eine neue, leere Ozeanwelt mit den aktuellen Modellwerten; fragt nach dem Raster.'), onNew),
    btn('open', t('Öffnen'), t('Eine Weltdatei (.world) öffnen.'), () => void onOpen()),
    btn('save', t('Speichern'), t('Die Welt als Datei speichern (im Browser: Download).'), () => void onSave()),
    name,
    mark,
    cell,
    ro,
  );
  if (recents) bar.querySelector('[data-doc="open"]')!.after(btn('recent', t('Zuletzt'), t('Die zuletzt geöffneten oder gespeicherten Weltdateien.'), showRecent));

  function note(kind: NoteKind, lines: string[]): void {
    notes.innerHTML = '';
    if (!lines.length) return;
    const a = el('div', `alert ${kind === 'crit' ? 'crit' : kind === 'warn' ? 'warn' : 'info'}`);
    a.dataset.doc = 'note';
    a.append(el('span', 'icon', kind === 'crit' ? '!' : kind === 'warn' ? '⚠' : 'i'), el('span', undefined, lines.join('\n')));
    (a.lastChild as HTMLElement).style.whiteSpace = 'pre-line';
    const x = el('button', undefined, '×');
    x.title = t('Hinweis schließen');
    x.style.marginLeft = 'auto';
    x.addEventListener('click', () => note('info', []));
    a.append(x);
    notes.append(a);
  }

  function opened(r: Extract<OpenResult, { ok: true }>, how: 'open' | 'restore'): void {
    const lines = [how === 'open' ? t('„{name}“ geöffnet.', { name: r.name }) : t('Entwurf „{name}“ wiederhergestellt.', { name: r.name })];
    if (r.readOnlyVersion !== null)
      lines.push(t('Die Datei hat Format {v}, neuer als diese Demiurg-Version (Format {max}). Sie ist schreibgeschützt: Karte und Werte lassen sich ansehen, nicht ändern oder speichern.', { v: r.readOnlyVersion, max: FORMAT_VERSION }));
    if (r.warnings.length) lines.push(t('Beim Lesen repariert oder übergangen ({n}): {list}', { n: r.warnings.length, list: list(r.warnings) }));
    if (r.filled.length) lines.push(t('Fehlende Werte, auf die heutigen Standardwerte gesetzt ({n}): {list}', { n: r.filled.length, list: list(r.filled) }));
    const o = overrides();
    if (o.length) lines.push(t('Diese Welt überschreibt Modellwerte der Eichung ({n}): {list}', { n: o.length, list: list(o) }));
    note(r.warnings.length || r.filled.length || r.readOnlyVersion !== null ? 'warn' : 'info', lines);
  }

  const failed = (r: Extract<OpenResult, { cancelled: false }>): string =>
    t('Die Datei konnte nicht geöffnet werden ({code}): {message}', { code: r.error.code, message: r.error.message });

  async function onOpen(pick?: () => ReturnType<IncomingFiles['take']>): Promise<void> {
    if (docs.state.dirty && !window.confirm(t('Es gibt ungespeicherte Änderungen. Trotzdem eine andere Welt öffnen?'))) return;
    const r = await docs.open(pick);
    if (r.ok) {
      onWorld('open');
      recents?.refresh();
      return opened(r, 'open');
    }
    if (!r.cancelled) note('crit', [failed(r)]);
  }

  async function onSave(): Promise<void> {
    const r: SaveResult = await docs.save();
    if (r.ok) {
      recents?.refresh();
      return note('info', [t('„{name}“ gespeichert.', { name: r.name })]);
    }
    if (r.reason === 'read-only') return note('warn', [t('Diese Welt ist schreibgeschützt und wird nicht gespeichert.')]);
    if (r.reason === 'failed') note('crit', [t('Speichern fehlgeschlagen: {message}', { message: r.message ?? '' })]);
  }

  function create(grid: GridChoice): void {
    if (docs.state.dirty && !window.confirm(t('Es gibt ungespeicherte Änderungen. Trotzdem eine neue Welt anlegen?'))) return;
    docs.newWorld(grid);
    onWorld('new');
    note('info', [t('Neue Welt: überall Ozean, mit den aktuellen Modellwerten.')]);
  }

  /** The recent files, in the note area. */
  function showRecent(): void {
    const box = el('div', 'alert info');
    box.dataset.doc = 'recent-box';
    const x = el('button', undefined, '×');
    x.title = t('Hinweis schließen');
    Object.assign(x.style, { marginLeft: 'auto', alignSelf: 'flex-start' });
    x.addEventListener('click', () => note('info', []));
    box.append(recents!.panel({ title: t('Zuletzt geöffnet') }), x);
    notes.replaceChildren(box);
    box.scrollIntoView({ block: 'nearest' }); // the note area scrolls with the view
  }

  /** The grid choice of "Neu", in the note area. */
  function onNew(): void {
    const box = el('div', 'alert info');
    box.dataset.doc = 'choose';
    Object.assign(box.style, { alignItems: 'center', flexWrap: 'wrap' });
    let grid: GridChoice = 'normal';
    const option = (id: GridChoice, label: string): HTMLElement => {
      const l = el('label'), r = el('input'), h = GRID_ROWS[id];
      Object.assign(r, { type: 'radio', name: 'new-grid', checked: id === grid });
      r.dataset.grid = id;
      r.addEventListener('change', () => (grid = id));
      l.append(r, ' ' + t('{label}: {w} × {h} Zellen, etwa {km} km je Zelle', { label, w: fmtNum(2 * h, 0), h: fmtNum(h, 0), km: cellKmText(h, store.params.planet.radiusRE) }));
      return l;
    };
    const fine = option('fine', t('fein'));
    fine.title = t('Für Länder und Inseln unter etwa 150 km. Die Weltdatei wird größer; das Klima rechnet gleich schnell.');
    const ok = el('button', undefined, t('Anlegen')), no = el('button', undefined, t('Abbrechen'));
    ok.dataset.doc = 'create';
    no.dataset.doc = 'cancel';
    ok.addEventListener('click', () => create(grid));
    no.addEventListener('click', () => note('info', []));
    box.append(el('span', undefined, t('Raster der neuen Welt:')), option('normal', t('normal')), fine, ok, no);
    notes.replaceChildren(box);
    ok.focus();
  }

  function refreshCell(): void {
    const h = store.world.height;
    cell.textContent = t('{d}° · {km} km je Zelle', { d: cellDegText(h), km: cellKmText(h, store.params.planet.radiusRE) });
  }

  function refresh(): void {
    const s = docs.state;
    name.textContent = s.name ?? t('Neue Welt');
    mark.textContent = s.dirty ? t('ungespeichert') : '';
    mark.style.display = s.dirty ? '' : 'none';
    ro.style.display = s.readOnlyVersion !== null ? '' : 'none';
    (bar.querySelector('[data-doc="save"]') as HTMLButtonElement).disabled = s.readOnlyVersion !== null;
    if (docs.draftError) note('warn', [t('Der Entwurf konnte nicht gespeichert werden: {message}', { message: docs.draftError })]);
  }
  docs.subscribe(refresh);
  store.subscribe(refreshCell); // the radius in the sidebar, or the world, may have changed
  refresh();
  refreshCell();

  // At start-up: the file the desktop shell was given, else the draft from the last visit. A draft with unsaved
  // changes is not replaced without asking (declining keeps the draft and drops the file).
  const ready = (async (): Promise<boolean> => {
    let r: OpenResult | null = null;
    const file = incoming ? await incoming.take().catch((e: unknown) => (e instanceof Error ? e : new Error(String(e)))) : null;
    if (file) {
      const d = file instanceof Error ? null : await docs.peekDraft();
      const keep = !(file instanceof Error) && d?.dirty === true &&
        !window.confirm(t('Der Entwurf „{draft}“ hat ungespeicherte Änderungen. Trotzdem „{file}“ öffnen? Dann geht der Entwurf verloren.', { draft: d.name ?? t('Neue Welt'), file: file.ref.name }));
      if (!keep) r = await docs.open(() => (file instanceof Error ? Promise.reject(file) : Promise.resolve(file)));
    }
    if (r?.ok) {
      opened(r, 'open');
      return true;
    }
    const lines = r && !r.ok && !r.cancelled ? [failed(r)] : [];
    const level = lines.length ? 'crit' : 'info';
    const restored = await docs.restore();
    if (restored)
      lines.push(t('Entwurf „{name}“ wiederhergestellt.', { name: docs.state.name ?? t('Neue Welt') }) + (docs.state.dirty ? ' ' + t('Er hat ungespeicherte Änderungen.') : ''));
    if (lines.length) note(level, lines);
    return restored;
  })();
  incoming?.listen(() => void onOpen(() => incoming.take()));
  const recentPanel = recents && (() => recents.panel({ title: t('Zuletzt geöffnet'), hideEmpty: true }));
  return { ready, open: () => void onOpen(), note, recentPanel };
}
