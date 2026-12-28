// Gesamtlauf des Klimamodells: Einstrahlung, Einschwingen, Gaststern-Zyklus, Auswertejahr.
import { DEG, S0_EARTH, WYR } from './constants';
import { deriveConstellation, type Constellation } from './constellation';
import { Ebm, copyState, newState, type EbmSetup, type EbmState } from './ebm';
import { landFractionFor, type SurfaceInput } from './surface';
import { makeGrid, globalMean, type Grid } from './grid';
import { dailyInsolation, insolationTable, NO_RING, type InsolationTable, type RingGeom } from './insolation';
import { deriveGuest, guestView, type GuestDerived } from './guest';
import type { Params } from './params';
import { derivePlanet, type PlanetDerived } from './planet';
import { seasonState } from './orbit';
import { cycleStepsPerYear, cycleYears, stepsPerPlanetYear } from './timeaxis';

export interface YearResult {
  /** steps of the year, each about one Earth day (timeaxis.ts); 365 only for a year like Earth's */
  days: number;
  nb: number;
  /** Temperaturen °C, [d*nb + i] */
  TL: Float32Array;
  TO: Float32Array;
  TC: Float32Array;
  TI: Float32Array;
  Tz: Float32Array;
  /** Einstrahlung Gaststern, W/m² [d*nb + i] */
  Qguest: Float32Array;
  /** Meereisdicke, m [d*nb + i] */
  iceH: Float32Array;
  /** Index des Zyklusjahres (0 = Jahr ab Periastron) */
  cycleYear: number;
}

export interface CycleResult {
  /** Anzahl Jahre im (gerundeten) Zyklus */
  years: number;
  /** Bahnphase in der Jahresmitte je Zyklusjahr */
  phaseMid: Float64Array;
  /** Jahresmittel des Gaststernflusses, Einheiten von S₀ */
  fluxMean: Float64Array;
  /** Deklination des Gaststerns je Zyklusjahr, Grad */
  declDeg: Float64Array;
  /** ekliptikale Länge des Gaststerns je Zyklusjahr, Grad */
  lonDeg: Float64Array;
  /** globales Jahresmittel T̄ je Zyklusjahr */
  globalT: Float64Array;
  /** zonales Jahresmittel T̄ je Zyklusjahr und Band [k*nb + i] */
  zonalT: Float32Array;
  /** Jahresmittel Binnenland je Zyklusjahr und Band */
  inlandT: Float32Array;
}

export interface SimulationInfo {
  grid: Grid;
  fLand: Float64Array;
  planet: PlanetDerived;
  /** star, distance and the year derived from them; S0 below is its flux */
  constellation: Constellation;
  guest: GuestDerived;
  dEffective: number;
  ring: RingGeom;
  insol: InsolationTable;
  S0: number;
  timingMs: { insolation: number; spinup: number; cycle: number };
}

export function ringGeomFrom(p: Params): RingGeom {
  if (!p.ring.enabled) return NO_RING;
  return {
    enabled: true,
    rIn: Math.min(p.ring.innerRP, p.ring.outerRP),
    rOut: Math.max(p.ring.innerRP, p.ring.outerRP),
    tNormal: p.ring.transmission,
    slant: p.ring.slantPath,
  };
}

/** effektiver Diffusionskoeffizient: D · (R/R⊕)⁻¹ (Annahme) · Wärmetransport % */
export function effectiveD(p: Params): number {
  const m = p.model;
  const fR = m.transportScalesWithRadius ? 1 / p.planet.radiusRE : 1;
  return m.D * fR * (m.transportPercent / 100);
}

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

