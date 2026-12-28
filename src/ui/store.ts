// Anwendungszustand und Anbindung an die Klima-Worker.
import { t } from '../i18n/t';
import type { CheckpointConfig, ClimateResult } from '../model/analysis';
import { cloneParams, earthPreset, type Params } from '../model/params';
import { CHANGED_SUFFIX } from '../presets/demo';
import ClimateWorker from '../worker/climate.worker.ts?worker&inline';
import type { WorkerRequest, WorkerResponse } from '../worker/protocol';
import type { RingScanResult } from '../model/ringscan';
import type { Margin } from '../model/margin';
import { xUnavailable, type StabilityMap, type StabilityOptions, type StabilityX } from '../model/stability';
import defaultCheckpoints from '../../config/pruefpunkte.json';
import { GRID_ROWS } from '../io/documents';
import { refineWorld } from '../map';
import { createWorld, decodeWorld, drawSeed, worldInputHash, worldMapHash, type WorldDoc } from '../world';
import {
  FETCH_DEFAULTS, bandTables, continentality, deriveSurface, encodeClimateCache, humidityBelts, moistureMarch, prepareDownscale, prepareMoisture,
  type Downscale, type March, type Moisture,
} from '../climate2d';
import { R_EARTH_KM } from '../model/constants';
import type { SurfaceInput } from '../model/surface';

type Listener = () => void;

/** Pause after the last map edit before the map is hashed again (a hash of 2880 × 1440 cells takes about 11 ms). */
const EDIT_HASH_MS = 150;

/**
 * The 2D fields (coupling stage B, src/climate2d) of the shown result on the map as it was when that result's run
 * started (`mapHash`: its worldMapHash; `d.src` is a copy of that map). `inputHash` is the run's worldInputHash,
 * or '' when the result is a cycle-year selection (no cache is written for it). `ms`: time to build them on the
 * main thread.
 */
export interface Fields {
  d: Downscale;
  /** The moisture index of the same run on the same map (src/climate2d/moisture.ts, experimental). */
  moisture: Moisture;
  mapHash: string;
  inputHash: string;
  belts: { hadleyDeg: number; ferrelDeg: number };
  ms: number;
}

export interface Stability {
  margin: Margin;
  earth: Margin;
  forKey: string;
}

