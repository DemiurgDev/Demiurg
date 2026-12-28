// Karte tab: the world document's elevation on the GlobeViewer, as terrain tint and hillshade from the compositor
// (src/map/compose.ts), with the map editor (src/editor) above it. Evenly lit (no day and night), hover shows
// latitude, longitude and elevation.
// Follows store.world: a new world rebuilds the texture, store.worldRowsChanged(j0, j1) recomposes only the
// affected rows and hands them to viewer.updateRows (partial upload; the viewer falls back to a full upload when
// many rows change at once). A change of the whole map (sea level, undo, region table) is redrawn a slice per frame
// (./sweep.ts): a 2880 × 1440 map takes about 40 ms. Grids wider than the GPU texture limit are shown resampled (nearest cell).
// Layers: Gelände (the terrain above) or one of the climate layers of src/three/karte-layers.ts (temperature per
// model month, thermal zone, sea ice). The climate layers show store.fields, which are built with a model result
// and never while the map is edited; the first edit therefore switches back to Gelände, so that the brush stays
// visible. When a climate layer has no fields or old ones, a button [data-action="fields-run"] starts a plain
// model run, which builds them. The layer buttons lie on the globe (top right) and carry data-layer, the month
// buttons data-month.
// Regions (M12): on the terrain the compositor tints them and draws their borders; on a climate layer only the
// borders are drawn over the climate image (its colours carry the data). Borders are dark, light where the colour
// underneath is dark (deep ocean, cold temperatures). Region edits ('regions' rows) recompose
// only those rows and keep the climate layer; a table change (colour, new, delete) rebuilds the colour table and
// recomposes the whole image. Labels: src/three/region-labels.ts. Hover names the region under the pointer.
// Test hook: window.__demiurg.karte is the viewer while the tab is open, null afterwards.
import { mountEditor, sessionFor } from '../editor';
import { GlobeViewer } from '../globe/viewer';
import { t } from '../i18n/t';
import { fmtNum } from '../i18n/format';
import {
  HILLSHADE_EXAGGERATION, affectedRows, cellAt, composeImage, composeRows, displayHeight, displayRowsFor, drawRegions,
  makeGrid, planetRadiusM, regionLut, resampleElevation, resampleLayer, type ComposeOptions, type ComposeSource, type Grid,
  type RegionStyle, type RgbaPixels,
} from '../map';
import { colorBar, fmtLat } from '../ui/charts';
import { GRID, INK, hexToRgb, terrainPalette } from '../ui/colors';
import { cellDegText } from '../ui/cell-size';
import { store } from '../ui/store';
import { card, el } from '../ui/views/common';
import type { Region, WorldDoc } from '../world';
import { resampleRgba } from '../climate2d';
import { MONTHLY, climateHover, climateImage, climateLegend, climateNote, climatePanel, layerOptions, type ClimateLayer, type Layer } from './karte-layers';
import { mountRegionLabels } from './region-labels';
import { RowSweep } from './sweep';

/** Share of a region's colour over the terrain tint. */
const REGION_TINT = 0.45;

const fmtLon = (lon: number): string =>
  Math.abs(lon) < 0.05 || Math.abs(lon) > 179.95 ? `${fmtNum(Math.abs(lon), 1)}°` : `${fmtNum(Math.abs(lon), 1)}° ${lon > 0 ? t('O') : t('W')}`;

/** Any land? (A plain loop: it runs after every whole-map change, and an all-ocean world is the slow case.) */
function hasLand(doc: WorldDoc): boolean {
  const e = doc.elevation, sea = doc.seaLevelM;
  for (let k = 0; k < e.length; k++) if (e[k] > sea) return true;
  return false;
}

interface Shown {
  doc: WorldDoc;
  grid: Grid;
  /** What is composed: the world itself or its resampled copy. */
  src: ComposeSource;
  resampled: { grid: Grid; elevation: Int16Array } | null;
  img: RgbaPixels;
  /** hasLand(doc) when the picture was last complete. */
  land: boolean;
  opts: ComposeOptions & { regions: RegionStyle };
  /** The region table the colour table was built from (replaced, never mutated, by every table change). */
  table: readonly Region[];
  /** Pixels of the climate image without borders, or null on the terrain. */
  base: Uint8Array | null;
}