export class ClimateSimulation {
  readonly p: Params;
  readonly info: SimulationInfo;
  readonly days: number;
  private ebm: Ebm;
  private ebmCoarse: Ebm | null = null;
  private coarseSteps = 0;
  private nCycle = 1;
  /** Gaststern: Fluss [k*days + d] in W/m² (senkrecht), Form je Band [k*nb + i] */
  private gFlux: Float64Array | null = null;
  private gShape: Float64Array | null = null;
  private states: EbmState[] = [];
  cycle: CycleResult | null = null;
  /** Verlauf des Einschwingens (globales Jahresmittel je Jahr) */
  spinup: { years: number; converged: boolean; history: Float64Array } = {
    years: 0,
    converged: false,
    history: new Float64Array(0),
  };
  /** Starttemperatur des Einschwingens (°C), Standard aus den Modellparametern */
  startT: number;

  /** `surface`: the land fraction from a map; needed (and read) only when p.planet.landMode is 'map'. */
  constructor(p: Params, surface?: SurfaceInput) {
    this.p = p;
    this.startT = p.model.spinupStartC;
    const t0 = now();
    const m = p.model;
    const grid = makeGrid(m.bandDeg);
    const fLand = landFractionFor(grid, p.planet, surface);
    const planet = derivePlanet(p.planet);
    const constellation = deriveConstellation(p.sun, p.planet);
    const guest = deriveGuest(p.guest, constellation);
    const ring = ringGeomFrom(p);
    const S0 = constellation.S0;
    this.days = stepsPerPlanetYear(p, constellation);
    const insol = insolationTable(
      grid,
      {
        obliquity: p.planet.obliquityDeg * DEG,
        eccentricity: p.planet.eccentricity,
        perihelionLon: p.planet.perihelionDeg * DEG,
        S0,
        dayHours: p.planet.dayHours,
      },
      ring,
      this.days,
      m.ringSteps,
    );
    const dEff = effectiveD(p);
    const t1 = now();
    this.info = {
      grid,
      fLand,
      planet,
      constellation,
      guest,
      dEffective: dEff,
      ring,
      insol,
      S0,
      timingMs: { insolation: t1 - t0, spinup: 0, cycle: 0 },
    };
    // Steps of about one Earth day, as many as the planet's year holds (timeaxis.ts); the heat capacities keep the
    // Earth-year unit WYR.
    this.ebm = new Ebm(this.setup(constellation.yearS / this.days));
    if (p.guest.enabled) this.prepareGuest();
  }

  private setup(dt: number): EbmSetup {
    const m = this.p.model;
    return {
      grid: this.info.grid,
      fLand: this.info.fLand,
      A: m.A,
      B: m.B,
      D: this.info.dEffective,
      DP2: m.DP2,
      cLand: m.cLand * WYR,
      cOcean: m.cOcean * WYR,
      nu: m.nu,
      nuCoast: m.nuCoast,
      nuInland: m.nuInland,
      nuInlandP2: m.nuInlandP2,
      nuLandExp: m.nuLandExp,
      albedoBase: m.albedoBase,
      albedoP2: m.albedoP2,
      albedoIce: m.albedoIce,
      albedoSnow: m.albedoSnow,
      snowTempC: m.snowTempC,
      snowWidthK: m.snowWidthK,
      seaIce: m.seaIce,
      freezeTempC: m.freezeTempC,
      iceConductivity: m.iceConductivity,
      iceLatent: m.iceLatent,
      iceAlbedoThickness: m.iceAlbedoThickness,
      oceanHeatFlux: m.oceanHeatFlux,
      convectiveCoupling: m.convectiveCoupling,
      theta: m.theta,
      dt,
    };
  }

  get cycleYears(): number {
    return this.nCycle;
  }

  /** Zyklusjahr zu einer Bahnphase */
  yearOfPhase(phase: number): number {
    const k = Math.floor((((phase % 1) + 1) % 1) * this.nCycle);
    return Math.min(this.nCycle - 1, Math.max(0, k));
  }

