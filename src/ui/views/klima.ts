// Klima-Panel: Überblick, Heatmap Breite × Jahrestag, Breitenprofil, Klimazonen-Streifen.
import { HUMIDITY_LABEL, ZONE_LABEL, type ClimateResult, type ColumnKey, type Humidity, type Zone } from '../../model/analysis';
import { Heatmap, LineChart, Strips, colorBar, de, fmtLat } from '../charts';
import { CONTEXT, HUMIDITY_COLOR, SERIES, ZONE_COLOR, blueSeq, inkOn, orangeSeq, tempScale } from '../colors';
import { t } from '../../i18n/t';
import { store } from '../store';
import { COLUMN_OPTS, card, dayTicks, download, el, seg, tile } from './common';
import { columnLabel, humidityLabel, worldName, zoneLabel } from '../model-text';

type HeatField = 'temp' | 'insol' | 'daylen' | 'ring' | 'ice' | 'guest';

export function renderKlima(root: HTMLElement, r: ClimateResult): void {
  const ref = store.reference;
  root.append(disclaimer());
  root.append(overview(r, ref));
  root.append(heatmapCard(r));
  root.append(profileCard(r, ref));
  root.append(zonesCard(r));
}

function disclaimer(): HTMLElement {
  const d = el('div', 'alert info');
  d.append(el('span', 'icon', 'i'));
  d.append(
    el(
      'span',
      undefined,
      t('Das Modell liefert zonale Mittel (Breitenbänder), keine Karte. Wo genau Wüsten, Regenwälder und Monsun liegen, hängt von Kontinentform, Gebirgen und Meeresströmungen ab. Meer, Küste und Binnenland sind drei Säulen je Breite; Küste und Binnenland sind diagnostisch (ohne Rückwirkung).'),
    ),
  );
  return d;
}

