import './style.css';
import { fmtNum } from './i18n/format';
import { getLang, LANG_KEY, t } from './i18n/t';
import { earthPreset, type Params } from './model/params';
import { constellationFlags } from './model/validity';
import { BrowserFileStore, DocumentManager, ElectronFileStore, IdbDraftStore, type DesktopBridge } from './io';
import { guestPreset, ringPreset, skyPreset, PRESET_KEYS } from './presets/demo';
import { flagText } from './ui/constellation';
import { isCriticalWarning, warningText, worldName } from './ui/model-text';
import { mountDocbar } from './ui/docbar';
import { buildSidebar, refreshAll } from './ui/sidebar';
import { renderStart } from './ui/start';
import { mountStepper } from './ui/stepper';
import { store } from './ui/store';
import { renderAnnahmen } from './ui/views/annahmen';
import { el } from './ui/views/common';
import { renderGastRing } from './ui/views/gastring';
import { renderKlima } from './ui/views/klima';
import { renderMonde } from './ui/views/monde';
import { renderPruef } from './ui/views/pruef';
import { renderStabil } from './ui/views/stabil';

interface Tab {
  id: string;
  label: string;
  render: (root: HTMLElement) => void | (() => void);
}

let disposeView: (() => void) | null = null;

const lazy3d = {
  globe: () => import('./three/globe'),
  orrery: () => import('./three/orrery'),
  sky: () => import('./three/sky'),
};

/** Tabs with a WebGL view: rebuilt only when the model result changes, not on every store event. */
const TABS_3D = ['globus', 'karte', 'orrery', 'himmel'];

/** Karte tab: needs no model result. */
function karteTab(root: HTMLElement): () => void {
  let dispose: (() => void) | null = null;
  let cancelled = false;
  import('./three/karte').then((m) => {
    if (cancelled) return;
    dispose = m.mount(root);
    steps.karteMounted();
  });
  return () => {
    cancelled = true;
    dispose?.();
  };
}

function threeTab(kind: keyof typeof lazy3d): (root: HTMLElement) => () => void {
  return (root) => {
    let dispose: (() => void) | null = null;
    let cancelled = false;
    lazy3d[kind]().then((m) => {
      if (cancelled || !store.result) return;
      dispose = m.mount(root, store.result);
    });
    return () => {
      cancelled = true;
      dispose?.();
    };
  };
}

const TABS: Tab[] = [
  { id: 'klima', label: t('Klima'), render: (r) => void (store.result && renderKlima(r, store.result)) },
  { id: 'stabil', label: t('Stabilität'), render: (r) => renderStabil(r) },
  { id: 'pruef', label: t('Prüfpunkte & Azgaar'), render: (r) => void (store.result && renderPruef(r, store.result)) },
  { id: 'gastring', label: t('Gaststern & Ring'), render: (r) => void (store.result && renderGastRing(r, store.result)) },
  { id: 'globus', label: t('Globus 3D'), render: threeTab('globe') },
  { id: 'karte', label: t('Karte'), render: karteTab },
  { id: 'orrery', label: t('Orrery 3D'), render: threeTab('orrery') },
  { id: 'himmel', label: t('Himmel vom Ort'), render: threeTab('sky') },
  { id: 'monde', label: t('Monde & Kalender'), render: (r) => void (store.result && renderMonde(r, store.result)) },
  { id: 'annahmen', label: t('Annahmen & Eichung'), render: (r) => renderAnnahmen(r) },
];

/** The start screen: a view without a tab button, reached through the stepper (step 0) or at start-up. */
const START: Tab = {
  id: 'start',
  label: '',
  render: (r) => renderStart(r, docs, {
    done: (note) => {
      docbar.note('info', [note]);
      steps.go(1);
    },
    open: () => docbar.open(),
    recent: docbar.recentPanel,
    failed: (message) => docbar.note('crit', [t('Die Welt konnte nicht angelegt werden: {message}', { message })]),
  }),
};