class Store {
  params: Params = earthPreset();
  result: ClimateResult | null = null;
  /** Erde als Vergleich (einmal gerechnet) */
  reference: ClimateResult | null = null;
  /** The checkpoint set of the world, else the standard one; it travels with the world file (setCheckpoints). */
  get checkpoints(): CheckpointConfig {
    return this.world.checkpoints?.config ?? (defaultCheckpoints as CheckpointConfig);
  }
  get checkpointSource(): string {
    return this.world.checkpoints?.source ?? 'config/pruefpunkte.json';
  }
  ringLightThresholdLux = 0.05;
  busy = false;
  lastMs = 0;
  error = '';
  stability: Stability | null = null;
  stabilityBusy = false;
  ringScan: { key: string; result: RingScanResult } | null = null;
  ringScanBusy = false;
  /** tipping-threshold map (tab Stabilität); forKey = the params it was computed for */
  stabMap: { map: StabilityMap; forKey: string; ms: number } | null = null;
  stabMapBusy = false;
  stabMapProgress = { done: 0, total: 0 };
  stabMapError = '';
  /** progress listeners of the open Stabilität view: progress must not rebuild the whole view */
  readonly stabMapProgressListeners = new Set<() => void>();
  /**
   * The world document (map, regions). Until a file is opened it is a new world: all ocean, with the parameters the
   * app started with. store.params is the live copy of its model parameters: opening a world sets store.params from
   * the file (replace), and world.params follows store.params (before every run, and in syncParams before every save).
   */
  world: WorldDoc = createWorld({ params: cloneParams(this.params), height: GRID_ROWS.normal, seed: drawSeed() });
  /**
   * Map and climate (coupling A). The model reads the map only when params.planet.landMode is 'map', and then only
   * through deriveSurface (land fraction per band). Every run reads the map as it is when the run starts; an edit
   * of the map never starts a run. world.params and the map are one input: worldInputHash(world) names it.
   *
   * mapStale: the map is not the climate's map (badge and button "Neu berechnen"). It compares map hashes
   * (worldMapHash: grid, sea level, elevation), so an undo back to that map clears it. The climate's map is the map
   * of the last finished run that read the map, or, when no such run came after it, the map as the world was
   * opened or set. A run that does not read the map (land mode not 'map') leaves it alone: the badge then reads
   * "Karte nicht im Klima" and stays until the map is undone or a run reads the map.
   * The snowball margin and the stability map belong to the shown climate: they use the climate's map
   * (climateSurface), not a map edited since.
   */
  mapStale = false;
  /** worldMapHash of the world's map; an edit sets it after EDIT_HASH_MS without a further edit. */
  mapHash = worldMapHash(this.world);
  /** worldMapHash of the map the shown climate belongs to. */
  private climateMapHash = this.mapHash;
  /** The surface of that map when a run read it; undefined: derive it from the world (the map is then that map). */
  private climateSurface: SurfaceInput | undefined;
  /** worldInputHash (parameters, sea level, elevation) of the run behind `result`; '' until the first result. */
  resultInputHash = '';
  /**
   * Stage B: the 2D fields of the shown result, or null (no result yet, the map was edited while the run was under
   * way, or the fields could not be built). They are built when a result arrives, never on a map edit: after an
   * edit they stay the fields of the map before it (fieldsStale) until the next result.
   */
  fields: Fields | null = null;
  /** The cache entry encoded for the fields `of` (encoding takes some ms; a save may come often). */
  private cacheMemo: { of: Downscale; cache: Record<string, unknown> } | null = null;
  /** w of the last build and what it was built from: a run that changes neither the map nor the belts reuses it. */
  private wMemo: { key: string; w: Float32Array; march: March } | null = null;
  /** What each run that was started read: its input hash, its map hash (null: it did not read the map), the map's hash at its start. */
  private runs = new Map<number, { inputHash: string; mapHash: string | null; surface: SurfaceInput | undefined; mapAtStart: string }>();
  private hashTimer: number | undefined;
  /** The snowball margin follows once the runs have settled (button "Neu berechnen"). */
  private marginAfterRun = false;
  private stabilityAgain = false;
  /** Messages posted to any climate worker so far (test hook: an edit must leave it unchanged). */
  workerPosts = 0;
  /**
   * Listeners of the open Karte view: null = world replaced, [j0, j1) = those rows changed in place; `what` says
   * which layer ('map' = elevation or sea level, 'regions' = the regions raster).
   */
  readonly worldListeners = new Set<(rows: [number, number] | null, what?: 'map' | 'regions') => void>();
  /** Listeners of region changes (table or raster, after a stroke, fill, table operation, undo or redo). */
  readonly regionListeners = new Set<() => void>();
  /** Ansichtszustand */
  ui = {
    tab: 'klima',
    heatField: 'temp',
    heatColumn: 'binnen' as 'meer' | 'land' | 'kueste' | 'binnen' | 'zonal',
    profileColumn: 'binnen' as 'meer' | 'land' | 'kueste' | 'binnen' | 'zonal',
    day: 0,
    hour: 12,
    skyLat: 40,
    stabX: 'tilt' as StabilityX,
    /** Karte tab: the layer shown and the model month (0..11) of the monthly layers. */
    karteLayer: 'terrain' as 'terrain' | 'temp' | 'zone' | 'ice' | 'moist' | 'dryzone',
    karteMonth: 0,
  };

  private listeners = new Set<Listener>();
  private worker: Worker;
  private refWorker: Worker;
  private stabWorker: Worker | null = null;
  private mapWorker: Worker | null = null;
  private nextId = 1;
  private inFlight = 0;
  private pending: WorkerRequest | null = null;
  private timer: number | undefined;
  /** `timer` is the timer of a full run (recompute), not of a cycle selection. */
  private runTimer = false;

  constructor() {
    this.worker = new ClimateWorker();
    this.worker.onmessage = (ev: MessageEvent<WorkerResponse>) => this.onMessage(ev.data);
    this.refWorker = new ClimateWorker();
    this.refWorker.onmessage = (ev: MessageEvent<WorkerResponse>) => {
      if (ev.data.type === 'result') {
        this.reference = ev.data.result;
        this.emit();
      }
    };
    this.post(this.refWorker, {
      type: 'run',
      id: 0,
      params: earthPreset(),
      checkpoints: this.checkpoints,
      ringLightThresholdLux: this.ringLightThresholdLux,
    } satisfies WorkerRequest);
  }

