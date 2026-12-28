// Prüfpunkte und Azgaar-Export.
import type { CheckpointConfig, ClimateResult } from '../../model/analysis';
import { COLUMNS } from '../../model/analysis';
import { LineChart, Strips, de, fmtLat } from '../charts';
import { CONTEXT, SERIES } from '../colors';
import { store } from '../store';
import { card, download, el, rangesText, tile } from './common';
import { azgaarNoteText, beltName, checkpointNoteText, checkpointValueLabel, columnLabel, tierNoteText, worldName } from '../model-text';
import { t } from '../../i18n/t';
import { checkpointProblem } from '../../world';

export function renderPruef(root: HTMLElement, r: ClimateResult): void {
  root.append(checkpointsCard(r));
  root.append(azgaarCard(r));
}

function tableHead(...titles: string[]): HTMLElement {
  const head = el('thead');
  const row = el('tr');
  row.append(...titles.map((h) => el('th', undefined, h)));
  head.append(row);
  return head;
}

function checkpointsCard(r: ClimateResult): HTMLElement {
  const c = card(
    t('Prüfpunkte'),
    t('Für jeden Punkt die Breiten (Nord und Süd), auf denen das vereinfachte Kriterium erfüllt ist. Die Kriterien stehen in config/pruefpunkte.json und lassen sich hier laden und speichern. Ein geladener Satz wird mit der Welt gespeichert; „Standard“ entfernt ihn.'),
  );
  const ctr = el('div', 'controls-row');
  const file = el('input') as HTMLInputElement;
  file.type = 'file';
  file.accept = '.json,application/json';
  file.style.display = 'none';
  file.dataset.cp = 'file'; // data-cp: test hooks
  const load = el('button', undefined, t('Prüfpunkte laden …'));
  load.addEventListener('click', () => file.click());
  file.addEventListener('change', async () => {
    const f = file.files?.[0];
    if (!f) return;
    try {
      const cfg = JSON.parse(await f.text()) as CheckpointConfig;
      const bad = checkpointProblem(cfg);
      if (bad && bad.at === null) throw new Error(t('Feld „pruefpunkte“ fehlt.'));
      if (bad) throw new Error(t('Prüfpunkt {n}: Feld „{key}“ hat keinen gültigen Wert.', { n: bad.at! + 1, key: bad.key }));
      store.setCheckpoints({ source: f.name, config: cfg });
    } catch (e) {
      alert(t('Datei nicht lesbar: {error}', { error: e instanceof Error ? e.message : String(e) }));
    }
  });
  const save = el('button', undefined, t('Speichern'));
  save.addEventListener('click', () => download('pruefpunkte.json', JSON.stringify(store.checkpoints, null, 2), 'application/json'));
  const reset = el('button', undefined, t('Standard'));
  reset.dataset.cp = 'reset';
  reset.addEventListener('click', () => store.setCheckpoints(null));
  const source = el('span', 'note', t('Quelle: {source}', { source: store.checkpointSource }));
  source.dataset.cp = 'source';
  ctr.append(load, save, reset, source, file);
  c.append(ctr);

  const cv = el('canvas', 'chart');
  c.append(cv);
  const st = new Strips(cv);
  requestAnimationFrame(() =>
    st.set({
      lat: r.lat,
      bandDeg: 180 / r.nb,
      rows: r.checkpoints.map((cp) => {
        // a name of the default file has an English entry; one of the user's own file stays as written
        const name = t(cp.name);
        return {
          label: name.length > 16 ? name.slice(0, 15) + '…' : name,
          cats: Array.from(cp.hit, (h) => (h ? 'ja' : 'nein')),
          colors: { ja: SERIES[0], nein: '#f1f1f1' },
          names: { ja: t('erfüllt'), nein: t('nicht erfüllt') },
          ink: (hx: string) => (hx === '#f1f1f1' ? '#666' : '#fff'),
          height: 16,
        };
      }),
      marks: [
        { lat: r.tropicDeg, label: '' },
        { lat: -r.tropicDeg, label: '' },
        { lat: r.polarCircleDeg, label: '' },
        { lat: -r.polarCircleDeg, label: '' },
      ],
    }),
  );

  const table = el('table', 'data');
  const head = tableHead(t('Prüfpunkt'), t('Kriterium'), t('Nord'), t('Süd'), t('Säulen / Wert'));
  const tb = el('tbody');
  for (const cp of r.checkpoints) {
    const tr = el('tr');
    let extra = '';
    if (cp.value && cp.valueKind) {
      let mx = -Infinity;
      let at = 0;
      for (let i = 0; i < cp.value.length; i++)
        if (cp.value[i] > mx) {
          mx = cp.value[i];
          at = i;
        }
      extra =
        cp.id === 'ringwinter'
          ? t('max. {p} % bei {lat}', { p: de(mx * 100, 0), lat: fmtLat(r.lat[at]) })
          : cp.id === 'polarnacht'
            ? t('bis {n} Tage (Pol)', { n: de(mx, 0) })
            : t('{label}: max. {value} bei {lat}', { label: checkpointValueLabel(cp.valueKind), value: de(mx, 0), lat: fmtLat(r.lat[at]) });
    } else {
      const used = new Set<string>();
      for (const m of cp.colMask) COLUMNS.forEach((k, j) => m & (1 << j) && used.add(columnLabel(k)));
      extra = [...used].join(', ');
    }
    const name = el('td');
    name.append(el('div', undefined, t(cp.name)));
    if (cp.herkunft) name.append(el('div', 'note', t(cp.herkunft)));
    tr.append(name, el('td', 'note', t(cp.kriterium)));
    const n = el('td', undefined, rangesText(cp.rangesN));
    const s = el('td', undefined, rangesText(cp.rangesS));
    if (!cp.rangesN.length && !cp.rangesS.length) {
      n.className = s.className = 'hl-bad';
    }
    tr.append(n, s, el('td', 'note', cp.note ? checkpointNoteText(cp.note) : extra));
    tb.append(tr);
  }
  table.append(head, tb);
  c.append(table);
  c.append(
    el(
      'p',
      'note',
      t('Rot: nirgends erfüllt. Polarnacht: Breiten, auf denen die Sonne mindestens einen Tag nicht aufgeht (ohne Refraktion). Gaststern: maximale Höhe des Gaststerns in der Nacht der Wintersonnenwende im hellsten Zyklusjahr.'),
    ),
  );
  return c;
}