function overview(r: ClimateResult, ref: ClimateResult | null): HTMLElement {
  const name = worldName(r.name);
  const years = r.spinup.years;
  const run = r.cycle
    ? t('{name} · ausgewertet Zyklusjahr {year} von {period} · eingeschwungen nach {years} Jahren', { name, year: r.cycleYear, period: r.cycle.years, years })
    : t('{name} · ausgewertet ohne Gaststern · eingeschwungen nach {years} Jahren', { name, years });
  const c = card(t('Überblick'), `${run}${r.spinup.converged ? '' : t(' (nicht konvergiert!)')}`);
  const tiles = el('div', 'tiles');
  const eq = (a: ArrayLike<number>) => (a[r.nb / 2 - 1] + a[r.nb / 2]) / 2;
  const cmp = (_v: number, rv: number | undefined) => (rv !== undefined ? t('Erde: {v} °C', { v: de(rv, 1) }) : '');
  tiles.append(
    tile(t('Globales Jahresmittel'), `${de(r.globalMeanT, 1)} °C`, cmp(r.globalMeanT, ref?.globalMeanT), r.globalMeanT < -10 ? 'hl-bad' : undefined),
  );
  tiles.append(tile(t('Äquator (zonal)'), `${de(eq(r.stats.zonal.annual), 1)} °C`, ref ? cmp(0, eq(ref.stats.zonal.annual)) : ''));
  tiles.append(tile(t('Nordpol (Meer)'), `${de(r.stats.meer.annual[r.nb - 1], 1)} °C`, ref ? cmp(0, ref.stats.meer.annual[ref.nb - 1]) : ''));
  tiles.append(tile(t('Südpol (Meer)'), `${de(r.stats.meer.annual[0], 1)} °C`, ref ? cmp(0, ref.stats.meer.annual[0]) : ''));
  const lossPct = (1 - r.globalMeanQ / r.globalMeanQFree) * 100;
  tiles.append(
    tile(
      t('Ring nimmt global'),
      `${de(lossPct, 1)} %`,
      t('{a} W/m² von {b} W/m²', { a: de(r.globalMeanQFree - r.globalMeanQ, 1), b: de(r.globalMeanQFree, 1) }),
      lossPct > 5 ? 'hl-bad' : undefined,
    ),
  );
  if (r.guestSky) {
    tiles.append(tile(t('Gaststern-Erwärmung'), `+${de(r.guestSky.warmingGlobal, 2)} K`, t('global, hellstes − dunkelstes Jahr')));
  }
  tiles.append(tile(t('Hadley-Grenze'), `${de(r.hadleyDeg, 0)}°`, t('Trockengürtel {from}–{to}° (Abschätzung)', { from: de(r.dryBelt[0], 0), to: de(r.dryBelt[1], 0) })));
  tiles.append(tile(t('Wendekreis / Polarkreis'), `${de(r.tropicDeg, 1)}° / ${de(r.polarCircleDeg, 1)}°`));
  c.append(tiles);
  // Abstand zur Schneeball-Schwelle
  const st = el('div', 'controls-row');
  st.style.marginTop = '10px';
  const btn = el('button', undefined, store.stabilityBusy ? t('Rechnet den Kippabstand …') : t('Abstand zur Schneeball-Schwelle prüfen'));
  btn.disabled = store.stabilityBusy;
  btn.title = t(
    'Sucht, um wie viel Prozent die Hauptsonne schwächer werden darf, bevor der Planet vereist, und vergleicht mit der Erde unter derselben Eichung. Ein ganz vereister Planet bleibt im Modell (wie in echt) vereist; entscheidend ist der Abstand.',
  );
  btn.addEventListener('click', () => store.checkStability());
  st.append(btn);
  const open = el('button', undefined, t('Stabilitätskarte öffnen'));
  open.title = t('Zeigt im Tab „Stabilität“, bei welcher Neigung und Leuchtkraft die Welt kippt.');
  open.addEventListener('click', () => document.querySelector<HTMLButtonElement>('#tabs button[data-tab="stabil"]')?.click());
  st.append(open);
  const s = store.stability;
  if (s && s.forKey === store.paramsKey()) {
    const m = s.margin;
    const e = s.earth.marginPct;
    let msg: string;
    let cls: string;
    if (m.frozen) {
      msg = t('Schon vereist: Schneeball-Zustand.');
      cls = 'hl-bad';
    } else if (m.marginPct >= e - 0.5) {
      msg = t('Kippt erst bei {m} % weniger Sonnenlicht – so robust wie die Erde im Modell ({e} %).', { m: de(m.marginPct, 1), e: de(e, 1) });
      cls = 'hl-ok';
    } else {
      msg = t('Kippt schon bei {m} % weniger Sonnenlicht – knapper als die Erde im Modell ({e} %).', { m: de(m.marginPct, 1), e: de(e, 1) });
      cls = m.marginPct < e / 2 ? 'hl-bad' : '';
    }
    st.append(el('span', cls, msg));
  }
  c.append(st);
  return c;
}

