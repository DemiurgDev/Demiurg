// Region table of the map editor: a new region by name, one row per region (colour, name, area, share of the planet,
// Zeigen, Löschen), the active region (the one the region brush and the fill paint), and the "nur Land" lock.
// Contract: DOM only, holds no world state; calls back and redraws on refresh(). Test hooks: data-region="<id>" on
// the rows (class "on" for the active one), data-region-action="new|select|show|delete" on the buttons,
// data-region-name on the name inputs, data-region-color on the colour inputs, data-edit="land-only" on the lock,
// data-region-new on the name field of a new region, data-region-notice on the message line.
import { t } from '../i18n/t';
import { fmtNum } from '../i18n/format';
import type { RegionStat } from '../map';
import { el } from '../ui/views/common';
import type { Region } from '../world';

export interface RegionPanelCallbacks {
  create(name: string): void;
  select(id: string): void;
  rename(id: string, name: string): void;
  recolor(id: string, color: string): void;
  show(id: string): void;
  remove(id: string): void;
  landOnly(on: boolean): void;
}

export interface RegionPanelState {
  regions: readonly Region[];
  stats: ReadonlyMap<number, RegionStat>;
  active: string | null;
  landOnly: boolean;
  /** Surface of the planet, km² (for the area column). */
  planetKm2: number;
  readOnly: boolean;
  /** Rows of the map grid, and the width of a cell at the equator as text (km). */
  rows: number;
  cellKm: string;
}

export function buildRegionPanel(host: HTMLElement, cb: RegionPanelCallbacks) {
  const box = el('div', 'regions');
  const head = el('div', 'controls-row');
  const name = el('input');
  name.type = 'text';
  name.placeholder = t('Name der neuen Region');
  name.dataset.regionNew = '';
  const add = el('button', undefined, t('Neue Region'));
  add.dataset.regionAction = 'new';
  add.title = t('Legt eine Region ohne Zellen an und macht sie aktiv; dann mit „Region“ malen oder mit „Füllen“ eine Fläche füllen.');
  const submit = () => {
    const n = name.value.trim();
    if (!n) return void name.focus();
    cb.create(n);
    name.value = '';
  };
  add.addEventListener('click', submit);
  name.addEventListener('keydown', (e) => e.key === 'Enter' && submit());
  const lockL = el('label');
  const lock = el('input');
  lock.type = 'checkbox';
  lock.dataset.edit = 'land-only';
  lock.addEventListener('change', () => cb.landOnly(lock.checked));
  lockL.append(lock, ' ' + t('nur Land'));
  lockL.title = t('Region und Füllen setzen nur Landzellen (über dem Meeresspiegel); Füllen läuft dann nicht übers Meer. Radieren wirkt überall.');
  head.append(el('label', undefined, t('Regionen')), name, add, lockL);
  const table = el('table', 'data region-table');
  const empty = el('p', 'note');
  const hint = el('p', 'note');
  const hintText = (h: number, km: string) => t('Eine Region ist eine Menge von Rasterzellen (hier {w} × {h} Zellen, am Äquator etwa {km} km breit); Grenzen liegen auf Zellkanten. Die Kennung (für Notiz-Links) entsteht aus dem ersten Namen (nur a–z und Ziffern; andere Schriften ergeben „region“) und bleibt beim Umbenennen gleich; die Kennung einer gelöschten Region wird nie wieder vergeben. Das Klima kennt keine Regionen.', { w: fmtNum(2 * h, 0), h: fmtNum(h, 0), km });
  const notice = el('p', 'note');
  notice.dataset.regionNotice = '';
  box.append(head, notice, table, empty, hint);
  host.append(box);

  function refresh(s: RegionPanelState): void {
    notice.textContent = '';
    hint.textContent = hintText(s.rows, s.cellKm);
    lock.checked = s.landOnly;
    add.disabled = name.disabled = s.readOnly;
    empty.textContent = s.regions.length ? '' : t('Noch keine Regionen. Gib einen Namen ein und lege sie mit „Neue Region“ an.');
    table.replaceChildren();
    if (!s.regions.length) return;
    const tr0 = el('tr');
    for (const h of [t('Farbe'), t('Name'), t('Fläche'), t('Anteil'), '']) tr0.append(el('th', undefined, h));
    table.append(tr0);
    for (const r of s.regions) {
      const st = s.stats.get(r.index);
      const tr = el('tr', r.id === s.active ? 'on' : '');
      tr.dataset.region = r.id;
      const color = el('input');
      color.type = 'color';
      color.value = r.color;
      color.dataset.regionColor = r.id;
      color.disabled = s.readOnly;
      color.addEventListener('change', () => cb.recolor(r.id, color.value));
      const nm = el('input');
      nm.type = 'text';
      nm.value = r.name;
      nm.dataset.regionName = r.id;
      nm.disabled = s.readOnly;
      nm.title = t('Kennung: {id}', { id: r.id });
      nm.addEventListener('change', () => (nm.value.trim() ? cb.rename(r.id, nm.value.trim()) : (nm.value = r.name)));
      const km2 = st ? st.share * s.planetKm2 : 0;
      const area = el('td', 'num', st ? t('{a} km²', { a: fmtNum(km2, 0) }) : t('leer'));
      const share = el('td', 'num', st ? t('{p} %', { p: fmtNum(100 * st.share, st.share < 0.001 ? 3 : 2) }) : '');
      const acts = el('td');
      const pick = el('button', r.id === s.active ? 'on' : '', t('Aktiv'));
      pick.dataset.regionAction = 'select';
      pick.title = t('Diese Region malt der Pinsel „Region“ und füllt „Füllen“.');
      pick.addEventListener('click', () => cb.select(r.id));
      const show = el('button', undefined, t('Zeigen'));
      show.dataset.regionAction = 'show';
      show.disabled = !st;
      show.addEventListener('click', () => cb.show(r.id));
      const del = el('button', undefined, t('Löschen'));
      del.dataset.regionAction = 'delete';
      del.disabled = s.readOnly;
      del.title = t('Löscht die Region und ihre Zellen (rückgängig mit Strg+Z).');
      del.addEventListener('click', () => cb.remove(r.id));
      acts.append(pick, show, del);
      const c1 = el('td'), c2 = el('td');
      c1.append(color);
      c2.append(nm);
      tr.append(c1, c2, area, share, acts);
      table.append(tr);
    }
  }

  /** Shows a short message above the table until the next refresh. */
  function notice_(text: string): void {
    notice.textContent = text;
  }

  return { refresh, notice: notice_ };
}
