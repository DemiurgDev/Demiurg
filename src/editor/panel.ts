// Tool palette of the map editor: tool buttons, brush radius (km) and strength, sea-level slider, undo/redo,
// live ocean share and a land-by-latitude sparkline.
// Contract: DOM only; knows the settings object and calls back, holds no world state. refresh(stats) redraws the
// numbers; the caller decides when (at most once per animation frame). Test hooks: data-tool on the tool buttons,
// data-edit="undo|redo|sea|radius|strength" on the controls.
import { t } from '../i18n/t';
import { fmtNum } from '../i18n/format';
import { setupCanvas } from '../ui/charts';
import { AXIS, SERIES } from '../ui/colors';
import { el } from '../ui/views/common';
import { SEA_LEVEL_RANGE, type Tool } from './session';

/** Region tools: paint the active region, erase regions, flood-fill with the active region. */
export type RegionTool = 'region' | 'erase' | 'fill';
export type PanelTool = Tool | RegionTool | 'view';

export interface PanelSettings { tool: PanelTool; radiusKm: number; strength: number }

export interface PanelCallbacks {
  tool(t: PanelTool): void;
  seaInput(m: number): void;
  seaCommit(): void;
  undo(): void;
  redo(): void;
}

export interface PanelStats {
  ocean: number;
  bands: Float64Array;
  seaLevelM: number;
  canUndo: boolean;
  canRedo: boolean;
  /** the climate reads the map (land mode 'map') */
  climateReadsMap: boolean;
}

const TOOLS: { value: PanelTool; label: string; tip: string }[] = [
  { value: 'view', label: t('Drehen'), tip: t('Linke Maustaste dreht den Globus; es wird nichts gemalt.') },
  { value: 'land', label: t('Land'), tip: t('Meereszellen im Pinsel werden Land, 100 m über dem Meeresspiegel.') },
  { value: 'ocean', label: t('Ozean'), tip: t('Landzellen im Pinsel werden Meer, 200 m unter dem Meeresspiegel.') },
  { value: 'raise', label: t('Heben'), tip: t('Hebt um bis zu 100 m je Tupfer, mal Stärke, zum Rand hin weniger.') },
  { value: 'lower', label: t('Senken'), tip: t('Senkt um bis zu 100 m je Tupfer, mal Stärke, zum Rand hin weniger.') },
  { value: 'smooth', label: t('Glätten'), tip: t('Gleicht jede Zelle an das flächengewichtete Mittel ihrer Nachbarn an.') },
  { value: 'region', label: t('Region'), tip: t('Malt die aktive Region (Tabelle unten) in den Pinsel; mit „nur Land“ nur auf Land.') },
  { value: 'erase', label: t('Radieren'), tip: t('Nimmt die Zellen im Pinsel aus jeder Region.') },
  { value: 'fill', label: t('Füllen'), tip: t('Ein Klick füllt die zusammenhängende Fläche gleicher Region (oder ohne Region) mit der aktiven Region; mit „nur Land“ nicht übers Meer.') },
];

export const RADIUS_KM: readonly [number, number] = [25, 2000];

function slider(name: string, min: number, max: number, step: number, value: number): HTMLInputElement {
  const s = el('input');
  Object.assign(s, { type: 'range', min: String(min), max: String(max), step: String(step), value: String(value) });
  s.dataset.edit = name;
  return s;
}

