// Start screen (docs/milestones/M17.md): Example Earth, a random world, or a file (in the desktop app also one of the recent ones). Shown at start-up when neither a
// draft nor a file was opened, and as step 0 of the stepper (src/ui/stepper.ts). It is a view like a tab, not a
// dialog: every tab stays reachable beside it.
// Contract: DOM only. The two generated worlds become the document through DocumentManager.startFrom; `done` is
// called after that with the text of the note to show. Both start from the Earth preset with land mode 'map', so the
// climate reads the map from the first run on. The Earth map (config/example-earth.world, ETOPO 2022) is packed into
// the app; it is a copy of tests/fixtures/earth.world (source in earth.world.md), and a test keeps the two equal. The random terrain is computed in slices
// of a few milliseconds, so the page stays alive (about 0.4 s in all, 1.6 s on the fine grid).
// Test hooks: data-start="earth|random|open", data-start-input="seed|ocean|grid", data-start="busy" (progress).
import { fmtNum } from '../i18n/format';
import { t } from '../i18n/t';
import { GRID_ROWS, type DocumentManager, type GridChoice } from '../io';
import { NOISE_GENERATOR, cellCount, elevationForOcean, makeGrid, noiseRows, oceanShare } from '../map';
import { earthPreset } from '../model/params';
import { SEED_MAX, createWorld, decodeWorld, type WorldDoc } from '../world';
import { cellKmText } from './cell-size';
import { card, el } from './views/common';

/** Slider range of the ocean target, percent. */
const OCEAN_PCT = [5, 95] as const;
const SLICE_MS = 20;
/** What the form shows; survives leaving and re-entering the start screen. */
const form = { seed: 1, oceanPct: 70, grid: 'normal' as GridChoice };

/** The example Earth, decoded from the copy inside the app. */
export async function exampleEarth(): Promise<WorldDoc> {
  const uri = (await import('../../config/example-earth.world?inline')).default;
  const bin = atob(uri.slice(uri.indexOf(',') + 1));
  const bytes = new Uint8Array(bin.length);
  for (let k = 0; k < bin.length; k++) bytes[k] = bin.charCodeAt(k);
  return decodeWorld(bytes).doc;
}

/** A random world: the Earth preset (star, orbit, planet) with random terrain. `progress` gets 0..1; null when `cancelled` says so. */
export async function randomWorld(
  o: { seed: number; ocean: number; grid: GridChoice },
  progress: (share: number) => void = () => {},
  cancelled: () => boolean = () => false,
): Promise<WorldDoc | null> {
  const params = earthPreset();
  params.name = t('Zufallswelt {seed}', { seed: o.seed });
  params.planet.landMode = 'map';
  const doc = createWorld({ params, height: GRID_ROWS[o.grid], seed: o.seed });
  doc.generator = { ...NOISE_GENERATOR, oceanTarget: o.ocean, grid: { width: doc.width, height: doc.height } };
  const g = makeGrid(doc.width, doc.height);
  const levels = new Uint16Array(cellCount(g));
  for (let j = 0; j < g.height; ) {
    const end = performance.now() + SLICE_MS;
    while (j < g.height && performance.now() < end) {
      const to = Math.min(g.height, j + 8);
      noiseRows(g, o.seed, levels, j, to);
      j = to;
    }
    progress(j / g.height);
    await new Promise((r) => setTimeout(r, 0));
    if (cancelled()) return null;
  }
  doc.elevation = elevationForOcean(g, levels, o.ocean);
  return doc;
}

export interface StartCallbacks {
  /** A generated world is the document now; `note` says what it is. */
  done(note: string): void;
  /** "Datei öffnen": the document bar's own open. */
  open(): void;
  failed(message: string): void;
  /** The recent files (desktop app only), shown below the three ways to begin. */
  recent?: () => HTMLElement;
}