  private prepareGuest(): void {
    const p = this.p;
    const { grid, insol, ring } = this.info;
    const gd = this.info.guest;
    const n = cycleYears(gd.periodYears);
    this.nCycle = n;
    const days = this.days;
    const nb = grid.nb;
    const eps = p.planet.obliquityDeg * DEG;
    this.gFlux = new Float64Array(n * days);
    this.gShape = new Float64Array(n * nb);
    const phaseMid = new Float64Array(n);
    const fluxMean = new Float64Array(n);
    const declDeg = new Float64Array(n);
    const lonDeg = new Float64Array(n);
    for (let k = 0; k < n; k++) {
      phaseMid[k] = (k + 0.5) / n;
      const v0 = guestView(p.guest, phaseMid[k], eps, 0, 0, gd.luminosity);
      declDeg[k] = v0.declDeg;
      lonDeg[k] = v0.lonDeg;
      const sD = Math.sin(v0.declDeg * DEG);
      const cD = Math.cos(v0.declDeg * DEG);
      for (let i = 0; i < nb; i++) {
        this.gShape[k * nb + i] = dailyInsolation(grid.sinPhi[i], grid.cosPhi[i], sD, cD, 1, ring, 24).q;
      }
      let fm = 0;
      for (let d = 0; d < days; d++) {
        const lam = insol.lambdaDeg[d] * DEG;
        const st = seasonState((d + 0.5) / days, p.planet.eccentricity, p.planet.perihelionDeg * DEG);
        const ph = (k + (d + 0.5) / days) / n;
        const v = guestView(p.guest, ph, eps, lam, st.rOverA * p.planet.semiMajorAU, gd.luminosity);
        this.gFlux[k * days + d] = S0_EARTH * v.flux;
        fm += v.flux;
      }
      fluxMean[k] = fm / days;
    }
    this.cycle = {
      years: n,
      phaseMid,
      fluxMean,
      declDeg,
      lonDeg,
      globalT: new Float64Array(n),
      zonalT: new Float32Array(n * nb),
      inlandT: new Float32Array(n * nb),
    };
  }

  /** Einstrahlung (Sonne + Gaststern) für Zyklusjahr k und Tag d in buf */
  private forcing(k: number, d: number, buf: Float64Array): void {
    const nb = this.info.grid.nb;
    const q = this.info.insol.q;
    const off = d * nb;
    if (this.gFlux && this.gShape) {
      const F = this.gFlux[k * this.days + d];
      const so = k * nb;
      for (let i = 0; i < nb; i++) buf[i] = q[off + i] + F * this.gShape[so + i];
    } else {
      for (let i = 0; i < nb; i++) buf[i] = q[off + i];
    }
  }

