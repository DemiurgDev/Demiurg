// 1D-Energiebilanzmodell mit Jahresgang (Typ Budyko-Sellers / North-Coakley),
// Meereis thermodynamisch nach Wagner & Eisenman (2015).
//
//   C_X · dT_X/dt = Q·(1 − α_X) − (A + B·T_X) + D·L[T̄] + Austausch_X
//
// Je Breitenband zwei prognostische Säulen (Land X = L, Meer X = O), T̄ = f_L·T_L + f_O·T_O.
//   L[T] = (1/cos φ) ∂/∂φ (cos φ ∂T/∂φ)  (Finite Volumen, konservativ)
//   Austausch über die zonal durchmischte Luft (Kopplung ν):
//   Land:  ν·f_O·(0,5/f_L)^q·(T_O − T_L) je Landfläche, Meer: ν·f_L·(0,5/f_L)^q·(T_L − T_O) je Meeresfläche
//   (energieerhaltend; kleine Inseln sind maritim, große Kontinente kontinental; q = nuLandExp, since M23:
//   the narrower a band's land, the more of it lies near a coast)
// Dazu zwei diagnostische Landsäulen ohne Rückwirkung: Küste mit max(ν_K, ν·f_O·(0,5/f_L)^q), also never
// coupled less than the land column, and Binnenland mit ν_B·(1 + b₂·P₂(sin φ)) (b₂ = nuInlandP2, since M23).
// Not guaranteed: that the inland column is the most continental one. Where a band is more than about half
// land at low latitudes, ν_B·(1 + b₂·P₂) can exceed the land column's exchange, and the inland column then
// has the milder winter (docs/OPEN.md).
//
// Meersäule (Annahme, nach Wagner & Eisenman 2015): Enthalpie E relativ zum Gefrierpunkt T_f.
//   E ≥ 0: offenes Wasser, T_O = T_f + E/C_W, Wärmekapazität C_W (Mischschicht).
//   E < 0: Eis der Dicke h = −E/L_i. Die Oberfläche hat die kleine Wärmekapazität C_L und
//          bekommt Wärme aus dem Meer per Leitung k·(T_f − T_O)/h; die Leitung lässt das Eis
//          wachsen (dE/dt = −k(T_f−T_O)/h). Steigt die Oberfläche über T_f, schmilzt das Eis.
// Albedo: Grundalbedo a₀ + a₂·P₂(sin φ); Meer → Meereis-Albedo mit wachsender Eisdicke,
// Land → Schnee-Albedo weich (tanh) unter T_Schnee.
//
// Zeitschritt: θ-Verfahren (θ = 0,5 → Crank-Nicolson) für OLR, Austausch, Wärmeleitung im Eis
// und Diffusion; Albedo und Eiszustand zu Beginn des Schritts. Pro Band wird das 2×2-System
// lokal eliminiert; übrig bleibt eine skalare, streng diagonaldominante Tridiagonalgleichung
// für T̄ⁿ⁺¹ (Thomas-Algorithmus). Das ist exakt (kein Operator-Splitting) und für jeden
// Zeitschritt stabil.
import type { Grid } from './grid';

export interface EbmSetup {
  grid: Grid;
  /** Landanteil je Band (wird intern auf [0,01; 0,99] begrenzt) */
  fLand: ArrayLike<number>;
  A: number;
  B: number;
  /** effektiver Diffusionskoeffizient W/(m²·K) */
  D: number;
  /** Breitenabhängigkeit: D an der Bandgrenze = D·(1 + DP2·P₂(sin φ)) */
  DP2?: number;
  /** Wärmekapazitäten J/(m²·K) */
  cLand: number;
  cOcean: number;
  nu: number;
  nuCoast: number;
  nuInland: number;
  /**
   * Latitude shape of the inland exchange: nuInland(lat) = nuInland * (1 + P2 * P2(sin lat)), at least
   * 0.05 * nuInland (missing = 0). Negative: stronger in the tropics, weaker towards the poles (like D).
   */
  nuInlandP2?: number;
  /**
   * Exponent q by which the land column's exchange grows as the band's land gets narrower: land gets
   * nu * (1 - f) * (0.5 / f)^q, the sea nu * f * (0.5 / f)^q (energy-conserving). q = 0: exchange in
   * proportion to the sea fraction only; q = 1: fixed per coast length. No effect at f = 0.5. Missing = 0.
   * The coast column is never coupled less than the land column (see nuC), so the coast is at least as
   * maritime as the land mean in a band with little land too.
   */
  nuLandExp?: number;
  /** Faktor für die Kopplung, wenn Land wärmer als Meer ist (konvektive Grenzschicht); 1 = aus */
  convectiveCoupling: number;
  albedoBase: number;
  albedoP2: number;
  albedoIce: number;
  albedoSnow: number;
  snowTempC: number;
  snowWidthK: number;
  /** Meereis an/aus */
  seaIce: boolean;
  freezeTempC: number;
  /** Wärmeleitfähigkeit des Eises W/(m·K) */
  iceConductivity: number;
  /** latente Wärme je Eisvolumen J/m³ */
  iceLatent: number;
  /** Eisdicke, ab der die volle Eis-Albedo gilt, m */
  iceAlbedoThickness: number;
  /** Wärmefluss aus dem tiefen Ozean ins Eis, W/m² */
  oceanHeatFlux: number;
  theta: number;
  /** Zeitschritt in s */
  dt: number;
}