function heatmapCard(r: ClimateResult): HTMLElement {
  const c = card(
    t('Jahresgang je Breite'),
    t('Waagrecht der Jahrestag (Tag 0 = Frühlings-Tagundnachtgleiche Nord), senkrecht die Breite. Linien: Wendekreise und Polarkreise; bei der Temperatur zusätzlich ITCZ (Meer) und Monsun-Reichweite (Land) als Abschätzung.'),
  );
  const field = store.ui.heatField as HeatField;
  const col = store.ui.heatColumn;
  const ctr = el('div', 'controls-row');
  ctr.append(
    seg<HeatField>(
      [
        { value: 'temp', label: t('Temperatur') },
        { value: 'insol', label: t('Einstrahlung') },
        { value: 'daylen', label: t('Tageslänge') },
        { value: 'ring', label: t('Ringschatten-Verlust') },
        { value: 'ice', label: t('Meereis') },
        { value: 'guest', label: t('Gaststern') },
      ],
      field,
      (v) => {
        store.ui.heatField = v;
        store.emit();
      },
    ),
  );
  if (field === 'temp') {
    ctr.append(
      seg<ColumnKey>(COLUMN_OPTS, col, (v) => {
        store.ui.heatColumn = v;
        store.emit();
      }),
    );
  }
  c.append(ctr);
  const cv = el('canvas', 'chart');
  c.append(cv);
  const legend = el('div');
  c.append(legend);
  const hm = new Heatmap(cv);
  const latLines = [
    { lat: r.tropicDeg, label: t('Wendekreis') },
    { lat: -r.tropicDeg, label: t('Wendekreis') },
    { lat: r.polarCircleDeg, label: t('Polarkreis') },
    { lat: -r.polarCircleDeg, label: t('Polarkreis') },
  ];
  const base = { days: r.days, nb: r.nb, lat: r.lat, xTicks: dayTicks(r), latLines, height: 330 };
  requestAnimationFrame(() => {
    if (field === 'temp') {
      const sc = tempScale(-45, 45);
      hm.set({
        ...base,
        data: r.daily[col],
        scale: sc,
        valueLabel: t('Temperatur {column}', { column: columnLabel(col) }),
        fmt: (v) => `${de(v, 1)} °C`,
        curves: [
          { name: t('ITCZ (Meer)'), color: '#191919', y: r.itczOcean },
          { name: t('Monsun (Land)'), color: '#6a4ce2', y: r.monsoonLand },
        ],
      });
      legend.append(colorBar(sc, [-40, -20, 0, 20, 40], (v) => `${v}`, '°C'));
      const lg = el('div', 'legend');
      lg.innerHTML =
        `<span><span class="ln" style="background:#191919"></span>${t('ITCZ (Meer, Abschätzung)')}</span><span><span class="ln" style="background:#6a4ce2"></span>${t('Monsun-Reichweite (Land, Abschätzung)')}</span>`;
      legend.append(lg);
    } else if (field === 'insol') {
      let mx = 0;
      for (const v of r.qSun) mx = Math.max(mx, v);
      const sc = orangeSeq(0, Math.max(100, mx));
      hm.set({
        ...base,
        data: r.qSun,
        scale: sc,
        valueLabel: t('Einstrahlung oben (Tagesmittel, mit Ring)'),
        fmt: (v) => `${de(v, 0)} W/m²`,
        extraTip: (d, i) => t('ohne Ring: {q} W/m²', { q: de(r.qFree[d * r.nb + i], 0) }),
      });
      legend.append(colorBar(sc, [0, 200, 400, 600, 800].filter((v) => v <= mx + 50), (v) => `${v}`, 'W/m²'));
    } else if (field === 'daylen') {
      const sc = blueSeq(0, store.params.planet.dayHours);
      hm.set({
        ...base,
        data: r.dayLength,
        scale: sc,
        valueLabel: t('Tageslänge'),
        fmt: (v) => `${de(v, 1)} h`,
      });
      const dh = store.params.planet.dayHours;
      legend.append(colorBar(sc, [0, dh / 4, dh / 2, (3 * dh) / 4, dh], (v) => de(v, 0), t('Stunden Tageslicht')));
    } else if (field === 'ring') {
      const sc = blueSeq(0, 1);
      hm.set({
        ...base,
        data: r.ringLossDaily,
        scale: sc,
        valueLabel: t('Verlust durch den Ringschatten'),
        fmt: (v) => `${de(v * 100, 0)} %`,
        extraTip: (d, i) => t('Einstrahlung {a} statt {b} W/m²', { a: de(r.qSun[d * r.nb + i], 0), b: de(r.qFree[d * r.nb + i], 0) }),
      });
      legend.append(colorBar(sc, [0, 0.25, 0.5, 0.75, 1], (v) => `${v * 100} %`, t('Anteil der Sonne, den der Ring wegnimmt')));
    } else if (field === 'ice') {
      let mx = 0.5;
      for (const v of r.iceThickness) mx = Math.max(mx, v);
      const sc = blueSeq(0, mx);
      hm.set({
        ...base,
        data: r.iceThickness,
        scale: sc,
        valueLabel: t('Meereisdicke'),
        fmt: (v) => `${de(v, 2)} m`,
      });
      legend.append(colorBar(sc, [0, mx / 2, mx], (v) => de(v, 1), t('m Meereis')));
    } else {
      let mx = 1;
      for (const v of r.qGuest) mx = Math.max(mx, v);
      const sc = orangeSeq(0, mx);
      hm.set({
        ...base,
        data: r.qGuest,
        scale: sc,
        valueLabel: t('Einstrahlung des Gaststerns (Tagesmittel)'),
        fmt: (v) => `${de(v, 2)} W/m²`,
      });
      legend.append(colorBar(sc, [0, mx / 2, mx], (v) => de(v, 1), t('W/m² vom Gaststern')));
    }
  });
  return c;
}