export function mount(root: HTMLElement): () => void {
  const palette = terrainPalette();
  const c = card(
    t('Karte'),
    t('Die Höhen der Weltdatei auf dem Globus: Meer blau nach Tiefe, Land orange nach Höhe über dem Meeresspiegel, mit Schummerung (Licht von Nordwesten, {x}-fach überhöht). Mit den Werkzeugen darüber malst du Land, Meer und Relief. Ins Klima geht die Karte ein, wenn die Landverteilung „aus der Karte“ ist: dann zählt ihr Landanteil je Breitenband; das Modell rechnet weiter zonale Mittel. Die Ebenen Temperatur, Klimazone und Meereis zeigen das Ergebnis je Zelle als Diagnose (Küstenlage und Höhe aus der Karte); sie entstehen mit jedem Klimalauf, und beim Malen schaltet die Ansicht auf Gelände zurück.', { x: fmtNum(HILLSHADE_EXAGGERATION, 0) }),
  );
  const wrap = el('div', 'three-wrap');
  const overlay = el('div', 'three-overlay');
  overlay.style.whiteSpace = 'pre-line';
  wrap.append(overlay);
  const info = el('p', 'note');
  info.style.whiteSpace = 'pre-line';
  const legend = el('div', 'controls-row');
  const terrainLegend = (): HTMLElement[] => [
    colorBar(palette.ocean, [0, 2000, 4000, 6000, 8000], (v) => fmtNum(v, 0), t('Meerestiefe (m)')),
    colorBar(palette.land, [0, 1500, 3000, 4500, 6000], (v) => fmtNum(v, 0), t('Höhe über dem Meer (m)')),
  ];
  const tools = el('div');
  // the layer choice lies on the globe (top right): no layout shift, and it is in view whenever the globe is
  const layerRow = el('div', 'three-layers');
  const layerNote = el('p', 'note');
  layerNote.style.whiteSpace = 'pre-line';
  const layerPanel = el('div');
  wrap.append(layerRow);
  const regionBox = el('div');
  c.append(tools, wrap, legend, layerNote, layerPanel, regionBox, info);
  root.append(c);

  /** The climate layer on screen, or null while the terrain is (also when a climate layer is picked but has no fields). */
  let climate: ClimateLayer | null = null;

  function setLayer(layer: Layer, month = store.ui.karteMonth): void {
    store.ui.karteLayer = layer;
    store.ui.karteMonth = month;
    build();
  }

  function layerControls(): void {
    const layer = store.ui.karteLayer;
    layerRow.replaceChildren();
    const seg = el('div', 'seg');
    for (const o of layerOptions()) {
      const b = el('button', o.value === layer ? 'on' : '', o.label);
      b.dataset.layer = o.value;
      b.addEventListener('click', () => setLayer(o.value));
      seg.append(b);
    }
    seg.title = t('Ebene');
    layerRow.append(seg);
    if (MONTHLY.includes(layer)) {
      const months = el('div', 'seg');
      for (let m = 0; m < 12; m++) {
        const b = el('button', m === store.ui.karteMonth ? 'on' : '', fmtNum(m + 1, 0));
        b.dataset.month = String(m);
        b.addEventListener('click', () => setLayer(layer, m));
        months.append(b);
      }
      months.title = t('Monat');
      layerRow.append(months);
    }
    const f = store.fields;
    // no fields for this map, or fields of the map before an edit: a run builds them (never an edit)
    if (layer !== 'terrain' && !store.busy && (!climate || store.fieldsStale)) {
      const run = el('button', undefined, t('Klima rechnen'));
      run.dataset.action = 'fields-run';
      run.title = t('Rechnet das Klima mit den aktuellen Werten neu und baut dabei die Ebenen für die Karte, wie sie jetzt ist.');
      // with the land read from the map this is the header's "Neu berechnen" (the snowball margin follows); else a plain run
      run.addEventListener('click', () => (store.params.planet.landMode === 'map' ? store.recomputeFromMap() : store.recompute(0)));
      layerRow.append(run);
    }
    legend.replaceChildren(...(climate ? climateLegend(climate) : terrainLegend()));
    const panel = climate && f ? climatePanel(climate, f) : null;
    layerPanel.replaceChildren(...(panel ? [panel] : []));
    if (climate && f) layerNote.textContent = climateNote(climate, f, store.fieldsStale, store.params.planet.landMode === 'map');
    else if (layer !== 'terrain') layerNote.textContent = store.busy
      ? t('Das Klima wird gerade gerechnet; die Ebene erscheint mit dem Ergebnis. Bis dahin: Gelände.')
      : t('Für diese Karte gibt es noch keine Klimafelder (sie entstehen mit einem Klimalauf, nicht beim Malen). „Klima rechnen“ baut sie. Bis dahin: Gelände.');
    else layerNote.textContent = '';
  }

  const viewer = new GlobeViewer();
  viewer.mount(wrap);
  viewer.setSunRing({ sun: [1, 0, 0], night: 1 }); // evenly lit: the map is not a moment in time
  (window.__demiurg ??= { globe: null }).karte = viewer;

  let shown: Shown | null = null;
  const labels = mountRegionLabels(viewer, wrap, () => ({ regions: store.world.regions, stats: sessionFor(store.world).regionStats() }));

  /** Whole-map changes: resamples (on a small GPU) and recomposes the rows, a slice per frame. */
  const sweep = new RowSweep((a, b) => {
    const s = shown;
    if (!s) return;
    if (s.resampled) {
      const h = s.src.grid.height, [r0, r1] = affectedRows(s.src.grid, a, b); // a row's shade and borders read its neighbours
      resampleElevation(s.grid, s.doc.elevation, h, s.resampled, r0, r1);
      resampleLayer(s.grid, s.doc.regionMap, h, s.src.regions as Uint16Array, r0, r1);
    }
    recompose(s, a, b);
  }, () => {
    if (!shown) return;
    shown.land = hasLand(shown.doc);
    describe(shown);
  });

  function build(): void {
    sweep.cancel();
    const doc = store.world;
    const grid = makeGrid(doc.width, doc.height);
    const h = displayHeight(doc.height, viewer.maxTextureSize);
    const resampled = h < doc.height ? resampleElevation(grid, doc.elevation, h) : null;
    const regions = resampled ? resampleLayer(grid, doc.regionMap, h) : doc.regionMap;
    const src: ComposeSource = resampled ? { ...resampled, seaLevelM: doc.seaLevelM, regions } : { grid, elevation: doc.elevation, seaLevelM: doc.seaLevelM, regions };
    const style: RegionStyle = { lut: regionLut(doc.regions), tint: REGION_TINT, border: hexToRgb(INK), borderLight: hexToRgb(GRID) };
    const opts = { palette, radiusM: planetRadiusM(doc.params.planet.radiusRE), regions: style };
    const layer = store.ui.karteLayer;
    const f = store.fields;
    // fields of another grid (a world replaced before its first result) cannot be shown on this one
    climate = layer !== 'terrain' && f && f.d.grid.width === doc.width && f.d.grid.height === doc.height ? layer : null;
    const img = climate && f ? resampleRgba(climateImage(f, climate, store.ui.karteMonth), h) : composeImage(src, opts);
    const base = climate ? img.data.slice() : null;
    if (base) drawRegions(src.grid, regions, style, img.data, 0, h, false);
    viewer.setMapTexture(img);
    shown = { doc, grid, src, resampled, img, land: hasLand(doc), opts, table: doc.regions, base };
    describe(shown);
    layerControls();
    labels.refresh();
  }

  /** Recomposes display rows [a, b) of the shown image (terrain with regions, or climate base plus borders). */
  function recompose(s: Shown, a: number, b: number): void {
    if (s.base) {
      const w4 = 4 * s.src.grid.width;
      s.img.data.set(s.base.subarray(a * w4, b * w4), a * w4);
      drawRegions(s.src.grid, s.src.regions!, s.opts.regions, s.img.data, a, b, false);
    } else composeRows(s.src, s.opts, s.img.data, a, b);
    viewer.updateRows(a, b);
  }

  /** Region rows [j0, j1) of the world changed: resample them if needed and recompose (the climate layer stays). */
  function regionRowsChanged(j0: number, j1: number): void {
    const s = shown;
    if (!s || s.doc !== store.world) return build();
    if (j0 <= 0 && j1 >= s.grid.height) return sweep.restart(s.src.grid.height);
    let [a, b] = [j0, j1];
    if (s.resampled) {
      [a, b] = displayRowsFor(s.grid.height, s.src.grid.height, j0, j1);
      resampleLayer(s.grid, s.doc.regionMap, s.src.grid.height, s.src.regions as Uint16Array, a, b);
    }
    if (b <= a) return;
    const [c0, c1] = affectedRows(s.src.grid, a, b);
    recompose(s, c0, c1);
  }

  /** After a region step: a new table gets a new colour table and a whole recompose; the labels follow. */
  function regionsEdited(): void {
    const s = shown;
    if (!s || s.doc !== store.world) return build();
    if (s.table !== s.doc.regions) {
      s.table = s.doc.regions;
      s.opts.regions.lut = regionLut(s.doc.regions);
      sweep.restart(s.src.grid.height);
    }
    labels.refresh();
  }

  function describe(s: Shown): void {
    const { doc, src, resampled } = s;
    const lines = [
      t('Raster {w} × {h} ({d}° je Zelle) · Meeresspiegel {sea} m', {
        w: fmtNum(doc.width, 0), h: fmtNum(doc.height, 0), d: cellDegText(doc.height), sea: fmtNum(doc.seaLevelM, 0),
      }),
    ];
    if (store.readOnly) lines.push(t('Schreibgeschützt: die Datei stammt aus einer neueren Demiurg-Version. Malen und Speichern sind gesperrt.'));
    if (!s.land) lines.push(t('Kein Land über dem Meeresspiegel: eine neue Welt ist überall Ozean.'));
    if (!(doc.params.planet.radiusRE > 0)) lines.push(t('Der Planetenradius der Welt ist ungültig; die Schummerung rechnet mit dem Erdradius.'));
    if (resampled) lines.push(t('Angezeigt mit {w} × {h} Zellen (Grenze der Grafikkarte), nächste Zelle.', { w: fmtNum(src.grid.width, 0), h: fmtNum(src.grid.height, 0) }));
    info.textContent = lines.join('\n');
  }

  function rowsChanged(j0: number, j1: number): void {
    const s = shown;
    if (climate) store.ui.karteLayer = 'terrain'; // an edit under a climate layer would be invisible: back to the terrain
    if (!s || s.doc !== store.world || climate) return build();
    s.src.seaLevelM = s.doc.seaLevelM; // the editor moved the sea level: it says that every row changed
    if (j0 <= 0 && j1 >= s.grid.height) {
      describe(s); // the level at once: during a drag the sweep starts anew with every step and is done only after it
      return sweep.restart(s.src.grid.height);
    }
    let [a, b] = [j0, j1];
    if (s.resampled) {
      [a, b] = displayRowsFor(s.grid.height, s.src.grid.height, j0, j1);
      resampleElevation(s.grid, s.doc.elevation, s.src.grid.height, s.resampled, a, b);
    }
    if (b <= a) return;
    const [c0, c1] = affectedRows(s.src.grid, a, b);
    composeRows(s.src, s.opts, s.img.data, c0, c1);
    viewer.updateRows(c0, c1);
  }

  const onWorld = (rows: [number, number] | null, what?: 'map' | 'regions') =>
    rows ? (what === 'regions' ? regionRowsChanged(rows[0], rows[1]) : rowsChanged(rows[0], rows[1])) : build();
  store.worldListeners.add(onWorld);
  store.regionListeners.add(regionsEdited);
  // a new model result: new fields (main.ts fires this for the 3D tabs instead of rebuilding them)
  const onResult = () => (store.ui.karteLayer === 'terrain' ? layerControls() : build());
  window.addEventListener('demiurg-result', onResult);
  // run state (busy, failed, fields stale): the controls and the note follow it without a rebuild of the globe
  const runState = (): string => `${store.busy}|${!!store.fields}|${store.fieldsStale}|${store.error}`;
  let lastRun = runState();
  const offStore = store.subscribe(() => {
    const now = runState();
    if (now === lastRun) return;
    lastRun = now;
    layerControls();
  });
  build();

  const onMove = (ev: PointerEvent) => {
    const s = shown;
    const r = viewer.canvas.getBoundingClientRect();
    const p = s ? viewer.pick(ev.clientX - r.left, ev.clientY - r.top) : null;
    if (!s || !p) return void (overlay.textContent = t('Zeiger auf den Globus: Höhe ablesen'));
    const cell = cellAt(s.grid, p.latDeg, p.lonDeg).index, ri = s.doc.regionMap[cell];
    const region = ri ? s.doc.regions.find((r) => r.index === ri) : undefined;
    const where = `${fmtLat(p.latDeg)} · ${fmtLon(p.lonDeg)}${region ? ' · ' + region.name : ''}`;
    if (climate && store.fields) {
      overlay.textContent = `${where}\n${climateHover(store.fields, climate, store.ui.karteMonth, p.latDeg, p.lonDeg)}`;
      return;
    }
    const z = s.doc.elevation[cell];
    const d = z - s.doc.seaLevelM;
    const rel = d > 0 ? t('{d} m über dem Meer', { d: fmtNum(d, 0) }) : t('{d} m unter dem Meeresspiegel', { d: fmtNum(-d, 0) });
    overlay.textContent = `${where}\n${t('Höhe {z} m', { z: fmtNum(z, 0) })} · ${rel}`;
  };
  viewer.canvas.addEventListener('pointermove', onMove);
  overlay.textContent = t('Zeiger auf den Globus: Höhe ablesen');
  const disposeEditor = mountEditor(viewer, tools, regionBox);

  return () => {
    sweep.cancel();
    disposeEditor();
    store.worldListeners.delete(onWorld);
    store.regionListeners.delete(regionsEdited);
    labels.dispose();
    window.removeEventListener('demiurg-result', onResult);
    offStore();
    viewer.canvas.removeEventListener('pointermove', onMove);
    viewer.dispose();
    if (window.__demiurg) window.__demiurg.karte = null;
  };
}
