// Auswertung eines Modelljahres: Statistik, Zirkulation, Klimazonen, Ring, Gaststern,
// Prüfpunkte und Azgaar-Export. Liefert ein übertragbares Ergebnisobjekt für die Oberfläche.
import { DEG, LUX_FULLMOON, LUX_SUN, RAD, RUNAWAY_OLR } from './constants';
import { globalMean, interpLat, type Grid } from './grid';
import { guestView, type GuestDerived, type GuestWarning } from './guest';
import { deriveMoons, type MoonsDerived } from './moons';
import type { Params } from './params';
import type { PlanetDerived, PlanetFlag } from './planet';
import { ringIlluminance, ringVisibility, type RingVisibility } from './ring';
import type { ClimateSimulation, CycleResult, YearResult } from './simulation';
import { columnStats, MONTHS, monthOfDay, type ColumnStats } from './stats';

export type ColumnKey = 'meer' | 'land' | 'kueste' | 'binnen' | 'zonal';
export const COLUMNS: ColumnKey[] = ['meer', 'land', 'kueste', 'binnen', 'zonal'];
export const COLUMN_LABEL: Record<ColumnKey, string> = {
  meer: 'Meer',
  land: 'Land (Mittel)',
  kueste: 'Küste',
  binnen: 'Binnenland',
  zonal: 'Zonal (Land+Meer)',
};

export type Zone = 'eis' | 'tundra' | 'kaltkontinental' | 'gemaessigt' | 'tropisch';
export const ZONE_LABEL: Record<Zone, string> = {
  eis: 'Eis',
  tundra: 'Tundra',
  kaltkontinental: 'Kalt-kontinental',
  gemaessigt: 'Gemäßigt',
  tropisch: 'Tropisch',
};
export type Humidity = 'immerfeucht' | 'wechselfeucht' | 'trocken' | 'feucht' | 'polar';
export const HUMIDITY_LABEL: Record<Humidity, string> = {
  immerfeucht: 'immerfeucht',
  wechselfeucht: 'wechselfeucht/Savanne',
  trocken: 'Trockengürtel',
  feucht: 'feucht (Westwindzone)',
  polar: 'polar (trocken-kalt)',
};

/** A warning of a model run: a code with the numbers its sentence needs; the UI words it (src/ui/model-text.ts). */
export type ModelWarning =
  | PlanetFlag
  | GuestWarning
  | { code: 'snowball' }
  /** the global mean asks for more outgoing radiation than moist air can give off (limit, W/m²) */
  | { code: 'runaway'; globalMeanT: number; olr: number; limit: number }
  /** a map with less than 40 % or more than 90 % ocean; `ocean` is the share, 0..1 */
  | { code: 'mapOcean'; ocean: number }
  | { code: 'noConverge'; years: number };

export type BeltKind = 'trade' | 'westerlies' | 'polar';
/** A wind belt, or the part of one, between two latitudes (degrees, one hemisphere). */
export interface BeltSpan {
  kind: BeltKind;
  from: number;
  to: number;
}

export type CheckpointNote = 'ringOff' | 'guestOff';
export type CheckpointValue = 'polarNightDays' | 'winterLoss' | 'winterNightAlt';

export type AzgaarNote =
  | { code: 'noSeasons'; amp50Coast: number; amp50Inland: number }
  | { code: 'tropics'; obliquityDeg: number }
  | { code: 'cells'; hadleyDeg: number; ferrelDeg: number }
  | { code: 'dryBelt'; from: number; to: number };

export interface Range {
  min?: number;
  max?: number;
}

export interface CheckpointDef {
  id: string;
  name: string;
  herkunft?: string;
  kriterium?: string;
  saeulen?: ColumnKey[];
  kaeltesterMonat?: Range;
  waermsterMonat?: Range;
  jahresmittel?: Range;
  monateUeber?: { grad: number; min: number };
  feuchte?: Humidity[];
  nichtFeuchte?: Humidity[];
  spezial?: 'gaststernWinter' | 'ringwinter' | 'polarnacht';
  minHoeheGrad?: number;
  minVerlust?: number;
  minTage?: number;
}

