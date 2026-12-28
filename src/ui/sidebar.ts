// Parameterleiste: Gruppen, Regler mit Zahlenfeld, Herkunftsmarke, Warnungen, abgeleitete Werte.
import { t } from '../i18n/t';
import { deriveConstellation } from '../model/constellation';
import { deriveGuest } from '../model/guest';
import { derivePlanet, planetFlags } from '../model/planet';
import type { Params } from '../model/params';
import { de } from './charts';
import { constellationLines, setStarMass } from './constellation';
import { planetFlagText } from './model-text';
import { constellationFlags } from '../model/validity';
import { GROUPS, SOURCE_LABEL, SOURCE_TIP, getPath, setPath, type Item, type NumParam } from './schema';
import { store } from './store';

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};

export function badge(src: keyof typeof SOURCE_LABEL): HTMLElement {
  const b = el('span', `badge ${src}`, SOURCE_LABEL[src]);
  b.title = SOURCE_TIP[src];
  return b;
}

interface Bound {
  item: Item;
  row: HTMLElement;
  update: () => void;
}

const bound: Bound[] = [];
const infos = new Map<string, HTMLElement>();

function numControl(it: NumParam): Bound {
  const row = el('div', 'param');
  const top = el('div', 'top');
  const name = el('span', 'name', it.label);
  name.title = it.tip;
  const num = el('input') as HTMLInputElement;
  num.type = 'number';
  const sc = it.scale ?? 1;
  num.step = String(it.step * sc);
  num.min = String(it.min * sc);
  num.max = String(it.max * sc);
  const unit = el('span', 'unit', it.unit ?? '');
  top.append(name, badge(it.source), num, unit);
  const range = el('input') as HTMLInputElement;
  range.type = 'range';
  range.min = String(it.min);
  range.max = String(it.max);
  range.step = String(it.step);
  range.title = it.tip;
  if (it.bands?.length) {
    const stops = it.bands
      .map((b) => {
        const a = ((b.from - it.min) / (it.max - it.min)) * 100;
        const c = ((b.to - it.min) / (it.max - it.min)) * 100;
        return `transparent ${a}%, ${b.color}55 ${a}%, ${b.color}55 ${c}%, transparent ${c}%`;
      })
      .join(',');
    range.style.background = `linear-gradient(90deg, ${stops})`;
    range.style.borderRadius = '4px';
  }
  const warn = el('div', 'pwarn');
  row.append(top, range, warn);
  const apply = (v: number) => {
    const clamped = Math.min(it.max, Math.max(it.min, v));
    // the star's mass brings its main-sequence luminosity along; the luminosity slider overrides it afterwards
    if (it.path === 'sun.massMsun') setStarMass(store.params, clamped);
    else setPath(store.params, it.path, clamped);
    if (it.path === 'guest.cyclePhase') store.selectCycle(clamped);
    else {
      store.touch();
      store.recompute();
    }
    refreshAll();
  };
  range.addEventListener('input', () => apply(parseFloat(range.value)));
  num.addEventListener('change', () => apply(parseFloat(num.value) / sc));
  const update = () => {
    const v = getPath(store.params, it.path) as number;
    range.value = String(v);
    if (document.activeElement !== num) num.value = (v * sc).toFixed(it.digits ?? 2);
    const w = it.warn ? it.warn(v, store.params) : null;
    warn.textContent = w ? w.text : '';
    warn.className = `pwarn ${w?.level === 'gelb' ? 'y' : ''}`;
  };
  return { item: it, row, update };
}

function control(it: Item): Bound {
  if (it.kind === 'num') return numControl(it);
  if (it.kind === 'bool') {
    const row = el('div', 'param');
    const top = el('label', 'top');
    const cb = el('input') as HTMLInputElement;
    cb.type = 'checkbox';
    const name = el('span', 'name', it.label);
    name.title = it.tip;
    top.append(cb, name, badge(it.source));
    row.append(top);
    cb.addEventListener('change', () => {
      setPath(store.params, it.path, cb.checked);
      store.touch();
      store.recompute(0);
      refreshAll();
    });
    return { item: it, row, update: () => (cb.checked = getPath(store.params, it.path) as boolean) };
  }
  if (it.kind === 'choice') {
    const row = el('div', 'param');
    const top = el('div', 'top');
    const name = el('span', 'name', it.label);
    name.title = it.tip;
    const sel = el('select') as HTMLSelectElement;
    for (const o of it.options) {
      const op = el('option', undefined, o.label) as HTMLOptionElement;
      op.value = o.value;
      sel.append(op);
    }
    top.append(name, badge(it.source), sel);
    row.append(top);
    sel.addEventListener('change', () => {
      setPath(store.params, it.path, sel.value);
      store.touch();
      store.recompute(0);
      refreshAll();
    });
    return { item: it, row, update: () => (sel.value = getPath(store.params, it.path) as string) };
  }
  const box = el('div', 'derived');
  infos.set(it.id, box);
  return { item: it, row: box, update: () => {} };
}