function profileCard(r: ClimateResult, ref: ClimateResult | null): HTMLElement {
  const col = store.ui.profileColumn;
  const c = card(
    t('Breitenprofil'),
    t('Jahresmittel, kältester und wärmster Monat (ein Monat = 1/12 Jahr). Die Fläche dazwischen ist die Jahresamplitude. Grau: Erde zum Vergleich. Gelb hinterlegt: Trockengürtel.'),
  );
  const ctr = el('div', 'controls-row');
  ctr.append(
    seg<ColumnKey>(COLUMN_OPTS, col, (v) => {
      store.ui.profileColumn = v;
      store.emit();
    }),
  );
  const tblBtn = el('button', undefined, t('Tabelle'));
  const csvBtn = el('button', undefined, 'CSV');
  ctr.append(tblBtn, csvBtn);
  c.append(ctr);
  const cv = el('canvas', 'chart');
  c.append(cv);
  const lg = el('div', 'legend');
  lg.innerHTML = `<span><span class="ln" style="background:${SERIES[0]}"></span>${t('kältester Monat')}</span><span><span class="ln" style="background:${SERIES[2]}"></span>${t('Jahresmittel')}</span><span><span class="ln" style="background:${SERIES[1]}"></span>${t('wärmster Monat')}</span><span><span class="ln" style="background:${CONTEXT}"></span>${t('Erde, Jahresmittel')}</span>`;
  c.append(lg);
  const s = r.stats[col];
  const lc = new LineChart(cv);
  const series = [
    { name: t('kältester'), color: SERIES[0], y: s.coldest },
    { name: t('Jahresmittel'), color: SERIES[2], y: s.annual },
    { name: t('wärmster'), color: SERIES[1], y: s.warmest },
  ];
  if (ref) series.unshift({ name: t('Erde'), color: CONTEXT, y: ref.stats[col].annual, width: 1.5 } as (typeof series)[0]);
  requestAnimationFrame(() =>
    lc.set({
      x: r.lat,
      series,
      band: { lo: s.coldest, hi: s.warmest, color: 'rgba(120,120,120,0.10)', name: t('Jahresamplitude') },
      xDomain: [-90, 90],
      xTicks: [-90, -60, -30, 0, 30, 60, 90],
      xFmt: fmtLat,
      yFmt: (v) => `${de(v, 0)} °C`,
      yLabel: `°C · ${columnLabel(col)}`,
      height: 300,
      hLines: [{ y: 0, label: '0 °C' }],
      xBands: [
        { from: r.dryBelt[0], to: r.dryBelt[1], label: t('Trockengürtel') },
        { from: -r.dryBelt[1], to: -r.dryBelt[0], label: t('Trockengürtel') },
      ],
      tipExtra: (k) => t('Zone: {zone} · {humidity}\nMonate > 20 °C: {n}', { zone: zoneLabel(r.zones[col][k]), humidity: humidityLabel(r.humidity[col][k]), n: s.monthsAbove20[k] }),
    }),
  );
  const tableBox = el('div');
  c.append(tableBox);
  tblBtn.addEventListener('click', () => {
    if (tableBox.childElementCount) {
      tableBox.innerHTML = '';
      return;
    }
    const table = el('table', 'data');
    const head = [t('Breite'), t('Jahresmittel'), t('kältester'), t('wärmster'), t('Amplitude'), t('Monate > 20 °C'), t('Zone'), t('Feuchte')];
    table.innerHTML = `<thead><tr>${head.map((h) => `<th>${h}</th>`).join('')}</tr></thead>`;
    const tb = el('tbody');
    for (let i = r.nb - 1; i >= 0; i -= 2) {
      const tr = el('tr');
      tr.innerHTML = `<td>${fmtLat(r.lat[i])}</td><td class="num">${de(s.annual[i], 1)}</td><td class="num">${de(s.coldest[i], 1)}</td><td class="num">${de(s.warmest[i], 1)}</td><td class="num">${de(s.amplitude[i], 1)}</td><td class="num">${s.monthsAbove20[i]}</td><td>${zoneLabel(r.zones[col][i])}</td><td>${humidityLabel(r.humidity[col][i])}</td>`;
      tb.append(tr);
    }
    table.append(tb);
    tableBox.append(table);
  });
  csvBtn.addEventListener('click', () => {
    const rows = ['breite;saeule;jahresmittel;kaeltester;waermster;amplitude;monate_ueber_20;zone;feuchte'];
    for (const ck of ['meer', 'land', 'kueste', 'binnen', 'zonal'] as ColumnKey[]) {
      const st = r.stats[ck];
      for (let i = 0; i < r.nb; i++) {
        rows.push(
          [r.lat[i], ck, st.annual[i].toFixed(2), st.coldest[i].toFixed(2), st.warmest[i].toFixed(2), st.amplitude[i].toFixed(2), st.monthsAbove20[i], r.zones[ck][i], r.humidity[ck][i]].join(';'),
        );
      }
    }
    download('breitenprofil.csv', rows.join('\n'), 'text/csv');
  });
  return c;
}