export function buildPanel(host: HTMLElement, settings: PanelSettings, seaLevelM: number, cb: PanelCallbacks) {
  const tools = el('div', 'seg');
  const buttons = new Map<PanelTool, HTMLButtonElement>();
  for (const o of TOOLS) {
    const b = el('button', o.value === settings.tool ? 'on' : '', o.label);
    b.dataset.tool = o.value;
    b.title = o.tip;
    b.addEventListener('click', () => {
      for (const [v, x] of buttons) x.classList.toggle('on', v === o.value);
      cb.tool(o.value);
    });
    buttons.set(o.value, b);
    tools.append(b);
  }
  const undoB = el('button', undefined, t('Rückgängig'));
  undoB.dataset.edit = 'undo';
  undoB.title = t('Strg+Z');
  undoB.addEventListener('click', () => cb.undo());
  const redoB = el('button', undefined, t('Wiederholen'));
  redoB.dataset.edit = 'redo';
  redoB.title = t('Strg+Y oder Strg+Umschalt+Z');
  redoB.addEventListener('click', () => cb.redo());

  const radius = slider('radius', RADIUS_KM[0], RADIUS_KM[1], 25, settings.radiusKm);
  const radiusL = el('label');
  const strength = slider('strength', 5, 100, 5, Math.round(settings.strength * 100));
  const strengthL = el('label');
  const showBrush = () => {
    radiusL.textContent = t('Radius {r} km', { r: fmtNum(settings.radiusKm, 0) });
    strengthL.textContent = t('Stärke {s} %', { s: fmtNum(settings.strength * 100, 0) });
  };
  radius.addEventListener('input', () => ((settings.radiusKm = Number(radius.value)), showBrush()));
  strength.addEventListener('input', () => ((settings.strength = Number(strength.value) / 100), showBrush()));
  showBrush();

  const sea = slider('sea', SEA_LEVEL_RANGE[0], SEA_LEVEL_RANGE[1], 10, seaLevelM);
  const seaL = el('label');
  sea.addEventListener('input', () => cb.seaInput(Number(sea.value)));
  sea.addEventListener('change', () => cb.seaCommit());

  const row1 = el('div', 'controls-row');
  row1.append(tools, undoB, redoB);
  const row2 = el('div', 'controls-row');
  row2.append(radiusL, radius, strengthL, strength, seaL, sea);
  const stats = el('div', 'controls-row');
  const statsL = el('label');
  const spark = el('canvas');
  spark.style.width = '220px';
  spark.title = t('Landanteil je 2°-Breitenband, von 90° N (links) bis 90° S (rechts)');
  const coupling = el('label');
  coupling.dataset.coupling = '';
  stats.append(statsL, spark, el('label', undefined, t('Land nach Breite (N → S)')), coupling);
  const hint = el('p', 'note', t('Mit einem Malwerkzeug malt die linke Maustaste und die rechte dreht den Globus; mit „Drehen“ dreht die linke. Das Mausrad zoomt. Beim Malen wird nichts gerechnet: Nach einer Änderung zeigt die Kopfzeile „Klima veraltet“ (oder „Karte nicht im Klima“) und den Knopf „Neu berechnen“. Ins Klima geht von der Karte nur der Landanteil je 2°-Breitenband ein; Höhe und Lage der Kontinente wirken noch nicht, und Becken unter dem Meeresspiegel zählen als Ozean.'));
  host.append(row1, row2, stats, hint);

  function refresh(s: PanelStats): void {
    if (document.activeElement !== sea) sea.value = String(s.seaLevelM);
    seaL.textContent = t('Meeresspiegel {m} m', { m: fmtNum(s.seaLevelM, 0) });
    undoB.disabled = !s.canUndo;
    redoB.disabled = !s.canRedo;
    statsL.textContent = t('Ozean {o} % · Land {l} %', { o: fmtNum(100 * s.ocean, 1), l: fmtNum(100 * (1 - s.ocean), 1) });
    coupling.dataset.coupling = s.climateReadsMap ? 'map' : 'off';
    coupling.textContent = s.climateReadsMap
      ? t('Klima: Landanteil aus dieser Karte')
      : t('Klima liest diese Karte nicht (Landverteilung in der Parameterleiste nicht „aus der Karte“)');
    const { ctx, w, h } = setupCanvas(spark, 28);
    const n = s.bands.length;
    ctx.strokeStyle = AXIS;
    ctx.beginPath();
    ctx.moveTo(0, h - 0.5);
    ctx.lineTo(w, h - 0.5);
    ctx.moveTo(w / 2, 0);
    ctx.lineTo(w / 2, h);
    ctx.stroke();
    ctx.strokeStyle = SERIES[1];
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (let b = 0; b < n; b++) {
      const x = ((b + 0.5) / n) * w, y = h - 1 - s.bands[b] * (h - 3);
      if (b) ctx.lineTo(x, y);
      else ctx.moveTo(x, y);
    }
    ctx.stroke();
  }

  return { refresh };
}