const tabsEl = document.getElementById('tabs')!;
const viewEl = document.getElementById('view')!;
const bannerEl = document.getElementById('banner')!;
const statusEl = document.getElementById('status')!;
const presetsEl = document.getElementById('presets')!;

// Static header text from index.html (German) is replaced once in the chosen language.
document.documentElement.lang = getLang();
const subEl = document.querySelector('.brand .sub');
if (subEl) subEl.textContent = t('1D-Energiebilanzmodell mit Jahresgang · zonale Mittel; von der Karte zählt der Landanteil je Breite');

function buildTabs(): void {
  tabsEl.innerHTML = '';
  for (const tab of TABS) {
    const b = el('button', undefined, tab.label);
    b.setAttribute('role', 'tab');
    b.dataset.tab = tab.id;
    b.setAttribute('aria-selected', String(store.ui.tab === tab.id));
    b.addEventListener('click', () => {
      steps.tabPicked();
      showTab(tab.id);
    });
    tabsEl.append(b);
  }
}

/** The user (or the start-up) has chosen a view: the start screen no longer opens by itself. */
let picked = false;
/** The start screen of the start-up: no world is chosen yet, only the preset behind it runs. */
let firstStart = false;
function showTab(id: string): void {
  picked = true;
  if (id !== START.id) firstStart = false;
  store.ui.tab = id;
  buildTabs();
  renderBanner();
  steps.refresh();
  renderView(true);
}

const PRESETS: { key: string; label: string; title: string; make: () => Params }[] = [
  {
    key: PRESET_KEYS.earth,
    label: t('Erde (Eichung)'),
    title: t('Erde mit realer Landverteilung, ohne Ring, Gaststerne und Fallmond. Prüfstand des Modells.'),
    make: earthPreset,
  },
  {
    key: PRESET_KEYS.ring,
    label: t('Ringwelt'),
    title: t('Erfundene Beispielwelt mit Ring, 65 % Ozean und 20° Achsneigung. Der Ringschatten kühlt die Winterhalbkugel.'),
    make: ringPreset,
  },
  {
    key: PRESET_KEYS.guest,
    label: t('Gaststerne'),
    title: t('Erfundene Beispielwelt mit einem Gaststern-Paar, 60 % Ozean und 28° Achsneigung.'),
    make: guestPreset,
  },
  {
    key: PRESET_KEYS.sky,
    label: t('Voller Himmel'),
    title: t('Erfundene Beispielwelt mit Ring, Gaststern-Paar und drei Monden; die Hauptsonne ist 2 % heller.'),
    make: skyPreset,
  },
];

function buildPresets(): void {
  presetsEl.innerHTML = '';
  for (const pr of PRESETS) {
    const b = el('button', store.params.name === pr.make().name ? 'active' : '', pr.label);
    b.title = pr.title;
    b.dataset.preset = pr.key; // stable test hook: the German label, whatever the UI language
    b.addEventListener('click', () => {
      picked = true;
      store.setParams(pr.make());
      store.docEdited();
      refreshAll();
      buildPresets();
      if (store.ui.tab === START.id) steps.go(1); // a preset is a way to begin, too
    });
    presetsEl.append(b);
  }
}

function renderBanner(): void {
  bannerEl.innerHTML = '';
  const r = store.result;
  if (store.error) bannerEl.append(el('div', 'alert crit', t('Fehler im Modell: {error}', { error: t(store.error) })));
  if (!r || firstStart) return; // warnings about the preset behind the first start screen would mean nothing yet
  const seen = new Set<string>();
  for (const w of r.warnings) {
    const text = warningText(w);
    if (seen.has(text)) continue;
    seen.add(text);
    const crit = isCriticalWarning(w);
    const a = el('div', `alert ${crit ? 'crit' : 'warn'}`);
    a.append(el('span', 'icon', crit ? '!' : '⚠'), el('span', undefined, text));
    bannerEl.append(a);
  }
  // where star, distance and year leave the model's range (src/model/validity.ts)
  for (const f of constellationFlags(store.params)) {
    const a = el('div', `alert ${f.level === 'rot' ? 'crit' : 'warn'}`);
    a.append(el('span', 'icon', f.level === 'rot' ? '!' : '⚠'), el('span', undefined, flagText(f)));
    bannerEl.append(a);
  }
}

