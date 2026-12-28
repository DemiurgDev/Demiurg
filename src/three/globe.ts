// Globus tab: thin chrome around the GlobeViewer (src/globe/viewer.ts). Only controls, legend, overlay text and the
// conversion of the model result into images and directions live here; drawing, camera, picking and cleanup are the
// viewer's. Test hook: window.__demiurg.globe is the viewer while the tab is open, null afterwards.
import { t } from '../i18n/t';
import { ZONE_LABEL, type ClimateResult, type ColumnKey, type Zone } from '../model/analysis';
import { DEG } from '../model/constants';
import { GlobeViewer, type RgbaImage } from '../globe/viewer';
import { colorBar, de, fmtLat } from '../ui/charts';
import { ZONE_COLOR } from '../ui/colors';
import { store } from '../ui/store';
import { COLUMN_OPTS, card, el, seg } from '../ui/views/common';
import { GLOBE_FIELDS, buildField, type FieldTexture, type GlobeField } from './fields';
import { columnLabel, worldName, zoneLabel } from '../ui/model-text';

declare global {
  interface Window {
    /** Test hooks: the viewer of the Globus tab and of the Karte tab (src/three/karte.ts) while open. */
    __demiurg?: { globe: GlobeViewer | null; karte?: GlobeViewer | null; editor?: import('../editor').EditorHook | null };
  }
}

const ui = { field: 'temp' as GlobeField, col: 'binnen' as ColumnKey, playing: false };