export interface CheckpointConfig {
  version?: number;
  hinweis?: string;
  pruefpunkte: CheckpointDef[];
}

export interface CheckpointResult {
  id: string;
  name: string;
  herkunft: string;
  kriterium: string;
  /** 1 = erfüllt, je Band */
  hit: Uint8Array;
  /** Bitmaske der Säulen, die passen (Reihenfolge wie COLUMNS) */
  colMask: Uint8Array;
  rangesN: [number, number][];
  rangesS: [number, number][];
  /** optionaler Zahlenwert je Band (z. B. Polarnachttage) */
  value?: Float64Array;
  /** what `value` holds */
  valueKind?: CheckpointValue;
  note?: CheckpointNote;
}

export type WindBelt = BeltSpan;

export interface AzgaarTier {
  tier: string;
  from: number;
  to: number;
  belt: BeltKind;
  angle: number;
  azgaarDefault: number;
  /** the belts that share the tier; empty when one belt covers it */
  note: BeltSpan[];
}

export interface AzgaarExport {
  tEquator: number;
  tNorthPole: number;
  tSouthPole: number;
  tiers: AzgaarTier[];
  belts: WindBelt[];
  notes: AzgaarNote[];
  profile: { lat: number; model: number; linear: number }[];
}

export interface RingLightTable {
  lats: Float64Array;
  /** Tage (Index im Jahr) */
  days: Int32Array;
  /** lx um Mitternacht [d*nLat + j] */
  lux: Float32Array;
  thresholdLux: number;
  /** Sternwochen: Tage mit Ringlicht unter der Schwelle, je Breite */
  darkDays: Float64Array;
  /** Ringlicht-Maximum im Jahr je Breite, lx */
  maxLux: Float64Array;
}

export interface GuestSky {
  /** Gaststern im hellsten Zyklusjahr */
  periDeclDeg: number;
  periRaDeg: number;
  /** südlich (bzw. nördlich) davon geht er nie auf, Grad */
  neverRisesBeyondDeg: number;
  /** maximale Höhe in der Winternacht (Sonne < −6°) zur Wintersonnenwende, je Band */
  winterNightMaxAlt: Float64Array;
  /** Fluss, Lux, Vollmonde im gewählten Jahr (Jahresmittel) */
  selectedFlux: number;
  selectedLux: number;
  selectedDeclDeg: number;
  selectedLonDeg: number;
  selectedDistAU: number;
  /** Erwärmung hellstes gegen dunkelstes Zyklusjahr, global und je Band */
  warmingGlobal: number;
  warmingZonal: Float64Array;
  brightestYear: number;
  darkestYear: number;
}

