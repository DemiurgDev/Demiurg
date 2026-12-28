// Gaststern-Zyklus und Ring: Licht, Erwärmung, Ringwinter, Ringlicht, Sternwochen.
import type { ClimateResult } from '../../model/analysis';
import { LUX_FULLMOON } from '../../model/constants';
import { Heatmap, LineChart, colorBar, de, fmtLat, hideTip, setupCanvas, showTip } from '../charts';
import { SERIES, blueSeq } from '../colors';
import { store } from '../store';
import { card, el, tile } from './common';
import { warningText } from '../model-text';
import { t } from '../../i18n/t';

export function renderGastRing(root: HTMLElement, r: ClimateResult): void {
  root.append(guestCard(r));
  root.append(ringCard(r));
}

function guestCard(r: ClimateResult): HTMLElement {
  const g = r.guest;
  const c = card(
    t('Gaststerne'),
    t('Licht und Erwärmung über den Umlauf.'),
  );
  if (!store.params.guest.enabled || !r.cycle || !r.guestSky) {
    c.append(el('p', 'note', t('Gaststerne sind ausgeschaltet.')));
    return c;
  }
  const gs = r.guestSky;
  const cy = r.cycle;
  const tiles = el('div', 'tiles');
  tiles.append(tile(t('Umlauf'), t('{n} Jahre', { n: de(g.periodYears, 1) }), t('{n} helle Jahre (≥ {p} % des Maximums)', { n: de(g.brightYears, 1), p: de(store.params.guest.brightThreshold * 100, 0) })));
  tiles.append(tile(t('Licht im Periastron'), `${de(g.luxMax, 0)} lx`, t('{p} % S₀ · {n}× Vollmond', { p: de(g.fluxMax * 100, 2), n: de(g.fullMoonsMax, 0) })));
  tiles.append(tile(t('Licht im Apastron'), `${de(g.luxMin, 0)} lx`, t('{n}× Vollmond', { n: de(g.fullMoonsMin, 0) })));
  tiles.append(tile(t('Erwärmung hell − dunkel'), `+${de(gs.warmingGlobal, 2)} K`, t('global, Jahresmittel')));
  const never = { lat: de(Math.abs(gs.neverRisesBeyondDeg), 0) };
  tiles.append(tile(t('Deklination im Periastron'), `${de(gs.periDeclDeg, 1)}°`, gs.periDeclDeg >= 0 ? t('geht südlich von {lat}° S nie auf', never) : t('geht nördlich von {lat}° N nie auf', never)));
  tiles.append(tile(t('Gewähltes Jahr'), `${r.cycleYear} / ${cy.years}`, t('{lx} lx im Mittel · {au} AE', { lx: de(gs.selectedLux, 0), au: de(gs.selectedDistAU, 1) })));
  c.append(tiles);
  for (const w of g.warnings) c.append(el('div', `alert ${w.level === 'rot' ? 'crit' : 'warn'}`, warningText(w)));

  const sl = el('div', 'slider-row');
  const rng = el('input') as HTMLInputElement;
  rng.type = 'range';
  rng.min = '0';
  rng.max = String(cy.years - 1);
  rng.step = '1';
  rng.value = String(r.cycleYear);
  const val = el('span', 'val', t('Jahr {n}', { n: r.cycleYear }));
  rng.addEventListener('input', () => {
    val.textContent = t('Jahr {n}', { n: rng.value });
    store.selectCycle((parseInt(rng.value, 10) + 0.5) / cy.years);
  });
  sl.append(el('span', undefined, t('Jahr im Zyklus')), rng, val);
  c.append(sl);

  const years = Array.from({ length: cy.years }, (_, k) => k);
  const row = el('div', 'row');
  const a = card(t('Licht des Gaststerns'), t('Jahresmittel des Flusses in Prozent der Solarkonstante.'));
  const ca = el('canvas', 'chart');
  a.append(ca);
  const b = card(t('Globale Temperatur über den Zyklus'), t('Transient gerechnet: Das Meer hinkt dem Licht einige Jahre hinterher.'));
  const cb = el('canvas', 'chart');
  b.append(cb);
  row.append(a, b);
  c.append(row);
  const la = new LineChart(ca);
  const lb = new LineChart(cb);
  const vLines = [{ x: r.cycleYear, label: t('gewählt') }];
  requestAnimationFrame(() => {
    la.set({
      x: years,
      series: [{ name: t('Fluss'), color: SERIES[1], y: Array.from(cy.fluxMean, (v) => v * 100) }],
      xDomain: [0, cy.years - 1],
      xFmt: (v) => t('Jahr {n}', { n: Math.round(v) }),
      yFmt: (v) => `${de(v, 2)} %`,
      yLabel: t('% S₀'),
      height: 200,
      vLines,
      tipExtra: (k) => t('{lx} lx · Deklination {deg}°', { lx: de(cy.fluxMean[k] * 100000, 0), deg: de(cy.declDeg[k], 1) }),
    });
    lb.set({
      x: years,
      series: [{ name: t('global'), color: SERIES[0], y: cy.globalT }],
      xDomain: [0, cy.years - 1],
      xFmt: (v) => t('Jahr {n}', { n: Math.round(v) }),
      yFmt: (v) => `${de(v, 2)} °C`,
      yLabel: t('°C global'),
      height: 200,
      vLines,
    });
  });

  const row2 = el('div', 'row');
  const d = card(t('Erwärmung im hellsten Jahr je Breite'), t('Zonales Jahresmittel, hellstes minus dunkelstes Zyklusjahr.'));
  const cd = el('canvas', 'chart');
  d.append(cd);
  const e = card(t('Gaststern in der Winternacht'), t('Größte Höhe über dem Horizont in der Nacht der Wintersonnenwende (Sonne unter −6°), hellstes Jahr.'));
  const ce = el('canvas', 'chart');
  e.append(ce);
  row2.append(d, e);
  c.append(row2);
  const ld = new LineChart(cd);
  const le = new LineChart(ce);
  const thr = store.checkpoints.pruefpunkte.find((p) => p.spezial === 'gaststernWinter')?.minHoeheGrad ?? 30;
  requestAnimationFrame(() => {
    ld.set({
      x: r.lat,
      series: [{ name: t('Erwärmung'), color: SERIES[1], y: gs.warmingZonal }],
      xDomain: [-90, 90],
      xTicks: [-90, -60, -30, 0, 30, 60, 90],
      xFmt: fmtLat,
      yFmt: (v) => `${de(v, 2)} K`,
      yLabel: t('K'),
      height: 200,
      hLines: [{ y: 0, label: '' }],
    });
    le.set({
      x: r.lat,
      series: [{ name: t('max. Höhe'), color: SERIES[0], y: gs.winterNightMaxAlt }],
      xDomain: [-90, 90],
      xTicks: [-90, -60, -30, 0, 30, 60, 90],
      xFmt: fmtLat,
      yFmt: (v) => `${de(v, 0)}°`,
      yLabel: t('Höhe °'),
      yDomain: [-90, 90],
      height: 200,
      hLines: [
        { y: thr, label: t('Prüfpunkt ≥ {deg}°', { deg: thr }) },
        { y: 0, label: t('Horizont') },
      ],
    });
  });
  return c;
}