  /** Einschwingen und (falls Gaststern) einen vollen Zyklus rechnen. */
  run(): void {
    const t0 = now();
    const nb = this.info.grid.nb;
    const days = this.days;
    const buf = new Float64Array(nb);
    const st = newState(nb, this.startT, this.ebm.s);
    const n = this.nCycle;
    const kStart = this.gFlux ? Math.floor(n / 2) : 0;
    // Einschwingen bis zur Konvergenz: mindestens spinupYears, dann weiter, bis sich das
    // globale Jahresmittel über 5 Jahre um weniger als spinupTolK ändert (höchstens spinupMaxYears).
    // These three counts are Earth years of thermal relaxation: with a year shorter than Earth's they grow by
    // 1 / yearYears, so that a short year does not pass for converged early. A longer year keeps them as they are.
    const m = this.p.model;
    const perEarthYear = Math.max(1, 1 / this.info.constellation.yearYears);
    const minYears = Math.ceil(m.spinupYears * perEarthYear);
    const maxYears = Math.ceil(m.spinupMaxYears * perEarthYear);
    const span = Math.ceil(5 * perEarthYear);
    const g = this.info.grid;
    const { fL, fO } = this.ebm;
    const hist: number[] = [];
    let years = 0;
    let converged = false;
    while (years < maxYears) {
      let tg = 0;
      for (let d = 0; d < days; d++) {
        this.forcing(kStart, d, buf);
        this.ebm.step(st, buf);
        for (let i = 0; i < nb; i++) tg += g.area[i] * (fL[i] * st.TL[i] + fO[i] * st.TO[i]);
      }
      hist.push(tg / days);
      years++;
      if (years >= minYears && hist.length > span) {
        const drift = Math.abs(hist[hist.length - 1] - hist[hist.length - 1 - span]);
        if (drift < m.spinupTolK) {
          converged = true;
          break;
        }
      }
    }
    this.spinup = { years, converged, history: Float64Array.from(hist) };
    const t1 = now();
    this.info.timingMs.spinup = t1 - t0;
    this.states = new Array(n);
    if (!this.gFlux || !this.cycle) {
      this.states[0] = copyState(st);
      return;
    }
    // Transient cycle: coarser steps when it is long
    const spy = cycleStepsPerYear(days, n, this.info.constellation);
    let ebm = this.ebm;
    if (spy !== days) {
      if (!this.ebmCoarse || this.coarseSteps !== spy) {
        this.ebmCoarse = new Ebm(this.setup(this.info.constellation.yearS / spy));
        this.coarseSteps = spy;
      }
      ebm = this.ebmCoarse;
    }
    const zT = new Float64Array(nb);
    const iT = new Float64Array(nb);
    for (let j = 0; j < n; j++) {
      const k = (kStart + j) % n;
      this.states[k] = copyState(st);
      zT.fill(0);
      iT.fill(0);
      for (let s = 0; s < spy; s++) {
        const d = Math.min(days - 1, Math.floor(((s + 0.5) * days) / spy));
        this.forcing(k, d, buf);
        ebm.step(st, buf);
        for (let i = 0; i < nb; i++) {
          zT[i] += ebm.fL[i] * st.TL[i] + ebm.fO[i] * st.TO[i];
          iT[i] += st.TI[i];
        }
      }
      for (let i = 0; i < nb; i++) {
        zT[i] /= spy;
        iT[i] /= spy;
        this.cycle.zonalT[k * nb + i] = zT[i];
        this.cycle.inlandT[k * nb + i] = iT[i];
      }
      this.cycle.globalT[k] = globalMean(this.info.grid, zT);
    }
    this.info.timingMs.cycle = now() - t1;
  }

  /** Auswertejahr k mit voller Auflösung ab gespeichertem Zustand rechnen. */
  year(k: number): YearResult {
    const nb = this.info.grid.nb;
    const days = this.days;
    const kk = Math.min(this.nCycle - 1, Math.max(0, k));
    const st = copyState(this.states[kk] ?? this.states[0]);
    const buf = new Float64Array(nb);
    const n = days * nb;
    const r: YearResult = {
      days,
      nb,
      TL: new Float32Array(n),
      TO: new Float32Array(n),
      TC: new Float32Array(n),
      TI: new Float32Array(n),
      Tz: new Float32Array(n),
      Qguest: new Float32Array(n),
      iceH: new Float32Array(n),
      cycleYear: kk,
    };
    const { fL, fO } = this.ebm;
    const q = this.info.insol.q;
    for (let d = 0; d < days; d++) {
      this.forcing(kk, d, buf);
      this.ebm.step(st, buf);
      const off = d * nb;
      for (let i = 0; i < nb; i++) {
        r.TL[off + i] = st.TL[i];
        r.TO[off + i] = st.TO[i];
        r.TC[off + i] = st.TC[i];
        r.TI[off + i] = st.TI[i];
        r.Tz[off + i] = fL[i] * st.TL[i] + fO[i] * st.TO[i];
        r.Qguest[off + i] = buf[i] - q[off + i];
        r.iceH[off + i] = this.ebm.iceH[i];
      }
    }
    return r;
  }

  /** Zugriff für Tests */
  get model(): Ebm {
    return this.ebm;
  }
}