export interface EbmState {
  TL: Float64Array;
  /** Oberflächentemperatur der Meersäule (Wasser oder Eis) */
  TO: Float64Array;
  /** Enthalpie der Meersäule relativ zum Gefrierpunkt, J/m² (negativ = Eis) */
  EO: Float64Array;
  TC: Float64Array;
  TI: Float64Array;
}

export function newState(nb: number, T0: number, setup: Pick<EbmSetup, 'cOcean' | 'freezeTempC'>): EbmState {
  const mk = () => new Float64Array(nb).fill(T0);
  const EO = new Float64Array(nb).fill(setup.cOcean * (T0 - setup.freezeTempC));
  return { TL: mk(), TO: mk(), EO, TC: mk(), TI: mk() };
}

export function copyState(s: EbmState): EbmState {
  return { TL: s.TL.slice(), TO: s.TO.slice(), EO: s.EO.slice(), TC: s.TC.slice(), TI: s.TI.slice() };
}

export const F_MIN = 0.01;
const H_MIN = 0.02; // m, Mindestdicke für die Wärmeleitung
const LOGISTIC_K = 2; // K, Breite des Übergangs der konvektiven Kopplung

export class Ebm {
  readonly nb: number;
  readonly s: EbmSetup;
  readonly fL: Float64Array;
  readonly fO: Float64Array;
  readonly albBase: Float64Array;
  /** Exchange per band: land and sea side of the land column (times nu), the coast column's coefficient, the inland shape (times nuInland) */
  readonly xL: Float64Array;
  readonly xO: Float64Array;
  readonly nuC: Float64Array;
  readonly shI: Float64Array;
  /** Koeffizienten des Diffusionsoperators: L_i = lo_i (T_{i−1} − T_i) + up_i (T_{i+1} − T_i) */
  readonly lo: Float64Array;
  readonly up: Float64Array;
  /** Meereis: Dicke (m) und Albedo-Bedeckung (0..1) im letzten Schritt */
  readonly iceH: Float64Array;
  readonly iceCover: Float64Array;
  /** zuletzt absorbierte Sonnenstrahlung je Säule (Diagnose) */
  readonly absL: Float64Array;
  readonly absO: Float64Array;
  private inv00: Float64Array;
  private inv01: Float64Array;
  private inv10: Float64Array;
  private inv11: Float64Array;
  private tA: Float64Array;
  private tCp: Float64Array;
  private tDen: Float64Array;
  private rL: Float64Array;
  private rO: Float64Array;
  private Hn: Float64Array;
  private Hn1: Float64Array;
  private Tbar: Float64Array;
  private g: Float64Array;
  private dp: Float64Array;
  private cond: Float64Array;
  private isIce: Uint8Array;

  constructor(setup: EbmSetup) {
    const nb = setup.grid.nb;
    this.nb = nb;
    this.s = setup;
    const g = setup.grid;
    const f64 = () => new Float64Array(nb);
    this.fL = f64();
    this.fO = f64();
    this.albBase = f64();
    this.xL = f64();
    this.xO = f64();
    this.nuC = f64();
    this.shI = f64();
    this.lo = f64();
    this.up = f64();
    for (let i = 0; i < nb; i++) {
      const f = Math.min(1 - F_MIN, Math.max(F_MIN, setup.fLand[i]));
      this.fL[i] = f;
      this.fO[i] = 1 - f;
      const x = g.sinPhi[i];
      const p2 = 0.5 * (3 * x * x - 1);
      this.albBase[i] = setup.albedoBase + setup.albedoP2 * p2;
      const narrow = Math.pow(0.5 / f, setup.nuLandExp ?? 0);
      this.xL[i] = narrow * (1 - f);
      this.xO[i] = narrow * f;
      // a coast is at least as maritime as the mean of its band's land
      this.nuC[i] = Math.max(setup.nuCoast, setup.nu * this.xL[i]);
      this.shI[i] = Math.max(0.05, 1 + (setup.nuInlandP2 ?? 0) * p2);
      const dp2 = setup.DP2 ?? 0;
      const shape = (k: number) => {
        const x = Math.sin(((-90 + g.bandDeg * k) * Math.PI) / 180);
        return Math.max(0.05, 1 + dp2 * 0.5 * (3 * x * x - 1));
      };
      this.lo[i] = (g.edge[i] * shape(i)) / g.wRaw[i];
      this.up[i] = (g.edge[i + 1] * shape(i + 1)) / g.wRaw[i];
    }
    this.iceH = f64();
    this.iceCover = f64();
    this.absL = f64();
    this.absO = f64();
    this.inv00 = f64();
    this.inv01 = f64();
    this.inv10 = f64();
    this.inv11 = f64();
    this.tA = f64();
    this.tCp = f64();
    this.tDen = f64();
    this.rL = f64();
    this.rO = f64();
    this.Hn = f64();
    this.Hn1 = f64();
    this.Tbar = f64();
    this.g = f64();
    this.dp = f64();
    this.cond = f64();
    this.isIce = new Uint8Array(nb);
  }