function renderStatus(): void {
  statusEl.className = `status ${store.busy ? 'busy' : ''}`;
  statusEl.innerHTML = '';
  statusEl.append(el('span', 'dot'));
  const r = store.result;
  statusEl.append(
    el(
      'span',
      undefined,
      store.busy
        ? t('rechnet …')
        : r
          ? t('{name} · {ms} ms · {years} Jahre eingeschwungen', { name: worldName(r.name), ms: Math.round(store.lastMs), years: r.spinup.years })
          : t('startet …'),
    ),
  );
  const fromMap = store.params.planet.landMode === 'map';
  if (store.mapStale) {
    // without the land mode 'map' the climate is not out of date: it does not read the map at all
    const b = el('span', 'badge offen', fromMap ? t('Klima veraltet') : t('Karte nicht im Klima'));
    b.dataset.stale = fromMap ? 'map' : 'unread';
    b.title = fromMap
      ? t('Die Karte wurde geändert, seit das Klima gerechnet wurde. „Neu berechnen“ rechnet es aus der Karte, wie sie jetzt ist.')
      : t('Die Karte wurde geändert, aber das Klima liest sie nicht (Landverteilung nicht „aus der Karte“). „Neu berechnen“ stellt die Landverteilung auf „aus der Karte“ und rechnet.');
    const go = el('button', undefined, t('Neu berechnen'));
    go.dataset.action = 'recompute-map';
    go.title = t('Rechnet das Klima aus der Karte: Es zählt der Landanteil je 2°-Breitenband; Becken unter dem Meeresspiegel gelten als Ozean. Danach folgt der Abstand zur Schneeball-Schwelle.');
    go.addEventListener('click', () => {
      store.recomputeFromMap();
      refreshAll(); // the land-mode choice in the sidebar may have changed
    });
    statusEl.append(b, go);
  }
  // distance to the snowball threshold: after "Neu berechnen", or when the Klima tab asked for it
  const s = store.stability;
  if (store.stabilityBusy) {
    const w = el('span', 'badge referenz', t('Schneeball-Abstand …'));
    w.dataset.margin = 'busy';
    statusEl.append(w);
  } else if (s && s.forKey === store.paramsKey()) {
    const m = s.margin;
    const b = el('span', `badge ${m.frozen ? 'offen' : 'referenz'}`, m.frozen ? t('Schneeball') : t('Schneeball-Abstand {m} %', { m: fmtNum(m.marginPct, 1) }));
    b.dataset.margin = m.frozen ? 'frozen' : String(m.marginPct);
    b.title = m.frozen
      ? t('Die Welt ist im Modell schon vereist (globales Mittel unter −10 °C ab Warmstart).')
      : t('Um so viel darf die Hauptsonne schwächer werden, bevor die Welt ab Warmstart vereist. Die Erde im Modell: {e} %.', { e: fmtNum(s.earth.marginPct, 1) });
    statusEl.append(b);
  }
}

let lastKey = '';
function renderView(force = false): void {
  const key = `${store.ui.tab}|${store.ui.tab}`;
  const is3d = TABS_3D.includes(store.ui.tab);
  // 3D-Ansichten nur neu aufbauen, wenn sich das Ergebnis geändert hat
  if (!force && is3d && key === lastKey && disposeView) {
    window.dispatchEvent(new CustomEvent('demiurg-result'));
    return;
  }
  if (!force && store.ui.tab === START.id && key === lastKey) return; // it shows no model result, and holds a form
  lastKey = key;
  const y = document.querySelector('.main')?.scrollTop ?? 0;
  disposeView?.();
  disposeView = null;
  viewEl.innerHTML = '';
  if (!store.result && !['annahmen', 'karte', START.id].includes(store.ui.tab)) {
    viewEl.append(el('p', 'note', t('Das Modell rechnet …')));
    return;
  }
  const tab = store.ui.tab === START.id ? START : (TABS.find((x) => x.id === store.ui.tab) ?? TABS[0]);
  const d = tab.render(viewEl);
  if (typeof d === 'function') disposeView = d;
  const main = document.querySelector('.main');
  if (main) main.scrollTop = force ? 0 : y;
}