function planetInfo(p: Params): string {
  const d = derivePlanet(p.planet);
  const locked = constellationFlags(p).some((f) => f.code === 'tidalLock');
  const lines = [
    t('Umfang {c} Tsd. km · Fläche {a} Mio. km²', { c: de(d.circumferenceKm / 1000, 1), a: de(d.surfaceAreaKm2 / 1e6, 0) }),
    t('Schwerkraft {g} g · Dichte {rho} g/cm³ · Masse {m} M⊕', { g: de(d.gravityG, 2), rho: de(d.densityGcm3, 2), m: de(d.massME, 2) }),
    locked
      ? t('gebundene Rotation: nein (festgelegt); bei diesem Abstand aber wahrscheinlich, siehe Hauptsonne · Jahreslänge: unter Hauptsonne')
      : t('gebundene Rotation: nein (festgelegt) · Jahreslänge: unter Hauptsonne'),
    t('Wendekreise ±{tropic}° · Polarkreise ±{polar}°', { tropic: de(p.planet.obliquityDeg, 1), polar: de(90 - p.planet.obliquityDeg, 1) }),
  ];
  for (const f of planetFlags(d.gravityG, d.densityGcm3)) lines.push(`⚠ ${planetFlagText(f)}`);
  return lines.join('\n');
}

function guestInfo(p: Params): string {
  const g = deriveGuest(p.guest, deriveConstellation(p.sun, p.planet));
  const year = p.guest.cyclePhase * g.periodYears;
  return [
    t('Jahr {year} von {period} (0 = Periastron)', { year: de(year, 1), period: de(g.periodYears, 1) }),
    t('Periastron {peri} AE · Apastron {apo} AE', { peri: de(g.periAU, 1), apo: de(g.apoAU, 1) }),
    t('Licht max {pct} % S₀ ≈ {lux} lx ({moons} Vollmonde)', { pct: de(g.fluxMax * 100, 2), lux: de(g.luxMax, 0), moons: de(g.fullMoonsMax, 0) }),
    t('Licht min {pct} % S₀ ≈ {lux} lx ({moons} Vollmonde)', { pct: de(g.fluxMin * 100, 3), lux: de(g.luxMin, 0), moons: de(g.fullMoonsMin, 0) }),
    t('helle Jahre {years} je Umlauf · Holman-Wiegert-Grenze {au} AE', { years: de(g.brightYears, 1), au: de(g.holmanWiegertAU, 2) }),
  ].join('\n');
}

function refreshInfos(): void {
  const p = store.params;
  const pi = infos.get('planetDerived');
  if (pi) {
    pi.style.whiteSpace = 'pre-line';
    pi.textContent = planetInfo(p);
  }
  const si = infos.get('sunDerived');
  if (si) {
    si.style.whiteSpace = 'pre-line';
    si.textContent = constellationLines(p).join('\n');
  }
  const gi = infos.get('guestDerived');
  if (gi) {
    gi.style.whiteSpace = 'pre-line';
    gi.textContent = p.guest.enabled ? guestInfo(p) : '';
    gi.style.display = p.guest.enabled ? '' : 'none';
  }
}

/** Opens a parameter group (its id in schema.ts) and brings it to the top of the sidebar. */
export function openGroup(id: string): void {
  const g = document.querySelector<HTMLDetailsElement>(`details.group[data-group="${id}"]`);
  if (!g) return;
  g.open = true;
  g.scrollIntoView({ block: 'start' });
}

export function refreshAll(): void {
  for (const b of bound) {
    const w = 'when' in b.item && b.item.when ? b.item.when(store.params) : true;
    b.row.style.display = w ? '' : 'none';
    b.update();
  }
  refreshInfos();
}

export function buildSidebar(root: HTMLElement): void {
  root.innerHTML = '';
  const legend = el('div', 'note');
  legend.style.margin = '6px 0 8px';
  legend.append(t('Herkunft:'), ' ');
  for (const s of ['annahme', 'eichung', 'referenz'] as const) {
    legend.append(badge(s), ' ');
  }
  root.append(legend);
  for (const g of GROUPS) {
    const det = el('details', 'group') as HTMLDetailsElement;
    det.open = g.open ?? false;
    det.dataset.group = g.id;
    const sum = el('summary', undefined, g.title);
    det.append(sum);
    if (g.hint) det.append(el('div', 'hint', g.hint));
    for (const it of g.items) {
      const b = control(it);
      bound.push(b);
      det.append(b.row);
    }
    root.append(det);
  }
  refreshAll();
}