function azgaarCard(r: ClimateResult): HTMLElement {
  const a = r.azgaar;
  const c = card(
    t('Azgaar-Export'),
    t('Werte für Azgaar’s Fantasy Map Generator (Optionen → Temperatur und Winde). Jahresmittel auf Meereshöhe, ganze Grad. Windgürtel und Zellgrenzen sind eine Abschätzung.'),
  );
  const tiles = el('div', 'tiles');
  const exact = (v: number): string => t('genau {v} °C', { v: de(v, 1) });
  tiles.append(tile(t('Temperatur Äquator'), `${Math.round(a.tEquator)} °C`, exact(a.tEquator)));
  tiles.append(tile(t('Temperatur Nordpol'), `${Math.round(a.tNorthPole)} °C`, exact(a.tNorthPole)));
  tiles.append(tile(t('Temperatur Südpol'), `${Math.round(a.tSouthPole)} °C`, exact(a.tSouthPole)));
  tiles.append(tile(t('Hadley / Ferrel / Polar'), `${de(r.hadleyDeg, 0)}° / ${de(r.ferrelDeg, 0)}°`, t('Zellgrenzen (Abschätzung)')));
  c.append(tiles);

  const wt = el('table', 'data');
  wt.style.marginTop = '12px';
  const windHead = tableHead(t('Azgaar-Windstufe'), t('vorherrschend'), t('Winkel (wohin)'), t('Azgaar-Standard'), t('Hinweis'));
  const tb = el('tbody');
  for (const tr of a.tiers) {
    const row = el('tr');
    const same = tr.angle === tr.azgaarDefault;
    row.append(
      el('td', undefined, tr.tier),
      el('td', undefined, beltName(tr.belt)),
      el('td', 'num', `${tr.angle}°`),
      el('td', 'num', `${tr.azgaarDefault}°${same ? '' : ' ⚠'}`),
      el('td', 'note', tierNoteText(tr.note)),
    );
    tb.append(row);
  }
  wt.append(windHead, tb);
  c.append(wt);

  const bt = el('table', 'data');
  bt.style.marginTop = '10px';
  const beltHead = tableHead(t('Windgürtel (beide Hemisphären)'), t('von'), t('bis'));
  const bb = el('tbody');
  for (const b of a.belts) {
    const row = el('tr');
    row.append(el('td', undefined, beltName(b.kind)), el('td', 'num', `${de(b.from, 0)}°`), el('td', 'num', `${de(b.to, 0)}°`));
    bb.append(row);
  }
  bt.append(beltHead, bb);
  c.append(bt);

  const ul = el('ul', 'note');
  for (const n of a.notes) ul.append(el('li', undefined, azgaarNoteText(n)));
  c.append(ul);

  const cv = el('canvas', 'chart');
  c.append(el('p', 'note', t('Temperaturprofil: Modell gegen eine lineare Interpolation zwischen Äquator und Polen (falls Azgaar so interpoliert, zeigt die Lücke den Fehler).')));
  c.append(cv);
  const lc = new LineChart(cv);
  requestAnimationFrame(() =>
    lc.set({
      x: a.profile.map((p) => p.lat),
      series: [
        { name: t('linear'), color: CONTEXT, y: a.profile.map((p) => p.linear), width: 1.5 },
        { name: t('Modell'), color: SERIES[0], y: a.profile.map((p) => p.model) },
      ],
      xDomain: [-90, 90],
      xTicks: [-90, -60, -30, 0, 30, 60, 90],
      xFmt: fmtLat,
      yFmt: (v) => `${de(v, 0)} °C`,
      yLabel: '°C',
      height: 200,
    }),
  );

  const txt = [
    t('{name} → Azgaar', { name: worldName(r.name) }),
    t('Temperatur Äquator: {v} °C', { v: Math.round(a.tEquator) }),
    t('Temperatur Nordpol: {v} °C', { v: Math.round(a.tNorthPole) }),
    t('Temperatur Südpol: {v} °C', { v: Math.round(a.tSouthPole) }),
    t('Winde (wohin, Grad): {list}', { list: a.tiers.map((w) => `${w.tier} ${w.angle}`).join(' | ') }),
    t('Hadley-Grenze {hadley}°, Westwind bis {ferrel}°, Trockengürtel {from}–{to}°', { hadley: de(r.hadleyDeg, 0), ferrel: de(r.ferrelDeg, 0), from: de(r.dryBelt[0], 0), to: de(r.dryBelt[1], 0) }),
    ...a.notes.map(azgaarNoteText),
  ].join('\n');
  const pre = el('pre', 'export', txt);
  const cp = el('button', undefined, t('Als Text kopieren'));
  cp.addEventListener('click', () => navigator.clipboard.writeText(txt));
  c.append(cp, pre);
  return c;
}
