// Map editor on a GlobeViewer: pointer-to-stroke pipeline, brush cursor, tool palette, sea level, Ctrl+Z / Ctrl+Y.
// Contract: mountEditor(viewer, panelHost, regionHost = panelHost) wires the editor to store.world and returns a dispose function. A left
// drag with a paint tool is one stroke: every pointer event (coalesced ones included) is picked analytically and fed
// to the session's Stroker; the rows it wrote go to store.worldRowsChanged synchronously, so the Karte view
// recomposes exactly those rows in the same call (stamp plus compose is what the in-page timer measures). Sea level,
// undo and redo recompose the whole map. Every edit calls store.mapEdited() (badge "Klima veraltet"); nothing
// starts a model run. Statistics refresh at most once per animation frame. Tool settings survive a remount; the
// undo history belongs to the world document (session.ts).
// Regions (M12): the tools Region and Radieren are strokes on the regions raster (rows go out as 'regions'), Füllen
// is a click. Region edits never mark the climate stale (it ignores regions); they call store.regionsEdited() once
// per step (stroke end, fill, table operation, undo or redo of a region step), which the Karte view uses for labels
// and colours. The region table (regions-panel.ts) goes into regionHost.
// Test hook: window.__demiurg.editor while mounted: { timings (ms of stamp plus compose per pointer
// event that changed cells), hash(), regionHash() (regions raster and table), session() }.
import type { GlobeViewer } from '../globe/viewer';
import { GRID } from '../ui/colors';
import { store } from '../ui/store';
import { fmtNum } from '../i18n/format';
import { t } from '../i18n/t';
import { SERIES } from '../ui/colors';
import { fnv1a64, worldInputHash, type WorldDoc } from '../world';
import { planetRadiusM } from '../map';
import { cellKmText } from '../ui/cell-size';
import { buildPanel, type PanelSettings } from './panel';
import { buildRefineRow } from './refine';
import { buildRegionPanel } from './regions-panel';
import { sessionFor, type EditSession } from './session';

export { sessionFor } from './session';

export interface EditorHook {
  timings: number[];
  hash(): string;
  regionHash(): string;
  session(): EditSession;
}

const settings: PanelSettings = { tool: 'view', radiusKm: 300, strength: 0.5 };
/** Active region (by id) and the land lock; survive a remount like the tool settings. */
const regionSettings = { active: null as string | null, landOnly: true };
const REGION_STEPS = new Set(['region', 'erase', 'fill', 'create', 'rename', 'color', 'delete']);

/** Hash of the regions raster and table (what a save must keep). */
export function regionHash(d: WorldDoc): string {
  const m = d.regionMap;
  return fnv1a64(new Uint8Array(m.buffer, m.byteOffset, m.byteLength)) + ':' + fnv1a64(JSON.stringify([d.regions, d.retiredRegionIds ?? []]));
}
const MAX_TIMINGS = 4000;
const CURSOR = parseInt(GRID.slice(1), 16);

const editableTarget = (e: EventTarget | null): boolean =>
  e instanceof HTMLElement && (e.isContentEditable || e instanceof HTMLTextAreaElement || (e instanceof HTMLInputElement && e.type !== 'range'));