  subscribe(f: Listener): () => void {
    this.listeners.add(f);
    return () => this.listeners.delete(f);
  }

  emit(): void {
    for (const f of this.listeners) f();
  }

  /**
   * Replaces the world document without a run. With land mode 'map' the shown climate stays the climate of the
   * map it was computed from, so the badge shows when the new map differs; otherwise the new map is the baseline.
   */
  setWorld(doc: WorldDoc): void {
    this.world = doc;
    window.clearTimeout(this.hashTimer);
    this.mapHash = worldMapHash(doc);
    if (this.params.planet.landMode !== 'map') {
      this.climateMapHash = this.mapHash;
      this.climateSurface = undefined;
    }
    this.mapStale = this.mapHash !== this.climateMapHash;
    for (const f of this.worldListeners) f(null);
  }

  /** The surface the model reads from the map now; undefined when the land mode is not 'map'. */
  surface(): SurfaceInput | undefined {
    return this.params.planet.landMode === 'map' ? deriveSurface(this.world) : undefined;
  }

  /** The surface of the shown climate's map (for the margin and the stability map); undefined when not 'map'. */
  private surfaceOfClimate(): SurfaceInput | undefined {
    if (this.params.planet.landMode !== 'map') return undefined;
    // the shown result did not read a map (no run yet, or its land mode was another): the coming run reads the
    // world's map, and so does this; the key then names that map (mapKeyPart)
    return this.climateSurface ?? deriveSurface(this.world);
  }

  /** The world is a file newer than this app: the map editor refuses edits, nothing is saved. */
  readOnly = false;

  /** Called whenever the user edits the document (map or parameters); the document manager sets it (src/io). */
  onDocEdited: (() => void) | null = null;

  /** Makes `doc` the world and `params` the live model parameters; the climate recomputes for them. */
  replace(doc: WorldDoc, params: Params, readOnly = false): void {
    this.readOnly = readOnly;
    this.setWorld(doc);
    // the run for the new world starts now and reads this map
    this.climateMapHash = this.mapHash;
    this.climateSurface = undefined;
    this.mapStale = false;
    this.setParams(params);
  }

  /**
   * Replaces the world by itself on a grid of `rows` rows (src/map/resample.ts): an unsaved change of the document,
   * with a new undo history. The climate is computed again for it. False for a read-only world.
   */
  refine(rows: number): boolean {
    if (this.readOnly) return false;
    this.world.params = cloneParams(this.params);
    this.replace(refineWorld(this.world, rows), this.params);
    this.docEdited();
    return true;
  }

  /** world.params := the live model parameters, world.cache := (unless `cache` is false: a draft) the fields when they belong to exactly this world (what a save writes). */
  syncParams(cache = true): void {
    this.world.params = cloneParams(this.params);
    const f = cache ? this.fields : null;
    // the map comparison first: after a map edit it spares the draft the input hash (~30 ms at 2880 × 1440)
    if (f && f.inputHash !== '' && !this.fieldsStale && f.inputHash === worldInputHash(this.world)) {
      // always this app's own encoding of these fields, never a cache found in the file (it may be of another version)
      if (this.cacheMemo?.of !== f.d) this.cacheMemo = { of: f.d, cache: encodeClimateCache(f.d, { inputHash: f.inputHash, belts: f.belts, fetch: FETCH_DEFAULTS }) };
      this.world.cache = this.cacheMemo.cache;
    } else delete this.world.cache; // a cache of another input is dead weight in the file, and any in a draft
  }

  /** The fields are not those of the map as it is now (it was edited since their run started, and not undone). */
  get fieldsStale(): boolean {
    return !!this.fields && (this.hashTimer !== undefined || this.fields.mapHash !== this.mapHash);
  }