export interface ClimateResult {
  name: string;
  nb: number;
  days: number;
  lat: Float64Array;
  fLand: Float64Array;
  daily: Record<ColumnKey, Float32Array>;
  stats: Record<ColumnKey, ColumnStats>;
  zones: Record<ColumnKey, Zone[]>;
  humidity: Record<ColumnKey, Humidity[]>;
  /** Einstrahlung Sonne mit Ring, ohne Ring, Gaststern (W/m²), Tageslänge (h), Ringverlust (0..1) */
  qSun: Float32Array;
  qFree: Float32Array;
  qGuest: Float32Array;
  dayLength: Float32Array;
  ringLossDaily: Float32Array;
  declDeg: Float64Array;
  lambdaDeg: Float64Array;
  /** Meereisdicke je Tag (m) */
  iceThickness: Float32Array;
  ringLossAnnual: Float64Array;
  ringLossWinter: Float64Array;
  polarNightDays: Float64Array;
  polarDayDays: Float64Array;
  globalMeanT: number;
  globalMeanQ: number;
  globalMeanQFree: number;
  itczOcean: Float64Array;
  monsoonLand: Float64Array;
  itczMonthly: Float64Array;
  monsoonMonthly: Float64Array;
  hadleyDeg: number;
  ferrelDeg: number;
  dryBelt: [number, number];
  belts: WindBelt[];
  tropicDeg: number;
  polarCircleDeg: number;
  /** Tag der Frühlings-TNG, Sommersonnenwende, Herbst-TNG, Wintersonnenwende (Nord) */
  seasonMarkers: number[];
  planet: PlanetDerived;
  guest: GuestDerived;
  guestSky: GuestSky | null;
  moons: MoonsDerived;
  ringVis: RingVisibility | null;
  ringLight: RingLightTable | null;
  cycle: CycleResult | null;
  cycleYear: number;
  checkpoints: CheckpointResult[];
  azgaar: AzgaarExport;
  dEffective: number;
  /** Einschwingen: Jahre, konvergiert, globales Mittel je Jahr */
  spinup: { years: number; converged: boolean; history: Float64Array };
  warnings: ModelWarning[];
  timingMs: Record<string, number>;
}

/** Thermal zone from the coldest and the warmest monthly mean, °C. */
export function zoneOf(coldest: number, warmest: number): Zone {
  if (warmest < 0) return 'eis';
  if (warmest < 10) return 'tundra';
  if (coldest >= 18) return 'tropisch';
  if (coldest < -3) return 'kaltkontinental';
  return 'gemaessigt';
}

/** Breite des Maximums (parabolisch interpoliert), Suche auf |φ| ≤ limit */
function argmaxLat(grid: Grid, v: ArrayLike<number>, off: number, limit: number): number {
  let best = -Infinity;
  let bi = -1;
  for (let i = 0; i < grid.nb; i++) {
    if (Math.abs(grid.latDeg[i]) > limit) continue;
    const x = v[off + i];
    if (x > best) {
      best = x;
      bi = i;
    }
  }
  if (bi <= 0 || bi >= grid.nb - 1) return grid.latDeg[Math.max(0, bi)];
  const a = v[off + bi - 1];
  const b = v[off + bi];
  const c = v[off + bi + 1];
  const den = a - 2 * b + c;
  const dx = den !== 0 ? (0.5 * (a - c)) / den : 0;
  return grid.latDeg[bi] + Math.max(-1, Math.min(1, dx)) * grid.bandDeg;
}

function rangesFrom(grid: Grid, hit: Uint8Array, north: boolean): [number, number][] {
  const out: [number, number][] = [];
  const half = grid.bandDeg / 2;
  let start: number | null = null;
  let last = 0;
  for (let i = 0; i < grid.nb; i++) {
    const lat = grid.latDeg[i];
    const inHemi = north ? lat > 0 : lat < 0;
    const on = inHemi && hit[i] === 1;
    if (on && start === null) start = lat - half;
    if (on) last = lat + half;
    if (!on && start !== null) {
      out.push([start, last]);
      start = null;
    }
  }
  if (start !== null) out.push([start, last]);
  // als Beträge (für Süd: |lat|), aufsteigend
  return out.map(([a, b]) => (north ? [a, b] : [Math.abs(b), Math.abs(a)]) as [number, number]).sort((x, y) => x[0] - y[0]);
}

function inRange(v: number, r?: Range): boolean {
  if (!r) return true;
  if (r.min !== undefined && v < r.min) return false;
  if (r.max !== undefined && v > r.max) return false;
  return true;
}

export interface AnalyzeOptions {
  checkpoints: CheckpointConfig;
  ringLightThresholdLux?: number;
  ringLight?: RingLightTable | null;
}