export function mountEditor(viewer: GlobeViewer, host: HTMLElement, regionHost: HTMLElement = host): () => void {
  const canvas = viewer.canvas;
  const session = () => sessionFor(store.world);
  const timings: number[] = [];
  let pointer: number | null = null;
  /** The session of the open stroke (the world may be replaced while the button is down). */
  let active: EditSession | null = null;
  let statsRaf = 0;
  let seaRaf = 0;
  let seaWanted: number | null = null;

  const panel = buildPanel(host, settings, store.world.seaLevelM, {
    tool: (tool) => {
      settings.tool = tool;
      viewer.setLeftDrag(tool === 'view' ? 'rotate' : 'none');
      if (tool === 'view') viewer.setCursor(null);
    },
    seaInput: (m) => {
      if (store.readOnly) return void scheduleStats(); // the refresh puts the slider back
      seaWanted = m;
      seaRaf ||= requestAnimationFrame(applySea);
    },
    seaCommit: () => {
      if (store.readOnly) return;
      if (seaWanted !== null) applySea();
      session().commitSeaLevel();
      scheduleStats();
    },
    undo: () => step(false),
    redo: () => step(true),
  });

  const refineRow = buildRefineRow(host);
  refineRow.refresh();

  const activeRegion = () => store.world.regions.find((r) => r.id === regionSettings.active) ?? null;
  let regionsRaf = 0;
  const regionPanel = buildRegionPanel(regionHost, {
    create: (name) => {
      if (store.readOnly) return;
      const used = new Set(store.world.regions.map((r) => r.color.toLowerCase()));
      const color = SERIES.find((c) => !used.has(c)) ?? SERIES[store.world.regions.length % SERIES.length];
      try {
        regionSettings.active = session().createRegion(name, color).id;
      } catch (e) {
        if (!(e instanceof RangeError)) throw e;
        return regionPanel.notice(t('Keine Region mehr frei: alle {n} Rasterwerte sind vergeben.', { n: fmtNum(65535, 0) }));
      }
      regionsChanged(null);
    },
    select: (id) => ((regionSettings.active = id), scheduleRegions()),
    rename: (id, name) => !store.readOnly && session().renameRegion(id, name) && regionsChanged(null),
    recolor: (id, color) => !store.readOnly && session().recolorRegion(id, color) && regionsChanged(null),
    show: (id) => {
      const r = store.world.regions.find((x) => x.id === id), st = r && session().regionStats().get(r.index);
      if (st) void viewer.flyToRegion(st);
    },
    remove: (id) => {
      if (store.readOnly || pointer !== null) return;
      const rows = session().deleteRegion(id);
      if (!rows) return;
      if (regionSettings.active === id) regionSettings.active = null;
      regionsChanged(rows);
    },
    landOnly: (on) => void (regionSettings.landOnly = on),
  });

  /** A region step happened: recompose its rows (if any), tell the Karte view, refresh the table. */
  function regionsChanged(rows: [number, number] | null): true {
    if (rows && rows[1] > rows[0]) store.worldRowsChanged(rows[0], rows[1], 'regions');
    store.regionsEdited();
    scheduleRegions();
    return true;
  }

  function scheduleRegions(): void {
    regionsRaf ||= requestAnimationFrame(() => {
      regionsRaf = 0;
      const d = store.world, s = session();
      if (regionSettings.active && !d.regions.some((r) => r.id === regionSettings.active)) regionSettings.active = null;
      const r = store.params.planet.radiusRE, km = planetRadiusM(r) / 1000; // the live radius, like the document bar
      regionPanel.refresh({
        regions: d.regions, stats: s.regionStats(), active: regionSettings.active, landOnly: regionSettings.landOnly,
        planetKm2: 4 * Math.PI * km * km, readOnly: store.readOnly,
        rows: d.height, cellKm: cellKmText(d.height, r),
      });
    });
  }

  function scheduleStats(): void {
    statsRaf ||= requestAnimationFrame(() => {
      statsRaf = 0;
      const s = session();
      panel.refresh({ ...s.stats(), seaLevelM: store.world.seaLevelM, canUndo: s.undo.canUndo, canRedo: s.undo.canRedo, climateReadsMap: store.params.planet.landMode === 'map' });
    });
  }

  function wholeMapChanged(): void {
    store.worldRowsChanged(0, store.world.height);
    store.mapEdited();
    scheduleStats();
  }

  function applySea(): void {
    cancelAnimationFrame(seaRaf);
    seaRaf = 0;
    const m = seaWanted;
    seaWanted = null;
    if (m !== null && session().setSeaLevel(m)) wholeMapChanged();
  }

  function step(redo: boolean): void {
    if (pointer !== null || store.readOnly) return;
    if (seaWanted !== null) applySea();
    const s = session();
    s.commitSeaLevel(); // an open sea-level step is closed first: it is then the step undone
    const label = redo ? s.undo.redoLabel : s.undo.undoLabel;
    if (!(redo ? s.redoStep() : s.undoStep())) return void scheduleStats();
    if (label !== null && REGION_STEPS.has(label)) regionsChanged([0, store.world.height]);
    else wholeMapChanged();
    scheduleStats();
  }

  const pickAt = (ev: PointerEvent) => {
    const r = canvas.getBoundingClientRect();
    return viewer.pick(ev.clientX - r.left, ev.clientY - r.top);
  };

  function paint(ev: PointerEvent): void {
    const p = pickAt(ev);
    if (!p) return;
    if (!active) return;
    const t0 = performance.now();
    const rows = active.strokeTo(p.latDeg, p.lonDeg);
    if (rows && active.inRegionStroke) return void store.worldRowsChanged(rows[0], rows[1], 'regions');
    if (rows) {
      store.worldRowsChanged(rows[0], rows[1]);
      timings.push(performance.now() - t0); // only events that stamped: an event between two dabs costs nothing
      if (timings.length > MAX_TIMINGS) timings.splice(0, timings.length - MAX_TIMINGS);
      store.mapEdited();
      scheduleStats();
    }
  }

  function showCursor(ev: PointerEvent): void {
    if (settings.tool === 'view') return;
    if (settings.tool === 'fill') return void viewer.setCursor(null); // a fill has no brush
    const p = pickAt(ev);
    viewer.setCursor(p ? { ...p, radiusDeg: session().radiusDeg(settings.radiusKm), color: CURSOR } : null);
  }

  const onDown = (ev: PointerEvent) => {
    if (settings.tool === 'view' || store.readOnly || ev.button !== 0 || pointer !== null || !pickAt(ev)) return;
    if (seaWanted !== null) applySea();
    const tool = settings.tool;
    const region = activeRegion();
    if ((tool === 'fill' || tool === 'region') && !region) return regionPanel.notice(t('Erst eine Region anlegen oder mit „Aktiv“ wählen; dann malt „Region“ sie und „Füllen“ füllt mit ihr.'));
    if (tool === 'fill') {
      const p = pickAt(ev);
      if (p && region) {
        const rows = session().fillRegion(p.latDeg, p.lonDeg, region.index, regionSettings.landOnly);
        if (rows) regionsChanged(rows);
      }
      return;
    }
    pointer = ev.pointerId;
    canvas.setPointerCapture(ev.pointerId);
    active = session();
    if (tool === 'region' || tool === 'erase')
      active.beginRegionStroke({ value: tool === 'erase' ? 0 : region!.index, radiusKm: settings.radiusKm, landOnly: regionSettings.landOnly });
    else active.beginStroke({ tool, radiusKm: settings.radiusKm, strength: settings.strength });
    paint(ev);
  };
  const onMove = (ev: PointerEvent) => {
    showCursor(ev);
    if (ev.pointerId !== pointer) return;
    const evs = typeof ev.getCoalescedEvents === 'function' ? ev.getCoalescedEvents() : [];
    for (const e of evs.length ? evs : [ev]) paint(e);
  };
  const onUp = (ev: PointerEvent) => {
    if (ev.pointerId !== pointer) return;
    pointer = null;
    if (canvas.hasPointerCapture(ev.pointerId)) canvas.releasePointerCapture(ev.pointerId);
    const wasRegion = active?.inRegionStroke ?? false;
    if (active?.endStroke() && wasRegion) regionsChanged(null);
    active = null;
    scheduleStats();
  };
  const onLeave = () => pointer === null && viewer.setCursor(null);
  const onKey = (ev: KeyboardEvent) => {
    if (!(ev.ctrlKey || ev.metaKey) || ev.altKey || editableTarget(ev.target)) return;
    const k = ev.key.toLowerCase();
    if (k === 'z' && !ev.shiftKey) step(false);
    else if (k === 'y' || (k === 'z' && ev.shiftKey)) step(true);
    else return;
    ev.preventDefault();
  };
  const onWorld = (rows: [number, number] | null) => {
    if (rows) return void scheduleStats();
    // the world was replaced: an open stroke ends where it is, in the old world's history
    active?.endStroke();
    active = null;
    refineRow.refresh();
    scheduleStats();
    scheduleRegions();
  };

  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onUp);
  canvas.addEventListener('pointerleave', onLeave);
  window.addEventListener('keydown', onKey);
  store.worldListeners.add(onWorld);
  // the land mode may change (sidebar, preset, "Neu berechnen"): the panel says whether the climate reads the map
  let shownMode = store.params.planet.landMode, shownRadius = store.params.planet.radiusRE;
  const unsubscribe = store.subscribe(() => {
    refineRow.refresh(); // the planet's radius may have changed
    if (store.params.planet.radiusRE !== shownRadius) {
      shownRadius = store.params.planet.radiusRE;
      scheduleRegions(); // areas and cell size in km
    }
    if (store.params.planet.landMode === shownMode) return;
    shownMode = store.params.planet.landMode;
    scheduleStats();
  });
  viewer.setLeftDrag(settings.tool === 'view' ? 'rotate' : 'none');
  scheduleStats();
  scheduleRegions();
  (window.__demiurg ??= { globe: null }).editor = { timings, hash: () => worldInputHash(store.world), regionHash: () => regionHash(store.world), session };

  return () => {
    active?.endStroke();
    session().commitSeaLevel();
    cancelAnimationFrame(statsRaf);
    cancelAnimationFrame(regionsRaf);
    cancelAnimationFrame(seaRaf);
    canvas.removeEventListener('pointerdown', onDown);
    canvas.removeEventListener('pointermove', onMove);
    canvas.removeEventListener('pointerup', onUp);
    canvas.removeEventListener('pointercancel', onUp);
    canvas.removeEventListener('pointerleave', onLeave);
    window.removeEventListener('keydown', onKey);
    store.worldListeners.delete(onWorld);
    unsubscribe();
    if (window.__demiurg) window.__demiurg.editor = null;
  };
}
