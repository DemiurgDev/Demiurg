// Monats- und Jahresstatistik aus Tageswerten [d*nb + i].
// Annahme: Ein „Monat“ ist ein Zwölftel des Jahres.

export const MONTHS = 12;

export function monthOfDay(d: number, days: number): number {
  return Math.min(MONTHS - 1, Math.floor((d * MONTHS) / days));
}

/** Monatsmittel [m*nb + i] */
export function monthlyMeans(daily: ArrayLike<number>, days: number, nb: number): Float64Array {
  const out = new Float64Array(MONTHS * nb);
  const cnt = new Float64Array(MONTHS);
  for (let d = 0; d < days; d++) {
    const m = monthOfDay(d, days);
    cnt[m]++;
    const off = d * nb;
    const mo = m * nb;
    for (let i = 0; i < nb; i++) out[mo + i] += daily[off + i];
  }
  for (let m = 0; m < MONTHS; m++) for (let i = 0; i < nb; i++) out[m * nb + i] /= cnt[m];
  return out;
}

export interface ColumnStats {
  monthly: Float64Array;
  annual: Float64Array;
  warmest: Float64Array;
  coldest: Float64Array;
  amplitude: Float64Array;
  /** Monate mit Mittel > 20 °C */
  monthsAbove20: Float64Array;
  /** Monate mit Mittel > 10 °C */
  monthsAbove10: Float64Array;
}

export function columnStats(daily: ArrayLike<number>, days: number, nb: number): ColumnStats {
  const monthly = monthlyMeans(daily, days, nb);
  const annual = new Float64Array(nb);
  const warmest = new Float64Array(nb).fill(-Infinity);
  const coldest = new Float64Array(nb).fill(Infinity);
  const monthsAbove20 = new Float64Array(nb);
  const monthsAbove10 = new Float64Array(nb);
  for (let m = 0; m < MONTHS; m++) {
    for (let i = 0; i < nb; i++) {
      const v = monthly[m * nb + i];
      annual[i] += v / MONTHS;
      if (v > warmest[i]) warmest[i] = v;
      if (v < coldest[i]) coldest[i] = v;
      if (v > 20) monthsAbove20[i]++;
      if (v > 10) monthsAbove10[i]++;
    }
  }
  const amplitude = new Float64Array(nb);
  for (let i = 0; i < nb; i++) amplitude[i] = warmest[i] - coldest[i];
  return { monthly, annual, warmest, coldest, amplitude, monthsAbove20, monthsAbove10 };
}