export function computeRingLight(p: Params, sim: ClimateSimulation, thresholdLux: number): RingLightTable | null {
  const ring = sim.info.ring;
  if (!ring.enabled) return null;
  const lats: number[] = [];
  for (let l = -86; l <= 86; l += 4) lats.push(l);
  const days: number[] = [];
  const nd = sim.days;
  for (let d = 0; d < nd; d += 5) days.push(d);
  const nLat = lats.length;
  const lux = new Float32Array(days.length * nLat);
  const darkDays = new Float64Array(nLat);
  const maxLux = new Float64Array(nLat);
  const slotDays = sim.info.constellation.yearDays / nd;
  for (let k = 0; k < days.length; k++) {
    const step = Math.min(5, nd - days[k]) * slotDays; // the last sample may stand for fewer than 5 slots
    const dec = sim.info.insol.declDeg[days[k]] * DEG;
    for (let j = 0; j < nLat; j++) {
      const v = ringIlluminance(lats[j], dec, Math.PI, ring, {
        albedo: p.ring.particleAlbedo,
        luminosity: sim.info.constellation.fluxRel,
        nr: 12,
        nth: 60,
      });
      lux[k * nLat + j] = v;
      if (v < thresholdLux) darkDays[j] += step;
      if (v > maxLux[j]) maxLux[j] = v;
    }
  }
  return {
    lats: Float64Array.from(lats),
    days: Int32Array.from(days),
    lux,
    thresholdLux,
    darkDays,
    maxLux,
  };
}