  /**
   * Builds the fields of `result` on the world's map. `runMap` is the hash of the map the result belongs to,
   * `mapNow` the hash of the map as it is: when they differ (an edit while the run was under way) there are no
   * fields until the next result, because the old climate on the new map would lie.
   */
  private buildFields(result: ClimateResult, runMap: string | undefined, mapNow: string, inputHash: string): void {
    this.fields = null;
    if (runMap !== mapNow) return;
    try {
      const t0 = performance.now();
      // a copy of the map: later edits change world.elevation in place, the fields must stay those of this run
      const w0 = this.world;
      const doc = { width: w0.width, height: w0.height, elevation: w0.elevation.slice(), seaLevelM: w0.seaLevelM };
      const belts = { hadleyDeg: result.hadleyDeg, ferrelDeg: result.ferrelDeg };
      const humidity = humidityBelts(result, this.params.model.rainBeltHalfWidth);
      const radiusKm = this.params.planet.radiusRE * R_EARTH_KM;
      const reach = result.monsoonMonthly;
      const key = `${mapNow}|${belts.hadleyDeg}|${belts.ferrelDeg}|${radiusKm}|${Math.min(...reach)}|${Math.max(...reach)}`;
      if (this.wMemo?.key !== key) this.wMemo = { key, w: continentality(doc, radiusKm, belts), march: moistureMarch(doc, radiusKm, humidity) };
      const d = prepareDownscale(doc, this.wMemo.w, bandTables(result));
      const moisture = prepareMoisture(doc, this.wMemo.march, humidity);
      this.fields = { d, moisture, mapHash: mapNow, inputHash, belts, ms: performance.now() - t0 };
    } catch {
      this.fields = null; // e.g. a result with non-finite columns: the layers then say that there are no fields
    }
  }

  /** The user edited the document: map, sea level, parameters or preset. */
  docEdited(): void {
    this.onDocEdited?.();
  }

  /** Decodes `.world` bytes and makes them the world; returns the reader's warnings. Throws WorldError on bad bytes. */
  loadWorld(bytes: Uint8Array): string[] {
    const r = decodeWorld(bytes);
    this.setWorld(r.doc);
    return r.warnings;
  }

  /** Rows j0 ≤ j < j1 of the current world's elevation ('map') or regions raster were changed in place. */
  worldRowsChanged(j0: number, j1: number, what: 'map' | 'regions' = 'map'): void {
    for (const f of this.worldListeners) f([j0, j1], what);
  }

  /** The user changed regions (table or raster): the document is edited, the climate is not stale (it ignores regions). */
  regionsEdited(): void {
    this.docEdited();
    for (const f of this.regionListeners) f();
  }

  /**
   * The user edited the map (a stroke, the sea level, an undo): marks the climate stale, starts no run. Called per
   * pointer event, so the hash that may take the mark back (an undo to the climate's map) waits for a pause.
   */
  mapEdited(): void {
    this.docEdited();
    window.clearTimeout(this.hashTimer);
    this.hashTimer = window.setTimeout(() => this.rehashMap(), EDIT_HASH_MS);
    if (this.mapStale) return;
    this.mapStale = true;
    this.emit();
  }

  /** Brings mapHash and mapStale up to the map as it is. */
  private rehashMap(): void {
    window.clearTimeout(this.hashTimer);
    this.hashTimer = undefined;
    const hash = worldMapHash(this.world);
    const stale = hash !== this.climateMapHash;
    if (hash === this.mapHash && stale === this.mapStale) return;
    this.mapHash = hash;
    this.mapStale = stale;
    this.emit();
  }

  private post(w: Worker, msg: WorkerRequest): void {
    this.workerPosts++;
    w.postMessage(msg);
  }

  private send(req: WorkerRequest): void {
    if (this.inFlight) {
      // a waiting run is never displaced by a cycle selection: the run takes the selected phase with it
      if (req.type === 'year' && this.pending?.type === 'run') this.pending.params.guest.cyclePhase = req.cyclePhase;
      else this.pending = req;
      return;
    }
    this.inFlight = req.id;
    this.busy = true;
    this.emit();
    this.post(this.worker, req);
  }