  snowFraction(T: number): number {
    return 0.5 * (1 - Math.tanh((T - this.s.snowTempC) / this.s.snowWidthK));
  }

  albedoLand(T: number, i: number): number {
    const b = this.albBase[i];
    return b + (this.s.albedoSnow - b) * this.snowFraction(T);
  }

  /** effektive Kopplung (konvektive Grenzschicht verstärkt, wenn Land wärmer als Meer) */
  coupling(nu: number, Tland: number, Tsea: number): number {
    const s = this.s.convectiveCoupling;
    if (s === 1) return nu;
    const w = 1 / (1 + Math.exp(-(Tland - Tsea) / LOGISTIC_K));
    return nu * (1 + (s - 1) * w);
  }

  /** D·L[T] für ein Bandfeld */
  diffuse(T: ArrayLike<number>, out: Float64Array): void {
    const nb = this.nb;
    const D = this.s.D;
    for (let i = 0; i < nb; i++) {
      const Ti = T[i];
      let v = 0;
      if (i > 0) v += this.lo[i] * (T[i - 1] - Ti);
      if (i < nb - 1) v += this.up[i] * (T[i + 1] - Ti);
      out[i] = D * v;
    }
  }

  /** Ein Zeitschritt. Q: Einstrahlung oben je Band (W/m²). */
  step(st: EbmState, Q: ArrayLike<number>): void {
    const nb = this.nb;
    const s = this.s;
    const { theta: th, A, B, nuInland, dt, cLand, cOcean, D } = s;
    const om = 1 - th;
    const { TL, TO, EO, TC, TI } = st;
    const { fL, fO, rL, rO, Hn, Hn1, Tbar, g, dp, cond, isIce } = this;
    const cl = cLand / dt;

    for (let i = 0; i < nb; i++) Tbar[i] = fL[i] * TL[i] + fO[i] * TO[i];
    this.diffuse(Tbar, Hn);

    for (let i = 0; i < nb; i++) {
      const tl = TL[i];
      const to = TO[i];
      const b = this.albBase[i];
      // Meereiszustand
      const ice = s.seaIce && EO[i] < 0;
      isIce[i] = ice ? 1 : 0;
      let cover = 0;
      let k = 0;
      if (ice) {
        const h = -EO[i] / s.iceLatent;
        this.iceH[i] = h;
        cover = Math.min(1, h / s.iceAlbedoThickness);
        k = s.iceConductivity / Math.max(H_MIN, h);
      } else this.iceH[i] = 0;
      this.iceCover[i] = cover;
      cond[i] = k;
      const gam = this.coupling(s.nu, tl, to);
      const nuE = gam * this.xL[i];
      const kap = gam * this.xO[i];
      const cO = ice ? cLand : cOcean;
      const sL = Q[i] * (1 - (b + (s.albedoSnow - b) * this.snowFraction(tl)));
      const sO = Q[i] * (1 - (b + (s.albedoIce - b) * cover));
      this.absL[i] = sL;
      this.absO[i] = sO;
      // lokale 2×2-Matrix
      const a11 = cl + th * (B + nuE);
      const a12 = -th * nuE;
      const a21 = -th * kap;
      const a22 = cO / dt + th * (B + kap + k);
      rL[i] = cl * tl + sL - A - om * B * tl + om * nuE * (to - tl) + om * Hn[i];
      rO[i] = (cO / dt) * to + sO - A - om * B * to + om * kap * (tl - to) + om * Hn[i] + k * (s.freezeTempC - om * to);
      const det = a11 * a22 - a12 * a21;
      const i00 = a22 / det;
      const i01 = -a12 / det;
      const i10 = -a21 / det;
      const i11 = a11 / det;
      this.inv00[i] = i00;
      this.inv01[i] = i01;
      this.inv10[i] = i10;
      this.inv11[i] = i11;
      g[i] = fL[i] * (i00 * rL[i] + i01 * rO[i]) + fO[i] * (i10 * rL[i] + i11 * rO[i]);
      const m = fL[i] * (i00 + i01) + fO[i] * (i10 + i11);
      // Tridiagonal: −θDm·lo·T̄_{i−1} + (1 + θDm(lo+up))·T̄_i − θDm·up·T̄_{i+1} = g_i
      const kk = th * D * m;
      const ta = -kk * this.lo[i];
      const tb = 1 + kk * (this.lo[i] + this.up[i]);
      const tc = -kk * this.up[i];
      this.tA[i] = ta;
      const den = i === 0 ? tb : tb - ta * this.tCp[i - 1];
      this.tDen[i] = den;
      this.tCp[i] = tc / den;
    }

    // Thomas vorwärts/rückwärts für T̄ⁿ⁺¹
    dp[0] = g[0] / this.tDen[0];
    for (let i = 1; i < nb; i++) dp[i] = (g[i] - this.tA[i] * dp[i - 1]) / this.tDen[i];
    Tbar[nb - 1] = dp[nb - 1];
    for (let i = nb - 2; i >= 0; i--) Tbar[i] = dp[i] - this.tCp[i] * Tbar[i + 1];

    this.diffuse(Tbar, Hn1);

    for (let i = 0; i < nb; i++) {
      const tc = TC[i];
      const ti = TI[i];
      const toOld = TO[i];
      const bL = rL[i] + th * Hn1[i];
      const bO = rO[i] + th * Hn1[i];
      TL[i] = this.inv00[i] * bL + this.inv01[i] * bO;
      let to = this.inv10[i] * bL + this.inv11[i] * bO;
      // Meersäule: Enthalpie fortschreiben
      if (isIce[i]) {
        const toTh = th * to + om * toOld;
        // Leitung von der Eisunterseite zur Oberfläche lässt Eis wachsen
        EO[i] += dt * (-cond[i] * (s.freezeTempC - toTh) + s.oceanHeatFlux);
        if (to > s.freezeTempC) {
          // Oberfläche schmilzt: Überschuss geht ins Schmelzen. Eine einzige Schmelz-/Gefrier-
          // temperatur (wie Wagner & Eisenman) hält den Übergang zu offenem Wasser stetig.
          EO[i] += cLand * (to - s.freezeTempC);
          to = s.freezeTempC;
        }
        if (EO[i] >= 0) {
          // Eis ganz geschmolzen: Restwärme der Oberflächenschicht ins Wasser
          EO[i] += cLand * (to - s.freezeTempC);
          to = s.freezeTempC + EO[i] / cOcean;
        }
      } else if (s.seaIce) {
        EO[i] = cOcean * (to - s.freezeTempC);
        if (EO[i] < 0) to = s.freezeTempC; // Eis bildet sich
      } else {
        EO[i] = cOcean * (to - s.freezeTempC);
      }
      TO[i] = to;
      const toTh = th * to + om * toOld;
      const H = th * Hn1[i] + om * Hn[i];
      // diagnostische Säulen (Küste, Binnenland): gleiche Gleichung wie Land, anderes ν
      const nC = this.coupling(this.nuC[i], tc, toOld);
      const sC = Q[i] * (1 - this.albedoLand(tc, i));
      TC[i] = (cl * tc + sC - A - om * (B + nC) * tc + nC * toTh + H) / (cl + th * (B + nC));
      const nI = this.coupling(nuInland * this.shI[i], ti, toOld);
      const sI = Q[i] * (1 - this.albedoLand(ti, i));
      TI[i] = (cl * ti + sI - A - om * (B + nI) * ti + nI * toTh + H) / (cl + th * (B + nI));
    }
  }

  /**
   * Gesamtenergie je Fläche, global gemittelt (J/m²), relativ zu 0 °C bzw. zum Gefrierpunkt:
   * Land C_L·T_L, Meer E (+ C_L·(T_O − T_f) für die Eisoberfläche).
   */
  energy(st: EbmState): number {
    const g = this.s.grid;
    let e = 0;
    for (let i = 0; i < this.nb; i++) {
      let eo = st.EO[i];
      if (this.s.seaIce && st.EO[i] < 0) eo += this.s.cLand * (st.TO[i] - this.s.freezeTempC);
      e += g.area[i] * (this.fL[i] * this.s.cLand * st.TL[i] + this.fO[i] * eo);
    }
    return e;
  }
}