export function analyze(p: Params, sim: ClimateSimulation, y: YearResult, opt: AnalyzeOptions): ClimateResult {
  const t0 = performance.now();
  const g = sim.info.grid;
  const nb = g.nb;
  const days = y.days;
  const m = p.model;
  const eps = p.planet.obliquityDeg * DEG;
  const insol = sim.info.insol;
  const warnings: ModelWarning[] = [...sim.info.planet.warnings];

  const daily: Record<ColumnKey, Float32Array> = {
    meer: y.TO,
    land: y.TL,
    kueste: y.TC,
    binnen: y.TI,
    zonal: y.Tz,
  };
  const stats = {} as Record<ColumnKey, ColumnStats>;
  for (const c of COLUMNS) stats[c] = columnStats(daily[c], days, nb);

  // Einstrahlung
  const n = days * nb;
  const qSun = new Float32Array(n);
  const qFree = new Float32Array(n);
  const dayLength = new Float32Array(n);
  const ringLossDaily = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    qSun[k] = insol.q[k];
    qFree[k] = insol.qFree[k];
    dayLength[k] = insol.dayLength[k];
    ringLossDaily[k] = insol.qFree[k] > 1e-6 ? 1 - insol.q[k] / insol.qFree[k] : 0;
  }
  const ringLossAnnual = new Float64Array(nb);
  const ringLossWinter = new Float64Array(nb);
  const polarNightDays = new Float64Array(nb);
  const polarDayDays = new Float64Array(nb);
  const dayScale = sim.info.constellation.yearDays / days;
  const qMeanBand = new Float64Array(nb);
  const qFreeMeanBand = new Float64Array(nb);
  for (let i = 0; i < nb; i++) {
    let sq = 0;
    let sf = 0;
    let wq = 0;
    let wf = 0;
    const north = g.latDeg[i] > 0;
    for (let d = 0; d < days; d++) {
      const k = d * nb + i;
      sq += insol.q[k];
      sf += insol.qFree[k];
      const lam = insol.lambdaDeg[d];
      const winter = north ? lam >= 180 : lam < 180;
      if (winter) {
        wq += insol.q[k];
        wf += insol.qFree[k];
      }
      if (insol.dayLength[k] <= 1e-6) polarNightDays[i] += dayScale;
      if (insol.dayLength[k] >= p.planet.dayHours - 1e-6) polarDayDays[i] += dayScale;
    }
    ringLossAnnual[i] = sf > 0 ? 1 - sq / sf : 0;
    ringLossWinter[i] = wf > 0 ? 1 - wq / wf : 0;
    qMeanBand[i] = sq / days;
    qFreeMeanBand[i] = sf / days;
  }

  const iceThickness = y.iceH;

  // Zirkulation (Abschätzung)
  const itczOcean = new Float64Array(days);
  const monsoonLand = new Float64Array(days);
  const SEARCH = 45;
  for (let d = 0; d < days; d++) {
    itczOcean[d] = argmaxLat(g, y.TO, d * nb, SEARCH);
    monsoonLand[d] = argmaxLat(g, y.TL, d * nb, SEARCH);
  }
  const itczMonthly = new Float64Array(MONTHS);
  const monsoonMonthly = new Float64Array(MONTHS);
  const cnt = new Float64Array(MONTHS);
  for (let d = 0; d < days; d++) {
    const mo = monthOfDay(d, days);
    itczMonthly[mo] += itczOcean[d];
    monsoonMonthly[mo] += monsoonLand[d];
    cnt[mo]++;
  }
  for (let mo = 0; mo < MONTHS; mo++) {
    itczMonthly[mo] /= cnt[mo];
    monsoonMonthly[mo] /= cnt[mo];
  }
  const scale = Math.pow(p.planet.radiusRE, m.hadleyRadiusExp) * Math.pow(p.planet.dayHours / 24, m.hadleyDayExp);
  const hadleyDeg = Math.min(60, m.hadleyEarthDeg * scale);
  const ferrelDeg = Math.min(85, Math.max(hadleyDeg + 10, m.ferrelEarthDeg * scale));
  const dryBelt: [number, number] = [Math.max(0, hadleyDeg - m.dryBeltEquatorward), hadleyDeg + m.dryBeltPoleward];
  const belts: WindBelt[] = [
    { kind: 'trade', from: 0, to: hadleyDeg },
    { kind: 'westerlies', from: hadleyDeg, to: ferrelDeg },
    { kind: 'polar', from: ferrelDeg, to: 90 },
  ];

  // Feuchte je Säule
  const W = m.rainBeltHalfWidth;
  const humidity = {} as Record<ColumnKey, Humidity[]>;
  for (const c of COLUMNS) {
    const arr: Humidity[] = new Array(nb);
    for (let i = 0; i < nb; i++) {
      const lat = g.latDeg[i];
      let wet = 0;
      for (let mo = 0; mo < MONTHS; mo++) {
        const nearOcean = Math.abs(lat - itczMonthly[mo]) <= W;
        const nearLand = c !== 'meer' && Math.abs(lat - monsoonMonthly[mo]) <= W;
        if (nearOcean || nearLand) wet++;
      }
      const a = Math.abs(lat);
      let h: Humidity;
      if (wet >= 10) h = 'immerfeucht';
      else if (wet >= 1) h = 'wechselfeucht';
      else if (a >= dryBelt[0] && a <= dryBelt[1]) h = 'trocken';
      else if (a < dryBelt[0]) h = 'wechselfeucht';
      else if (a <= ferrelDeg) h = 'feucht';
      else h = 'polar';
      arr[i] = h;
    }
    humidity[c] = arr;
  }

  // Klimazonen
  const zones = {} as Record<ColumnKey, Zone[]>;
  for (const c of COLUMNS) {
    const s = stats[c];
    zones[c] = Array.from({ length: nb }, (_, i) => zoneOf(s.coldest[i], s.warmest[i]));
  }

  // Gaststern
  const gd = sim.info.guest;
  let guestSky: GuestSky | null = null;
  const cycle = sim.cycle;
  if (p.guest.enabled && cycle) {
    const L = gd.luminosity;
    const vPeri = guestView(p.guest, 0, eps, 0, 0, L);
    const dG = vPeri.declDeg * DEG;
    const winterNightMaxAlt = new Float64Array(nb);
    for (let i = 0; i < nb; i++) {
      const phi = g.phi[i];
      const north = phi > 0;
      const lamSun = north ? 270 * DEG : 90 * DEG;
      const decSun = Math.asin(Math.sin(eps) * Math.sin(lamSun));
      const raSun = Math.atan2(Math.cos(eps) * Math.sin(lamSun), Math.cos(lamSun));
      let best = -90;
      for (let k = 0; k < 96; k++) {
        const H = (k / 96) * 2 * Math.PI;
        const sunAlt = Math.asin(Math.sin(phi) * Math.sin(decSun) + Math.cos(phi) * Math.cos(decSun) * Math.cos(H));
        if (sunAlt > -6 * DEG) continue;
        const Hg = H + (raSun - vPeri.raDeg * DEG);
        const alt = Math.asin(Math.sin(phi) * Math.sin(dG) + Math.cos(phi) * Math.cos(dG) * Math.cos(Hg)) * RAD;
        if (alt > best) best = alt;
      }
      winterNightMaxAlt[i] = best;
    }
    // hellstes / dunkelstes Zyklusjahr
    let bi = 0;
    let di = 0;
    for (let k = 0; k < cycle.years; k++) {
      if (cycle.fluxMean[k] > cycle.fluxMean[bi]) bi = k;
      if (cycle.fluxMean[k] < cycle.fluxMean[di]) di = k;
    }
    const warmingZonal = new Float64Array(nb);
    for (let i = 0; i < nb; i++) warmingZonal[i] = cycle.zonalT[bi * nb + i] - cycle.zonalT[di * nb + i];
    const vSel = guestView(p.guest, cycle.phaseMid[y.cycleYear], eps, 0, 0, L);
    guestSky = {
      periDeclDeg: vPeri.declDeg,
      periRaDeg: vPeri.raDeg,
      neverRisesBeyondDeg: -(90 - Math.abs(vPeri.declDeg)) * Math.sign(vPeri.declDeg || 1),
      winterNightMaxAlt,
      selectedFlux: cycle.fluxMean[y.cycleYear],
      selectedLux: cycle.fluxMean[y.cycleYear] * LUX_SUN,
      selectedDeclDeg: vSel.declDeg,
      selectedLonDeg: vSel.lonDeg,
      selectedDistAU: vSel.distAU,
      warmingGlobal: cycle.globalT[bi] - cycle.globalT[di],
      warmingZonal,
      brightestYear: bi,
      darkestYear: di,
    };
    warnings.push(...gd.warnings);
  }

  // Ring
  const ringVis = sim.info.ring.enabled ? ringVisibility(sim.info.ring) : null;
  const thr = opt.ringLightThresholdLux ?? 0.05;
  const ringLight = opt.ringLight !== undefined ? opt.ringLight : computeRingLight(p, sim, thr);

  // Monde
  const moons = deriveMoons(p.moons, p.planet, sim.info.planet, eps, sim.info.constellation);

  // Prüfpunkte
  const checkpoints: CheckpointResult[] = [];
  for (const def of opt.checkpoints.pruefpunkte) {
    const hit = new Uint8Array(nb);
    const colMask = new Uint8Array(nb);
    let value: Float64Array | undefined;
    let valueKind: CheckpointValue | undefined;
    let note: CheckpointNote | undefined;
    if (def.spezial === 'polarnacht') {
      value = polarNightDays.slice();
      valueKind = 'polarNightDays';
      for (let i = 0; i < nb; i++) if (polarNightDays[i] >= (def.minTage ?? 1)) hit[i] = 1;
    } else if (def.spezial === 'ringwinter') {
      value = ringLossWinter.slice();
      valueKind = 'winterLoss';
      if (!p.ring.enabled) note = 'ringOff';
      for (let i = 0; i < nb; i++) if (ringLossWinter[i] >= (def.minVerlust ?? 0.3)) hit[i] = 1;
    } else if (def.spezial === 'gaststernWinter') {
      if (!guestSky) note = 'guestOff';
      else {
        value = guestSky.winterNightMaxAlt.slice();
        valueKind = 'winterNightAlt';
        for (let i = 0; i < nb; i++) if (guestSky.winterNightMaxAlt[i] >= (def.minHoeheGrad ?? 30)) hit[i] = 1;
      }
    } else {
      const cols = def.saeulen && def.saeulen.length ? def.saeulen : (['kueste', 'binnen'] as ColumnKey[]);
      for (let i = 0; i < nb; i++) {
        let mask = 0;
        for (const c of cols) {
          const s = stats[c];
          if (!s) continue;
          if (!inRange(s.coldest[i], def.kaeltesterMonat)) continue;
          if (!inRange(s.warmest[i], def.waermsterMonat)) continue;
          if (!inRange(s.annual[i], def.jahresmittel)) continue;
          if (def.monateUeber) {
            let k = 0;
            for (let mo = 0; mo < MONTHS; mo++) if (s.monthly[mo * nb + i] > def.monateUeber.grad) k++;
            if (k < def.monateUeber.min) continue;
          }
          const h = humidity[c][i];
          if (def.feuchte && def.feuchte.length && !def.feuchte.includes(h)) continue;
          if (def.nichtFeuchte && def.nichtFeuchte.includes(h)) continue;
          mask |= 1 << COLUMNS.indexOf(c);
        }
        if (mask) {
          hit[i] = 1;
          colMask[i] = mask;
        }
      }
    }
    checkpoints.push({
      id: def.id,
      name: def.name,
      herkunft: def.herkunft ?? '',
      kriterium: def.kriterium ?? '',
      hit,
      colMask,
      rangesN: rangesFrom(g, hit, true),
      rangesS: rangesFrom(g, hit, false),
      value,
      valueKind,
      note,
    });
  }

  // Azgaar
  const z = stats.zonal.annual;
  const tEq = interpLat(g, z, 0);
  const tN = z[nb - 1];
  const tS = z[0];
  const tiersDef: [string, number, number, number][] = [
    ['90°–60° N', 60, 90, 225],
    ['60°–30° N', 30, 60, 45],
    ['30°–0° N', 0, 30, 225],
    ['0°–30° S', -30, 0, 315],
    ['30°–60° S', -60, -30, 135],
    ['60°–90° S', -90, -60, 315],
  ];
  const beltAngle = (kind: BeltKind, north: boolean) => {
    if (kind === 'westerlies') return north ? 45 : 135;
    return north ? 225 : 315;
  };
  const tiers: AzgaarTier[] = tiersDef.map(([tier, a, b, def]) => {
    const north = a >= 0;
    const lo = Math.abs(north ? a : b);
    const hi = Math.abs(north ? b : a);
    let bestBelt = belts[0];
    let bestOv = -1;
    const parts: BeltSpan[] = [];
    for (const bt of belts) {
      const ov = Math.max(0, Math.min(hi, bt.to) - Math.max(lo, bt.from));
      if (ov > 0) parts.push({ kind: bt.kind, from: Math.max(lo, bt.from), to: Math.min(hi, bt.to) });
      if (ov > bestOv) {
        bestOv = ov;
        bestBelt = bt;
      }
    }
    const angle = beltAngle(bestBelt.kind, north);
    return {
      tier,
      from: a,
      to: b,
      belt: bestBelt.kind,
      angle,
      azgaarDefault: def,
      note: parts.length > 1 ? parts : [],
    };
  });
  const amp50 = interpLat(g, stats.kueste.amplitude, 50);
  const ampIn50 = interpLat(g, stats.binnen.amplitude, 50);
  const notes: AzgaarNote[] = [
    { code: 'noSeasons', amp50Coast: amp50, amp50Inland: ampIn50 },
    { code: 'tropics', obliquityDeg: p.planet.obliquityDeg },
    { code: 'cells', hadleyDeg, ferrelDeg },
    { code: 'dryBelt', from: dryBelt[0], to: dryBelt[1] },
  ];
  const profile: { lat: number; model: number; linear: number }[] = [];
  for (let l = -90; l <= 90; l += 10) {
    const lin = l >= 0 ? tEq + (tN - tEq) * (l / 90) : tEq + (tS - tEq) * (-l / 90);
    const mod = l === 90 ? tN : l === -90 ? tS : interpLat(g, z, l);
    profile.push({ lat: l, model: mod, linear: lin });
  }
  const azgaar: AzgaarExport = {
    tEquator: tEq,
    tNorthPole: tN,
    tSouthPole: tS,
    tiers,
    belts,
    notes,
    profile,
  };

  const markers = [0, 90, 180, 270].map((lamT) => {
    let bd = 0;
    let bv = 1e9;
    for (let d = 0; d < days; d++) {
      let dl = Math.abs(insol.lambdaDeg[d] - lamT);
      dl = Math.min(dl, 360 - dl);
      if (dl < bv) {
        bv = dl;
        bd = d;
      }
    }
    return bd;
  });

  const globalMeanT = globalMean(g, stats.zonal.annual);
  const globalMeanQ = globalMean(g, qMeanBand);
  const globalMeanQFree = globalMean(g, qFreeMeanBand);
  if (globalMeanT < -10) warnings.push({ code: 'snowball' });
  // The linear OLR = A + B·T is a fit to Earth's range of temperatures and keeps rising with T. A moist atmosphere
  // cannot radiate more than RUNAWAY_OLR; a global mean that asks for more is beyond what the model can describe.
  // Not captured: the runaway itself, and the moist greenhouse that sets in earlier.
  const olrMean = p.model.A + p.model.B * globalMeanT;
  if (olrMean > RUNAWAY_OLR) warnings.push({ code: 'runaway', globalMeanT, olr: olrMean, limit: RUNAWAY_OLR });
  // Land from a map may leave the range of the ocean slider (40–90 %), the only range the land share was tried in.
  // With Earth's parameters the global mean falls from 17 °C (40 % ocean) to 10 °C (90 %) and 7 °C (100 %)
  // (npm run -s sim -- scan planet.oceanFraction=… --preset earth --set planet.landMode=uniform; CALIBRATION.md, M23).
  if (p.planet.landMode === 'map') {
    const ocean = 1 - globalMean(g, sim.info.fLand);
    if (ocean > 0.9 || ocean < 0.4) warnings.push({ code: 'mapOcean', ocean });
  }
  if (!sim.spinup.converged) warnings.push({ code: 'noConverge', years: sim.spinup.years });
  const t1 = performance.now();

  return {
    name: p.name,
    nb,
    days,
    lat: g.latDeg.slice(),
    fLand: sim.info.fLand.slice(),
    daily,
    stats,
    zones,
    humidity,
    qSun,
    qFree,
    qGuest: y.Qguest,
    dayLength,
    ringLossDaily,
    declDeg: insol.declDeg.slice(),
    lambdaDeg: insol.lambdaDeg.slice(),
    iceThickness,
    ringLossAnnual,
    ringLossWinter,
    polarNightDays,
    polarDayDays,
    globalMeanT,
    globalMeanQ,
    globalMeanQFree,
    itczOcean,
    monsoonLand,
    itczMonthly,
    monsoonMonthly,
    hadleyDeg,
    ferrelDeg,
    dryBelt,
    belts,
    tropicDeg: p.planet.obliquityDeg,
    polarCircleDeg: 90 - p.planet.obliquityDeg,
    seasonMarkers: markers,
    planet: sim.info.planet,
    guest: gd,
    guestSky,
    moons,
    ringVis,
    ringLight,
    cycle,
    cycleYear: y.cycleYear,
    checkpoints,
    azgaar,
    dEffective: sim.info.dEffective,
    spinup: sim.spinup,
    warnings,
    timingMs: { ...sim.info.timingMs, analysis: t1 - t0 },
  };
}

export { LUX_FULLMOON };