  private onMessage(msg: WorkerResponse): void {
    const run = this.runs.get(msg.id); // a 'year' request has none: it re-reads the run before it
    if (msg.type === 'result') {
      // a year of another length has another number of days: keep the season, not the day number
      const was = this.result?.days ?? msg.result.days;
      if (was !== msg.result.days) this.ui.day = Math.min(msg.result.days - 1, Math.round((this.ui.day * msg.result.days) / was));
      this.result = msg.result;
      this.lastMs = msg.ms;
      this.error = '';
      const mapNow = this.hashTimer !== undefined ? worldMapHash(this.world) : this.mapHash; // an edit may be under way
      // a cycle-year selection re-reads the run before it: same map, so the fields follow when they were current
      this.buildFields(msg.result, run ? run.mapAtStart : this.fields?.mapHash, mapNow, run ? run.inputHash : '');
      if (run) {
        this.resultInputHash = run.inputHash;
        // a run that did not read the map leaves the stale baseline alone, but the climate has no surface then
        this.climateSurface = run.surface;
        if (run.mapHash !== null) this.climateMapHash = run.mapHash;
        this.mapHash = mapNow;
        this.mapStale = this.mapHash !== this.climateMapHash;
      }
    } else if (msg.type === 'error') {
      this.error = msg.message;
    }
    for (const id of this.runs.keys()) if (id <= msg.id) this.runs.delete(id);
    this.inFlight = 0;
    // The margin follows the run it was asked for: not a cycle selection, and not while a newer run waits or is
    // due (it belongs to that one). A failed run drops it.
    const margin = this.marginAfterRun && !!run && !this.runTimer && this.pending?.type !== 'run';
    if (margin) this.marginAfterRun = false;
    if (this.pending) {
      const p = this.pending;
      this.pending = null;
      this.send(p);
    } else this.busy = false;
    if (margin && msg.type === 'result') this.checkStability();
    this.emit();
  }

  /** Neu rechnen (entprellt). */
  recompute(delay = 200): void {
    window.clearTimeout(this.timer);
    this.runTimer = true;
    this.timer = window.setTimeout(() => {
      this.timer = undefined;
      this.runTimer = false;
      this.world.params = cloneParams(this.params);
      if (this.hashTimer !== undefined) this.rehashMap();
      const id = this.nextId++;
      const surface = this.surface();
      this.runs.set(id, { inputHash: worldInputHash(this.world), mapHash: surface ? this.mapHash : null, surface, mapAtStart: this.mapHash });
      this.send({
        type: 'run',
        id,
        params: cloneParams(this.params),
        surface,
        checkpoints: this.checkpoints,
        ringLightThresholdLux: this.ringLightThresholdLux,
      });
    }, delay);
  }

  /**
   * Button "Neu berechnen": the climate is computed from the map as it is now, and the distance to the snowball
   * threshold after it. Sets the land mode to 'map' when it is not (a parameter edit like any other).
   */
  recomputeFromMap(): void {
    if (this.params.planet.landMode !== 'map') {
      this.params.planet.landMode = 'map';
      this.touch();
      this.stability = null;
    }
    this.marginAfterRun = true;
    this.recompute(0);
    this.emit();
  }