function zonesCard(r: ClimateResult): HTMLElement {
  const c = card(
    t('Klimazonen je Hemisphäre'),
    t('Vereinfachte Zonen aus kältestem und wärmstem Monat je Säule; darunter die Feuchte aus der Zirkulation (Abschätzung): immerfeucht = ganzjährig im ITCZ-Regengürtel, wechselfeucht = zeitweise (Monsun/Savanne), Trockengürtel um die Hadley-Grenze.'),
  );
  const cv = el('canvas', 'chart');
  c.append(cv);
  const lg = el('div', 'legend');
  for (const z of Object.keys(ZONE_LABEL)) lg.innerHTML += `<span><span class="sw" style="background:${ZONE_COLOR[z]}"></span>${zoneLabel(z as Zone)}</span>`;
  c.append(lg);
  const lg2 = el('div', 'legend');
  for (const h of Object.keys(HUMIDITY_LABEL)) lg2.innerHTML += `<span><span class="sw" style="background:${HUMIDITY_COLOR[h]}"></span>${humidityLabel(h as Humidity)}</span>`;
  c.append(lg2);
  const st = new Strips(cv);
  const zoneNames = Object.fromEntries((Object.keys(ZONE_LABEL) as Zone[]).map((z) => [z, zoneLabel(z)]));
  const humidityNames = Object.fromEntries((Object.keys(HUMIDITY_LABEL) as Humidity[]).map((h) => [h, humidityLabel(h)]));
  const zoneRow = (k: ColumnKey) => ({ label: columnLabel(k), cats: r.zones[k], colors: ZONE_COLOR, names: zoneNames, ink: inkOn });
  const humRow = (k: ColumnKey, label: string) => ({
    label,
    cats: r.humidity[k],
    colors: HUMIDITY_COLOR,
    names: humidityNames,
    ink: inkOn,
    height: 16,
  });
  requestAnimationFrame(() =>
    st.set({
      lat: r.lat,
      bandDeg: 180 / r.nb,
      rows: [zoneRow('meer'), zoneRow('kueste'), zoneRow('binnen'), zoneRow('land'), humRow('meer', t('Feuchte Meer')), humRow('binnen', t('Feuchte Land'))],
      marks: [
        { lat: r.tropicDeg, label: '' },
        { lat: -r.tropicDeg, label: '' },
        { lat: r.polarCircleDeg, label: '' },
        { lat: -r.polarCircleDeg, label: '' },
      ],
    }),
  );
  c.append(el('p', 'note', t('Senkrechte Striche: Wendekreise und Polarkreise. Windgürtel und Zellgrenzen stehen im Azgaar-Export.')));
  return c;
}