export function renderStart(root: HTMLElement, docs: DocumentManager, cb: StartCallbacks): () => void {
  let gone = false;
  let busy = false;
  const c = card(
    t('Eine Welt beginnen'),
    t('Danach führen vier Schritte weiter: Konstellation, Karte, Länder, Klima. Die Reihenfolge ist ein Vorschlag, alle Ansichten bleiben jederzeit offen.'),
  );
  c.classList.add('start');
  const grid = el('div', 'start-grid');
  const status = el('p', 'note');
  status.dataset.start = 'busy';
  c.append(grid, status);
  if (cb.recent) c.append(cb.recent());
  root.append(c);

  const choice = (id: string, title: string, text: string, label: string, on: () => void, ...controls: HTMLElement[]): void => {
    const box = el('section');
    const b = el('button', 'primary', label);
    b.dataset.start = id;
    b.addEventListener('click', on);
    box.append(el('h3', undefined, title), el('p', 'note', text), ...controls, b);
    grid.append(box);
  };

  /** Runs `make` once at a time and makes its world the document, unless the start screen was left meanwhile. */
  async function begin(make: () => Promise<WorldDoc | null>, note: (doc: WorldDoc) => string): Promise<void> {
    if (busy) return;
    const replace = () => !docs.state.dirty || window.confirm(t('Es gibt ungespeicherte Änderungen. Trotzdem eine neue Welt anlegen?'));
    const wasDirty = docs.state.dirty;
    if (!replace()) return;
    busy = true;
    for (const b of grid.querySelectorAll('button')) b.disabled = true;
    try {
      const doc = await make();
      if (gone || !doc) return;
      if (!wasDirty && !replace()) return; // edited while the world was being built: nobody was asked about that yet
      docs.startFrom(doc);
      cb.done(note(doc));
    } catch (e) {
      cb.failed(e instanceof Error ? e.message : String(e));
    } finally {
      busy = false;
      status.textContent = '';
      for (const b of grid.querySelectorAll('button')) b.disabled = false;
    }
  }

  choice(
    'earth',
    t('Beispiel Erde'),
    t('Die echte Erde: Höhen aus ETOPO 2022 (NOAA) auf 0,25°-Zellen, mit den Werten der Erd-Eichung. Gut, um das Werkzeug kennenzulernen und um zu sehen, wie genau das Modell ist.'),
    t('Erde öffnen'),
    () => void begin(exampleEarth, () => t('Beispiel Erde: Höhen aus ETOPO 2022 (NOAA NCEI, DOI 10.25921/fd45-gt74), ein Messpunkt je 0,25°-Zelle. Kleine Inseln und Meerengen fehlen.')),
  );

  const field = (label: string, input: HTMLElement): HTMLElement => {
    const l = el('label', 'start-field', label);
    l.append(input);
    return l;
  };
  const seed = el('input');
  Object.assign(seed, { type: 'number', min: '0', max: String(SEED_MAX), step: '1', value: String(form.seed) });
  seed.dataset.startInput = 'seed';
  seed.addEventListener('change', () => {
    form.seed = Math.min(SEED_MAX, Math.max(0, Math.round(Number(seed.value) || 0)));
    seed.value = String(form.seed);
  });
  const ocean = el('input');
  Object.assign(ocean, { type: 'range', min: String(OCEAN_PCT[0]), max: String(OCEAN_PCT[1]), step: '1', value: String(form.oceanPct) });
  ocean.dataset.startInput = 'ocean';
  const oceanText = el('span');
  const oceanField = el('label', 'start-field');
  oceanField.append(oceanText, ocean);
  const showOcean = () => (oceanText.textContent = t('Ozeananteil {p} %', { p: fmtNum(form.oceanPct, 0) }));
  ocean.addEventListener('input', () => ((form.oceanPct = Number(ocean.value)), showOcean()));
  showOcean();
  const size = el('select');
  size.dataset.startInput = 'grid';
  for (const [id, label] of [['normal', t('normal')], ['fine', t('fein')]] as const) {
    const o = el('option', undefined, t('{label}, etwa {km} km je Zelle', { label, km: cellKmText(GRID_ROWS[id], 1) }));
    o.value = id;
    o.selected = form.grid === id;
    size.append(o);
  }
  size.addEventListener('change', () => (form.grid = size.value as GridChoice));

  choice(
    'random',
    t('Zufallswelt'),
    t('Zufällige Kontinente mit dem gewünschten Ozeananteil. Derselbe Startwert ergibt bei gleichem Ozeananteil und Raster dieselbe Karte. Das ist Rauschen, keine Geologie: keine Platten, Gebirgsketten, Flüsse oder Erosion. Stern, Bahn und Planet sind zunächst die der Erde.'),
    t('Welt erzeugen'),
    () => {
      const o = { seed: form.seed, ocean: form.oceanPct / 100, grid: form.grid };
      void begin(
        () => randomWorld(o, (p) => (status.textContent = t('Die Karte entsteht … {p} %', { p: fmtNum(100 * p, 0) })), () => gone),
        (doc) => t('Zufallswelt mit Startwert {seed}: {o} % Ozean. Die Höhen sind Rauschen, keine Geologie.', {
          seed: o.seed, o: fmtNum(100 * oceanShare(makeGrid(doc.width, doc.height), doc.elevation, doc.seaLevelM), 1),
        }),
      );
    },
    field(t('Startwert'), seed),
    oceanField,
    field(t('Raster'), size),
  );

  choice('open', t('Datei öffnen'), t('Eine gespeicherte Weltdatei (.world) weiterbearbeiten. Eine leere Ozeanwelt legt „Neu“ in der Kopfzeile an.'), t('Datei wählen …'), () => cb.open());

  return () => {
    gone = true;
  };
}