  /** Nur ein anderes Jahr im Gaststern-Zyklus auswerten (schnell). */
  selectCycle(phase: number): void {
    this.params.guest.cyclePhase = phase;
    if (this.runTimer) return; // a full run is due and reads the phase from the parameters
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      this.timer = undefined;
      this.send({
        type: 'year',
        id: this.nextId++,
        cyclePhase: phase,
        checkpoints: this.checkpoints,
        ringLightThresholdLux: this.ringLightThresholdLux,
      });
    }, 60);
  }

  /** Nach einer Regleränderung: Voreinstellungsname als geändert kennzeichnen */
  touch(): void {
    this.docEdited();
    if (!this.params.name.endsWith(CHANGED_SUFFIX)) this.params.name += CHANGED_SUFFIX;
  }

  setParams(p: Params): void {
    this.params = cloneParams(p);
    this.stability = null;
    this.recompute(0);
    this.emit();
  }

  /** Loads a set into the world (an unsaved change); null goes back to the standard set. */
  setCheckpoints(set: { source: string; config: CheckpointConfig } | null): void {
    if (set) this.world.checkpoints = { source: set.source, config: set.config };
    else if (this.world.checkpoints) delete this.world.checkpoints;
    else return;
    this.docEdited();
    this.recompute(0);
  }

  /** Abstand zur Schneeball-Schwelle im eigenen Worker */
  checkStability(): void {
    if (this.stabilityBusy) {
      this.stabilityAgain = true; // the running one may be for other parameters or another map
      return;
    }
    this.stabilityBusy = true;
    this.stabilityAgain = false;
    if (!this.climateSurface && this.hashTimer !== undefined) this.rehashMap();
    const key = this.paramsKey();
    if (!this.stabWorker) this.stabWorker = new ClimateWorker();
    this.stabWorker.onmessage = (ev: MessageEvent<WorkerResponse>) => {
      const m = ev.data;
      this.stabilityBusy = false;
      if (m.type === 'stability') {
        this.stability = { margin: m.margin, earth: m.earth, forKey: key };
      }
      if (this.stabilityAgain && key !== this.paramsKey()) this.checkStability();
      this.stabilityAgain = false;
      this.emit();
    };
    this.post(this.stabWorker, { type: 'stability', id: 0, params: cloneParams(this.params), surface: this.surfaceOfClimate() } satisfies WorkerRequest);
    this.emit();
  }

  /** Ringmaße-Suche im Stabilitäts-Worker */
  runRingScan(targetLo = 30, targetHi = 60, targetLoss = 0.5): void {
    if (this.ringScanBusy) return;
    this.ringScanBusy = true;
    const p = this.params;
    const options = {
      obliquityDeg: p.planet.obliquityDeg,
      transmission: p.ring.transmission,
      slant: p.ring.slantPath,
      targetLo,
      targetHi,
      targetLoss,
      threshold: 0.3,
    };
    const key = JSON.stringify(options);
    if (!this.stabWorker) this.stabWorker = new ClimateWorker();
    const w = this.stabWorker;
    const prev = w.onmessage;
    w.onmessage = (ev: MessageEvent<WorkerResponse>) => {
      if (ev.data.type === 'ringscan') {
        this.ringScan = { key, result: ev.data.result };
        this.ringScanBusy = false;
        w.onmessage = prev;
        this.emit();
      } else if (prev) prev.call(w, ev);
    };
    this.post(w, { type: 'ringscan', id: 0, options } satisfies WorkerRequest);
    this.emit();
  }

  /**
   * Tipping-threshold map in its own worker. A newer request cancels the running one: the worker computes
   * synchronously, so it is terminated and created anew. `options` only for tests (a reduced grid).
   */
  runStabilityMap(options: StabilityOptions = {}): void {
    if (this.mapWorker && this.stabMapBusy) {
      this.mapWorker.terminate();
      this.mapWorker = null;
    }
    if (!this.mapWorker) this.mapWorker = new ClimateWorker();
    if (xUnavailable(this.params, this.ui.stabX)) this.ui.stabX = 'tilt';
    const id = this.nextId++;
    const key = this.stabMapKey();
    this.stabMapBusy = true;
    this.stabMapProgress = { done: 0, total: 0 };
    this.stabMapError = '';
    this.mapWorker.onmessage = (ev: MessageEvent<WorkerResponse>) => {
      const m = ev.data;
      if (m.id !== id) return;
      if (m.type === 'stabilitymap-progress') {
        this.stabMapProgress = { done: m.done, total: m.total };
        for (const f of this.stabMapProgressListeners) f();
        return;
      } else {
        this.stabMapBusy = false;
        if (m.type === 'stabilitymap') this.stabMap = { map: m.map, forKey: key, ms: m.ms };
        else if (m.type === 'error') this.stabMapError = m.message;
      }
      this.emit();
    };
    this.mapWorker.onerror = (ev) => {
      ev.preventDefault();
      this.stabMapBusy = false;
      this.stabMapError = ev.message || t('Die Kippschwellen-Karte ist im Worker abgestürzt.');
      this.mapWorker?.terminate();
      this.mapWorker = null;
      this.emit();
    };
    const req: WorkerRequest = { type: 'stabilitymap', id, params: cloneParams(this.params), options: { x: this.ui.stabX, surface: this.surfaceOfClimate(), ...options } };
    this.post(this.mapWorker, req);
    this.emit();
  }

  ringScanKey(targetLo = 30, targetHi = 60, targetLoss = 0.5): string {
    const p = this.params;
    return JSON.stringify({
      obliquityDeg: p.planet.obliquityDeg,
      transmission: p.ring.transmission,
      slant: p.ring.slantPath,
      targetLo,
      targetHi,
      targetLoss,
      threshold: 0.3,
    });
  }

  /** what the tipping-threshold map depends on: not the guest stars (always off there), not the preset name */
  stabMapKey(): string {
    return JSON.stringify({ ...this.params, name: '', guest: null }) + this.mapKeyPart();
  }

  /** The model input of the shown climate as a key: the parameters, and the climate's map when the land mode reads it. */
  paramsKey(): string {
    return JSON.stringify(this.params) + this.mapKeyPart();
  }

  private mapKeyPart(): string {
    if (this.params.planet.landMode !== 'map') return '';
    return this.climateSurface ? `|map ${this.climateMapHash}` : `|worldmap ${this.mapHash}`;
  }
}

export const store = new Store();