let lastResult: unknown = null;
let lastRef: unknown = null;
store.subscribe(() => {
  renderStatus();
  buildPresets();
  const changed = store.result !== lastResult || store.reference !== lastRef;
  lastResult = store.result;
  lastRef = store.reference;
  renderBanner();
  if (changed) renderView();
  else if (!TABS_3D.includes(store.ui.tab)) renderView();
});

window.addEventListener('resize', () => {
  if (!TABS_3D.includes(store.ui.tab)) renderView();
});

const sidebarEl = document.getElementById('sidebar')!;
buildSidebar(sidebarEl);
const steps = mountStepper(document.getElementById('steps')!, showTab);
// the numbers of step 1 follow a slider at once, not with the next model run
sidebarEl.addEventListener('input', () => steps.refresh());
buildTabs();
buildPresets();
renderStatus();
store.recompute(0);

// Document: new, open, save and the draft that survives a reload (src/io). In the desktop shell (electron/) the
// preload script provides window.demiurgDesktop: files are written in place and the command line can name a file.
const desktop = window.demiurgDesktop ? new ElectronFileStore(window.demiurgDesktop) : null;
const docs = new DocumentManager(store, desktop ?? new BrowserFileStore(), new IdbDraftStore());
store.onDocEdited = () => docs.markDirty();
const docbar = mountDocbar(document.getElementById('docbar')!, document.getElementById('docnote')!, docs, desktop ?? undefined, (how) => {
  if (store.ui.tab === START.id) steps.go(how === 'new' ? 1 : 2);
});
// a first visit, or one without a draft, begins on the start screen
void docbar.ready.then((opened) => {
  if (opened || picked) return;
  firstStart = true;
  showTab(START.id);
});
docs.subscribe(() => {
  // a replaced document brings its own model parameters: the sidebar and the preset buttons follow
  refreshAll();
  buildPresets();
});
// The language switch names the other language in that language. The page reloads in it; the draft carries unsaved
// work across, so the reload waits for the draft write. After a failed write it stays if anything is unsaved, or if an
// older draft is still there to come back over what is on screen.
const langEl = document.getElementById('lang')!;
const otherLang = getLang() === 'de' ? 'en' : 'de';
langEl.textContent = otherLang === 'en' ? 'English' : 'Deutsch';
langEl.lang = otherLang;
langEl.addEventListener('click', async () => {
  await docs.flushDraft();
  if (docs.draftError && (docs.state.dirty || (await docs.peekDraft())))
    return docbar.note('warn', [t('Die Sprache bleibt, weil der Entwurf nicht gespeichert werden konnte. Erst die Welt speichern, dann wechseln.')]);
  const url = new URL(location.href);
  url.searchParams.delete('lang'); // the address would win over the stored choice
  try {
    localStorage.setItem(LANG_KEY, otherLang);
  } catch {
    url.searchParams.set('lang', otherLang); // blocked storage: at least this page switches
  }
  if (url.href === location.href) location.reload();
  else location.replace(url);
});

window.addEventListener('pagehide', () => void docs.flushDraft());
document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && void docs.flushDraft());

// Debug-Zugriff für automatisierte Tests (scripts/smoke.mjs); ändert kein Verhalten
declare global {
  interface Window {
    __app?: { store: typeof store; docs: DocumentManager };
    demiurgDesktop?: DesktopBridge;
  }
}
window.__app = { store, docs };
