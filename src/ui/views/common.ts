// Gemeinsame Helfer für die Ansichten.
import { t } from '../../i18n/t';
import type { ClimateResult, ColumnKey } from '../../model/analysis';

export const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};

export function card(title: string, lead?: string): HTMLElement {
  const c = el('div', 'card');
  c.append(el('h2', undefined, title));
  if (lead) c.append(el('p', 'lead', lead));
  return c;
}

export function seg<T extends string>(options: { value: T; label: string }[], current: T, onPick: (v: T) => void): HTMLElement {
  const s = el('div', 'seg');
  for (const o of options) {
    const b = el('button', o.value === current ? 'on' : '', o.label);
    b.addEventListener('click', () => onPick(o.value));
    s.append(b);
  }
  return s;
}

export function tile(k: string, v: string, s?: string, cls?: string): HTMLElement {
  const t = el('div', 'tile');
  t.append(el('div', 'k', k));
  const vv = el('div', 'v', v);
  if (cls) vv.classList.add(cls);
  t.append(vv);
  if (s) t.append(el('div', 's', s));
  return t;
}

export const COLUMN_OPTS: { value: ColumnKey; label: string }[] = [
  { value: 'meer', label: t('Meer') },
  { value: 'kueste', label: t('Küste') },
  { value: 'binnen', label: t('Binnenland') },
  { value: 'land', label: t('Land (Mittel)') },
  { value: 'zonal', label: t('Zonal') },
];

export function dayTicks(r: ClimateResult): { d: number; label: string }[] {
  const names = [t('Frühlings-TNG N'), t('Sommersonnenw. N'), t('Herbst-TNG N'), t('Wintersonnenw. N')];
  return r.seasonMarkers.map((d, k) => ({ d, label: names[k] }));
}

/** Downloads ohne Server */
export function download(name: string, text: string, type = 'text/plain'): void {
  const blob = new Blob([text], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export function rangesText(rs: [number, number][]): string {
  if (!rs.length) return '–';
  return rs.map(([a, b]) => `${Math.round(a)}–${Math.round(b)}°`).join(', ');
}
