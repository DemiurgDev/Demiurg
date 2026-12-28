// Ringmaße-Suche: Welche Innen-/Außenradien erzeugen einen Ringwinter in einem Zielband?
// Rechnet nur die Einstrahlung (kein Klimamodell), Winterhalbjahr der Nordhalbkugel.
import { DEG } from './constants';
import { dailyInsolation, type RingGeom } from './insolation';

export interface RingScanOptions {
  obliquityDeg: number;
  transmission: number;
  slant: boolean;
  targetLo: number;
  targetHi: number;
  targetLoss: number;
  threshold: number;
}

export interface RingScanEntry {
  rIn: number;
  rOut: number;
  /** Breitenband mit Winterverlust ≥ Schwelle */
  bandLo: number;
  bandHi: number;
  /** mittlerer Winterverlust im Zielband */
  meanLossTarget: number;
  /** globaler Jahresverlust (beide Hemisphären, Kreisbahn) */
  globalLoss: number;
  score: number;
}

export interface RingScanResult {
  rIns: number[];
  rOuts: number[];
  entries: RingScanEntry[];
  best: RingScanEntry[];
}

export function ringScan(o: RingScanOptions): RingScanResult {
  const eps = o.obliquityDeg * DEG;
  const lats: number[] = [];
  for (let l = 1; l < 90; l += 2) lats.push(l);
  const nd = 90; // Tage im Jahr (grob), Winter = Hälfte
  const rIns: number[] = [];
  for (let a = 1.1; a <= 3.01; a += 0.1) rIns.push(Math.round(a * 100) / 100);
  const rOuts: number[] = [];
  for (let b = 1.4; b <= 5.01; b += 0.2) rOuts.push(Math.round(b * 100) / 100);
  const entries: RingScanEntry[] = [];
  const sinL = lats.map((l) => Math.sin(l * DEG));
  const cosL = lats.map((l) => Math.cos(l * DEG));
  const wts = lats.map((l) => Math.cos(l * DEG));
  for (const rIn of rIns) {
    for (const rOut of rOuts) {
      if (rOut <= rIn + 0.15) continue;
      const ring: RingGeom = { enabled: true, rIn, rOut, tNormal: o.transmission, slant: o.slant };
      const winterLoss: number[] = [];
      let gq = 0;
      let gf = 0;
      for (let j = 0; j < lats.length; j++) {
        let wq = 0;
        let wf = 0;
        let sq = 0;
        let sf = 0;
        for (let d = 0; d < nd; d++) {
          const lam = ((d + 0.5) / nd) * 2 * Math.PI;
          const sD = Math.sin(eps) * Math.sin(lam);
          const cD = Math.sqrt(1 - sD * sD);
          const r = dailyInsolation(sinL[j], cosL[j], sD, cD, 1, ring, 24);
          if (lam >= Math.PI) {
            wq += r.q;
            wf += r.qFree;
          } else {
            sq += r.q;
            sf += r.qFree;
          }
        }
        winterLoss.push(wf > 0 ? 1 - wq / wf : 0);
        gq += wts[j] * (wq + sq);
        gf += wts[j] * (wf + sf);
      }
      let lo = NaN;
      let hi = NaN;
      for (let j = 0; j < lats.length; j++) {
        if (winterLoss[j] >= o.threshold) {
          if (Number.isNaN(lo)) lo = lats[j] - 1;
          hi = lats[j] + 1;
        }
      }
      let mt = 0;
      let nt = 0;
      for (let j = 0; j < lats.length; j++) {
        if (lats[j] >= o.targetLo && lats[j] <= o.targetHi) {
          mt += winterLoss[j];
          nt++;
        }
      }
      const meanLossTarget = nt ? mt / nt : 0;
      const bandErr = Number.isNaN(lo) ? 60 : Math.abs(lo - o.targetLo) + Math.abs(hi - o.targetHi);
      const score = bandErr / 10 + Math.abs(meanLossTarget - o.targetLoss) * 8;
      entries.push({ rIn, rOut, bandLo: lo, bandHi: hi, meanLossTarget, globalLoss: gf > 0 ? 1 - gq / gf : 0, score });
    }
  }
  const best = [...entries].sort((a, b) => a.score - b.score).slice(0, 8);
  return { rIns, rOuts, entries, best };
}