export function mount(root: HTMLElement, r0: ClimateResult): () => void {
  let r = r0;
  const c = card(
    t('Globus'),
    t('Der Planet eingefärbt nach dem gewählten Feld (zonale Mittel, Tagesmittel), dazu Tag und Nacht für die Uhrzeit und der Ringschatten live. Wendekreise (gelb) und Polarkreise (weiß). Ziehen dreht, Mausrad zoomt.'),
  );
  const ctr = el('div', 'controls-row');
  c.append(ctr);
  const wrap = el('div', 'three-wrap');
  const overlay = el('div', 'three-overlay');
  overlay.style.whiteSpace = 'pre-line';
  wrap.append(overlay);
  c.append(wrap);
  const legend = el('div');
  c.append(legend);
  const sliders = el('div');
  c.append(sliders);
  root.append(c);

  const viewer = new GlobeViewer();
  viewer.mount(wrap);
  (window.__demiurg ??= { globe: null }).globe = viewer;

  let field: FieldTexture | null = null;
  let hoverLat: number | null = null;

  function rebuildStatic(): void {
    const p = store.params;
    const eps = p.planet.obliquityDeg;
    viewer.setGuides(
      [{ latDeg: 0, color: 0x8a8a8a }, ...[1, -1].flatMap((s) => [{ latDeg: s * eps, color: 0xffd84d }, { latDeg: s * (90 - eps), color: 0xffffff }])],
      true,
    );
    field?.tex.dispose();
    field = buildField(r, ui.field, ui.col, p.planet.dayHours);
    viewer.setZonalField(field.tex.image as RgbaImage);
    legend.innerHTML = '';
    if (ui.field === 'zone') {
      const lg = el('div', 'legend');
      for (const z of Object.keys(ZONE_LABEL)) {
        const item = el('span');
        const sw = el('span', 'sw');
        sw.style.background = ZONE_COLOR[z];
        item.append(sw, zoneLabel(z as Zone));
        lg.append(item);
      }
      legend.append(lg);
    } else if (field.scale) {
      const sc = field.scale;
      const ticks = ui.field === 'temp' ? [-40, -20, 0, 20, 40] : [sc.lo, (sc.lo + sc.hi) / 2, sc.hi];
      legend.append(colorBar(sc, ticks, (v) => (ui.field === 'ring' ? `${Math.round(v * 100)} %` : de(v, ui.field === 'ice' ? 1 : 0)), field.unit || '%'));
    }
    updateTime();
  }

  /** Sun, day and overlay text from store.ui.day / store.ui.hour. */
  function updateTime(): void {
    const p = store.params;
    const d = Math.min(r.days - 1, Math.floor(store.ui.day));
    const dec = r.declDeg[d] * DEG;
    // Subsolar point: longitude from the clock time (12 h = longitude 0)
    const lon = -((store.ui.hour - p.planet.dayHours / 2) / p.planet.dayHours) * 2 * Math.PI;
    const ring = p.ring.enabled ? { inner: p.ring.innerRP, outer: p.ring.outerRP, transmission: p.ring.transmission, slant: p.ring.slantPath } : null;
    viewer.setSunRing({ sun: [Math.cos(dec) * Math.cos(lon), Math.cos(dec) * Math.sin(lon), Math.sin(dec)], ring, arrow: true });
    viewer.setDay((d + 0.5) / r.days);
    updateOverlay();
  }

  /** Overlay text: day, field and the value under the mouse (does not redraw the globe). */
  function updateOverlay(): void {
    const d = Math.min(r.days - 1, Math.floor(store.ui.day));
    const lines = [
      t('{name} · Tag {d} · Sonnendeklination {dec}°', { name: worldName(r.name), d, dec: de(r.declDeg[d], 1) }),
      t('Feld: {field}', { field: `${field?.label ?? ''}${ui.field === 'temp' || ui.field === 'zone' ? ` (${columnLabel(ui.col)})` : ''}` }),
    ];
    if (hoverLat !== null && field) {
      const i = Math.min(r.nb - 1, Math.max(0, Math.floor(((hoverLat + 90) / 180) * r.nb)));
      const v = field.value(d, i);
      const txt =
        ui.field === 'zone'
          ? zoneLabel(r.zones[ui.col][i])
          : ui.field === 'ring'
            ? `${de(v * 100, 0)} %`
            : `${de(v, ui.field === 'ice' ? 2 : 1)} ${field.unit}`;
      lines.push(t('Maus: {lat} → {value}', { lat: fmtLat(r.lat[i]), value: txt }));
    }
    overlay.textContent = lines.join('\n');
  }

  function buildControls(): void {
    ctr.innerHTML = '';
    ctr.append(
      seg<GlobeField>(GLOBE_FIELDS, ui.field, (v) => {
        ui.field = v;
        buildControls();
        rebuildStatic();
      }),
    );
    if (ui.field === 'temp' || ui.field === 'zone') {
      ctr.append(
        seg<ColumnKey>(COLUMN_OPTS, ui.col, (v) => {
          ui.col = v;
          buildControls();
          rebuildStatic();
        }),
      );
    }
  }

  function slider(label: string, min: number, max: number, step: number, get: () => number, set: (v: number) => void, fmt: (v: number) => string) {
    const row = el('div', 'slider-row');
    const rng = el('input') as HTMLInputElement;
    rng.type = 'range';
    rng.min = String(min);
    rng.max = String(max);
    rng.step = String(step);
    rng.value = String(get());
    const val = el('span', 'val', fmt(get()));
    rng.addEventListener('input', () => {
      set(parseFloat(rng.value));
      val.textContent = fmt(get());
      updateTime();
    });
    row.append(el('span', undefined, label), rng, val);
    sliders.append(row);
    return { rng, val, refresh: () => ((rng.value = String(get())), (val.textContent = fmt(get()))) };
  }

  const daySl = slider(
    t('Tag des Jahres'),
    0,
    r.days - 1,
    1,
    () => store.ui.day,
    (v) => (store.ui.day = v),
    (v) => t('Tag {d} · δ {dec}°', { d: Math.round(v), dec: de(r.declDeg[Math.round(v)] ?? 0, 1) }),
  );
  slider(
    t('Uhrzeit (Länge 0°)'),
    0,
    store.params.planet.dayHours,
    0.1,
    () => store.ui.hour,
    (v) => (store.ui.hour = v),
    (v) => `${de(v, 1)} h`,
  );

  // Year playback: a frame loop only while playing; otherwise the viewer draws only on changes
  let raf = 0;
  let last = 0;
  const step = (now: number) => {
    const dt = last ? (now - last) / 1000 : 0;
    last = now;
    store.ui.day = (store.ui.day + dt * 30) % r.days;
    daySl.refresh();
    updateTime();
    raf = requestAnimationFrame(step);
  };
  const playRow = el('div', 'controls-row');
  const play = el('button', 'primary', t('Jahresablauf abspielen'));
  const setPlaying = (on: boolean) => {
    ui.playing = on;
    play.textContent = on ? t('Anhalten') : t('Jahresablauf abspielen');
    cancelAnimationFrame(raf);
    raf = 0;
    last = 0;
    if (on) raf = requestAnimationFrame(step);
  };
  play.addEventListener('click', () => setPlaying(!ui.playing));
  playRow.append(play);
  sliders.append(playRow);

  buildControls();
  rebuildStatic();
  setPlaying(ui.playing);

  const onResult = () => {
    if (!store.result) return;
    r = store.result;
    daySl.rng.max = String(r.days - 1); // the year may have another length now
    daySl.refresh();
    rebuildStatic();
  };
  window.addEventListener('demiurg-result', onResult);

  viewer.canvas.addEventListener('pointermove', (e) => {
    const rect = viewer.canvas.getBoundingClientRect();
    hoverLat = viewer.pick(e.clientX - rect.left, e.clientY - rect.top)?.latDeg ?? null;
    updateOverlay();
  });

  return () => {
    cancelAnimationFrame(raf);
    window.removeEventListener('demiurg-result', onResult);
    field?.tex.dispose();
    viewer.dispose();
    if (window.__demiurg?.globe === viewer) window.__demiurg.globe = null;
  };
}
