// Locale number formatting. Contract: every number shown to the user goes through here, so decimal
// separator and grouping follow the UI language (de: 1.234,5 · en: 1,234.5). Pure formatting, no state.
import { localeTag } from './t';

/** Fixed number of decimals in the current locale; non-finite values show an en dash; tiny values show as 0. */
export function fmtNum(v: number, decimals = 1): string {
  if (!Number.isFinite(v)) return '–';
  const x = Math.abs(v) < 0.5 * Math.pow(10, -decimals) ? 0 : v; // avoids "-0,0"
  return x.toLocaleString(localeTag(), { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

/** fmtNum with the rounding of toFixed, which the model's warning texts use: both then name the same figure. */
export const fmtFixed = (v: number, decimals: number): string => fmtNum(Number(v.toFixed(decimals)), decimals);