function ringCard(r: ClimateResult): HTMLElement {
  const c = card(
    t('Ring'),
    t('Ringwinter, Sichtbarkeit und Ringlicht.'),
  );
  if (!store.params.ring.enabled || !r.ringVis) {
    c.append(el('p', 'note', t('Ring ist ausgeschaltet.')));
    return c;
  }
  const v = r.ringVis;
  const lossPct = (1 - r.globalMeanQ / r.globalMeanQFree) * 100;
  const tiles = el('div', 'tiles');
  tiles.append(tile(t('Globaler Lichtverlust'), `${de(lossPct, 1)} %`, t('{w} W/m² im Jahresmittel', { w: de(r.globalMeanQFree - r.globalMeanQ, 1) }), lossPct > 5 ? 'hl-bad' : undefined));
  let mx = 0;
  let at = 0;
  for (let i = 0; i < r.nb; i++)
    if (r.ringLossWinter[i] > mx) {
      mx = r.ringLossWinter[i];
      at = i;
    }
  tiles.append(tile(t('Stärkster Ringwinter'), `${de(mx * 100, 0)} %`, t('bei {lat}, Winterhalbjahr', { lat: fmtLat(r.lat[at]) })));
  tiles.append(tile(t('Ring unsichtbar ab'), `${de(v.invisibleBeyondDeg, 1)}°`, t('ganz sichtbar bis {deg}°', { deg: de(v.fullyVisibleBelowDeg, 1) })));
  c.append(tiles);
  if (lossPct > 5) {
    c.append(
      el(
        'div',
        'alert crit',
        t('Der Ring nimmt {p} % des Sonnenlichts. Das ist so viel wie eine um {p} % schwächere Sonne und bringt das Modell nah an oder in einen Schneeball. Hebel: höhere Transmission, Ring weiter außen oder schmaler, oder eine hellere Hauptsonne.', { p: de(lossPct, 1) }),
      ),
    );
  }
  const row = el('div', 'row');
  const a = card(t('Ringschatten-Verlust je Breite'), t('Anteil der Sonne, den der Ring im Winterhalbjahr (und im ganzen Jahr) wegnimmt. Gelb: mittlere Breiten, 30–60°.'));
  const ca = el('canvas', 'chart');
  a.append(ca);
  row.append(a);
  const b = card(t('Sternwochen'), t('Tage im Jahr, in denen das Ringlicht um Mitternacht unter {lx} lx bleibt (Vollmond ≈ {moon} lx). Annahme: Einfachstreuung, Teilchen-Albedo {albedo}.', { lx: de(store.ringLightThresholdLux, 2), moon: LUX_FULLMOON, albedo: de(store.params.ring.particleAlbedo, 2) }));
  const cb = el('canvas', 'chart');
  b.append(cb);
  row.append(b);
  c.append(row);
  const thr = store.checkpoints.pruefpunkte.find((p) => p.spezial === 'ringwinter')?.minVerlust ?? 0.3;
  const la = new LineChart(ca);
  requestAnimationFrame(() =>
    la.set({
      x: r.lat,
      series: [
        { name: t('Winterhalbjahr'), color: SERIES[0], y: Array.from(r.ringLossWinter, (x) => x * 100) },
        { name: t('ganzes Jahr'), color: SERIES[1], y: Array.from(r.ringLossAnnual, (x) => x * 100) },
      ],
      xDomain: [-90, 90],
      xTicks: [-90, -60, -30, 0, 30, 60, 90],
      xFmt: fmtLat,
      yFmt: (x) => `${de(x, 0)} %`,
      yLabel: t('% Verlust'),
      height: 220,
      hLines: [{ y: thr * 100, label: t('Ringwinter ≥ {p} %', { p: thr * 100 }) }],
      xBands: [
        { from: 30, to: 60, label: '' },
        { from: -60, to: -30, label: '' },
      ],
    }),
  );
  c.append(ringScanCard());
  const rl = r.ringLight;
  if (rl) {
    const lb = new LineChart(cb);
    requestAnimationFrame(() =>
      lb.set({
        x: rl.lats,
        series: [{ name: t('dunkle Tage'), color: SERIES[0], y: rl.darkDays }],
        xDomain: [-90, 90],
        xTicks: [-90, -60, -30, 0, 30, 60, 90],
        xFmt: fmtLat,
        yFmt: (x) => `${de(x, 0)} d`,
        yLabel: t('Tage'),
        height: 220,
        tipExtra: (k) => t('Ringlicht max. {lx} lx ({n}× Vollmond)', { lx: de(rl.maxLux[k], 2), n: de(rl.maxLux[k] / LUX_FULLMOON, 1) }),
      }),
    );
    const h = card(t('Ringlicht um Mitternacht'), t('Beleuchtungsstärke auf dem Boden durch den beleuchteten Ring (log. Skala), je Breite und Jahrestag. Nur Anzeige, kein Klimaeffekt.'));
    const ch = el('canvas', 'chart');
    h.append(ch);
    const lg = el('div');
    h.append(lg);
    c.append(h);
    const hm = new Heatmap(ch);
    const nLat = rl.lats.length;
    const logLux = Float32Array.from(rl.lux, (x) => Math.log10(Math.max(1e-4, x)));
    const sc = blueSeq(-3, 1.5);
    requestAnimationFrame(() => {
      hm.set({
        days: rl.days.length,
        dayStep: 5,
        nb: nLat,
        lat: rl.lats,
        data: logLux,
        scale: sc,
        height: 260,
        valueLabel: t('Ringlicht'),
        fmt: (x) => t('{lx} lx ({n}× Vollmond)', { lx: de(Math.pow(10, x), 3), n: de(Math.pow(10, x) / LUX_FULLMOON, 2) }),
        xTicks: r.seasonMarkers.map((d, k) => ({ d: Math.round(d / 5), label: [t('Frühlings-TNG N'), t('Sommersonnenw. N'), t('Herbst-TNG N'), t('Wintersonnenw. N')][k] })),
        latLines: [
          { lat: v.invisibleBeyondDeg, label: t('Ring unsichtbar') },
          { lat: -v.invisibleBeyondDeg, label: t('Ring unsichtbar') },
        ],
      });
      lg.append(colorBar(sc, [-3, -2, -1, 0, 1], (x) => de(Math.pow(10, x), Math.max(0, -x)), 'lx (log)'));
    });
  }
  return c;
}

function ringScanCard(): HTMLElement {
  const c = card(
    t('Welche Ringmaße nehmen dem Winter in mittleren Breiten die halbe Sonne?'),
    t('Ziel: Zwischen 30° und 60° verliert der Winter etwa die Hälfte seiner Sonne. Die Suche rechnet für Innen- und Außenradien (bei Transmission {tr}, {path} und Neigung {i}°) das Band mit ≥ 30 % Winterverlust und den mittleren Verlust in 30–60°. Dunkler = passt besser.', {
      tr: de(store.params.ring.transmission, 2),
      path: store.params.ring.slantPath ? t('schräger Lichtweg') : t('konstant'),
      i: de(store.params.planet.obliquityDeg, 1),
    }),
  );
  const key = store.ringScanKey();
  const btn = el('button', 'primary', store.ringScanBusy ? t('rechnet …') : t('Suche starten'));
  btn.disabled = store.ringScanBusy;
  btn.addEventListener('click', () => store.runRingScan());
  c.append(btn);
  const sc = store.ringScan;
  if (!sc || sc.key !== key) return c;
  const res = sc.result;
  const cv = el('canvas', 'chart');
  c.append(cv);
  const scale = blueSeq(0, 1);
  const byKey = new Map(res.entries.map((e) => [`${e.rIn}|${e.rOut}`, e]));
  const m = { l: 52, r: 12, t: 10, b: 30 };
  const drawGrid = () => {
    const { ctx, w, h } = setupCanvas(cv, 260);
    const pw = w - m.l - m.r;
    const ph = h - m.t - m.b;
    const cw = pw / res.rOuts.length;
    const ch = ph / res.rIns.length;
    for (let a = 0; a < res.rIns.length; a++) {
      for (let b = 0; b < res.rOuts.length; b++) {
        const e = byKey.get(`${res.rIns[a]}|${res.rOuts[b]}`);
        if (!e) continue;
        const good = Math.max(0, 1 - e.score / 6);
        ctx.fillStyle = scale.css(good);
        ctx.fillRect(m.l + b * cw + 1, m.t + (res.rIns.length - 1 - a) * ch + 1, cw - 2, ch - 2);
      }
    }
    const p = store.params.ring;
    const cx = m.l + ((p.outerRP - res.rOuts[0]) / (res.rOuts[res.rOuts.length - 1] - res.rOuts[0])) * (pw - cw) + cw / 2;
    const cy = m.t + (1 - (p.innerRP - res.rIns[0]) / (res.rIns[res.rIns.length - 1] - res.rIns[0])) * (ph - ch) + ch / 2;
    ctx.strokeStyle = '#ec4647';
    ctx.lineWidth = 2;
    ctx.strokeRect(cx - cw / 2, cy - ch / 2, cw, ch);
    ctx.fillStyle = '#666';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (let b = 0; b < res.rOuts.length; b += 2) ctx.fillText(de(res.rOuts[b], 1), m.l + b * cw + cw / 2, m.t + ph + 4);
    ctx.fillText(t('Außenradius (R)'), m.l + pw / 2, m.t + ph + 16);
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (let a = 0; a < res.rIns.length; a += 2) ctx.fillText(de(res.rIns[a], 1), m.l - 6, m.t + (res.rIns.length - 1 - a) * ch + ch / 2);
    return { pw, ph, cw, ch };
  };
  requestAnimationFrame(() => {
    const g = drawGrid();
    cv.addEventListener('mousemove', (ev) => {
      const rect = cv.getBoundingClientRect();
      const b = Math.floor((ev.clientX - rect.left - m.l) / g.cw);
      const a = res.rIns.length - 1 - Math.floor((ev.clientY - rect.top - m.t) / g.ch);
      const e = byKey.get(`${res.rIns[a]}|${res.rOuts[b]}`);
      if (!e) return hideTip();
      showTip(
        ev.clientX,
        ev.clientY,
        t('Innen {rin} R, außen {rout} R\nRingwinter ≥ 30 %: {band}\nVerlust in 30–60°: {loss} %\nglobaler Lichtverlust: {global} %', {
          rin: de(e.rIn, 1),
          rout: de(e.rOut, 1),
          band: Number.isNaN(e.bandLo) ? t('nirgends') : `${de(e.bandLo, 0)}–${de(e.bandHi, 0)}°`,
          loss: de(e.meanLossTarget * 100, 0),
          global: de(e.globalLoss * 100, 1),
        }),
      );
    });
    cv.addEventListener('mouseleave', () => hideTip());
  });
  c.append(el('p', 'note', t('Rotes Kästchen: aktueller Ring. Fahre über die Felder für die Werte.')));
  const table = el('table', 'data');
  const head = el('thead');
  const hr = el('tr');
  hr.append(...[t('Innen'), t('Außen'), t('Ringwinter ≥ 30 %'), t('Verlust 30–60°'), t('globaler Lichtverlust')].map((h) => el('th', undefined, h)));
  head.append(hr);
  const tb = el('tbody');
  const radius = (v: number): string => `${de(v, 1)} R`;
  for (const e of res.best) {
    const tr = el('tr');
    tr.append(
      el('td', 'num', radius(e.rIn)),
      el('td', 'num', radius(e.rOut)),
      el('td', undefined, Number.isNaN(e.bandLo) ? '–' : `${de(e.bandLo, 0)}–${de(e.bandHi, 0)}°`),
      el('td', 'num', `${de(e.meanLossTarget * 100, 0)} %`),
      el('td', 'num', `${de(e.globalLoss * 100, 1)} %`),
    );
    tb.append(tr);
  }
  table.append(head, tb);
  c.append(table);
  return c;
}
