// Tab "Stabilität": tipping-threshold map over one x parameter × the main sun's luminosity (src/model/stability.ts).
// Contract: computes nothing by itself; the button starts store.runStabilityMap(). A map computed for other
// parameters or another x parameter is shown marked as outdated. All UI strings sit in S (wrapped by M2).
import { t } from '../../i18n/t';
import { RECOMMENDED_BUFFER, X_AXES, xUnavailable, type StabilityMap, type StabilityX } from '../../model/stability';
import { colorBar, de, hideTip, niceTicks, setupCanvas, showTip } from '../charts';
import { AXIS, INK, INK2, SNOWBALL, tempScale, type Scale } from '../colors';
import { store } from '../store';
import { card, el } from './common';

const S = {
  title: t('Kippschwelle: Wo wird die Welt zum Schneeball?'),
  lead: t('Globales Jahresmittel ab Warmstart für viele Kombinationen aus einem Parameter (waagrecht) und der Leuchtkraft der Hauptsonne (senkrecht). Unterhalb der durchgezogenen Linie kippt die Eis-Albedo-Rückkopplung den Planeten in den Schneeball; oberhalb der gestrichelten Linie bleibt der empfohlene Puffer von 5 %.'),
  compute: t('Karte berechnen'),
  recompute: t('Neu berechnen'),
  restart: t('Neu starten'),
  running: (pct: number) => t('Rechnet … {pct} %', { pct }),
  axis: t('Waagrecht:'),
  xLabel: { tilt: t('Achsneigung'), transmission: t('Ring-Transmission'), ocean: t('Ozeananteil'), radius: t('Radius') } as Record<StabilityX, string>,
  xWorst: { tilt: t('Ungünstigste Neigung'), transmission: t('Ungünstigste Transmission'), ocean: t('Ungünstigster Ozeananteil'), radius: t('Ungünstigster Radius') } as Record<StabilityX, string>,
  why: { 'no-ring': t('kein Ring aktiv'), 'earth-land': t('Landverteilung der Erde'), 'map-land': t('Landverteilung aus der Karte') },
  yLabel: t('Leuchtkraft L☉'),
  empty: t('Noch keine Karte. Die Rechnung braucht je nach Welt 30–90 Sekunden und läuft im Hintergrund; die Oberfläche bleibt bedienbar.'),
  stale: t('Veraltet: Die Karte gehört zu anderen Einstellungen. „Neu berechnen“ rechnet sie für die aktuellen Werte.'),
  staleX: t('Veraltet: Die Karte wurde für einen anderen waagrechten Parameter gerechnet.'),
  legendIce: t('Schneeball (unter −10 °C)'),
  legendTip: t('Kippschwelle'),
  legendBuf: t('mit 5 % Puffer'),
  legendMe: t('deine Einstellung'),
  tipCell: (x: string, L: string) => `${x}, ${L} L☉`,
  tipFrozenSkipped: t('Schneeball (unter einer vereisten Zelle, nicht eigens gerechnet)'),
  tipBuffer: (pct: string) => t('Puffer zur Schwelle: {pct} %', { pct }),
  mine: (x: string, L: string) => t('Deine Einstellung ({x}, {L} L☉)', { x, L }),
  frozen: (warmAt: string, buf: string) => t('Schneeball. Warm ab {warmAt} L☉, mit 5 % Puffer ab {buf} L☉.', { warmAt, buf }),
  warmOk: (pct: string, at: string) => t('warm, mit {pct} % Puffer zur Schwelle bei {at} L☉ – mindestens die empfohlenen 5 %.', { pct, at }),
  warmTight: (pct: string, at: string, need: string) => t('warm, aber knapp: nur {pct} % Puffer zur Schwelle bei {at} L☉. Empfohlen sind 5 %, also mindestens {need} L☉.', { pct, at, need }),
  warmAll: (lo: string) => t('warm; bis {lo} L☉ hinab keine Schwelle gefunden (Puffer über 30 %).', { lo }),
  frozenAll: (hi: string) => t('Schneeball; auch bei {hi} L☉ noch vereist.', { hi }),
  worst: (label: string, x: string, L: string, buf: string) => t('{label} im Bereich: {x} → {L} L☉ (mit Puffer {buf}).', { label, x, L, buf }),
  noWorst: t('Im gezeigten Bereich hat keine Spalte eine Schwelle.'),
  nonMono: t('Achtung: In mindestens einer Spalte lag eine warme Zelle unter einer vereisten. Diese Spalten wurden vollständig gerechnet; die Schwelle liegt dort über der höchsten vereisten Zelle.'),
  outside: t('Deine Einstellung liegt außerhalb des gezeigten Bereichs.'),
  notesTitle: t('Annahmen'),
  notes: [
    t('Ohne Gaststerne gerechnet (dunkelster, also vorsichtiger Fall); sie bringen nur zusätzliches Licht.'),
    t('Ein 1D-Energiebilanzmodell kippt früher als volle Klimamodelle: Die Erde hat hier 4,0 % Puffer, in vollen Modellen 8–10 %.'),
    t('Ein Ergebnis nahe der Schwelle ist fragil: kleine Änderungen an Ring, Land oder Eichung können es umwerfen.'),
  ],
  stats: (s: string, runs: number) => t('Gerechnet in {s} s, {runs} Modellläufe.', { s, runs }),
};

const fmtX = (x: StabilityX, v: number): string =>
  x === 'tilt' ? `${de(v, v % 1 ? 1 : 0)}°` : x === 'ocean' ? `${de(v * 100, 0)} %` : x === 'radius' ? `${de(v, 2)} R⊕` : de(v, 2);
const fmtL = (L: number) => de(L, 3);
const withBuf = (tip: number) => tip / (1 - RECOMMENDED_BUFFER);

export function renderStabil(root: HTMLElement): () => void {
  const c = card(S.title, S.lead);
  const ctr = el('div', 'controls-row');
  const lab = el('label', undefined, S.axis);
  const sel = el('select') as HTMLSelectElement;
  for (const id of Object.keys(X_AXES) as StabilityX[]) {
    const why = xUnavailable(store.params, id);
    const op = el('option', undefined, why ? `${S.xLabel[id]} (${S.why[why]})` : S.xLabel[id]) as HTMLOptionElement;
    op.value = id;
    op.disabled = !!why;
    sel.append(op);
  }
  if (xUnavailable(store.params, store.ui.stabX)) store.ui.stabX = 'tilt';
  sel.value = store.ui.stabX;
  sel.addEventListener('change', () => {
    store.ui.stabX = sel.value as StabilityX;
    store.emit();
  });
  sel.style.marginLeft = '6px';
  lab.append(sel);
  const sm = store.stabMap;
  const btn = el('button', undefined, store.stabMapBusy ? S.restart : sm ? S.recompute : S.compute);
  btn.dataset.action = 'stabilitymap';
  btn.addEventListener('click', () => store.runStabilityMap());
  ctr.append(lab, btn);
  // progress updates only this span; a full re-render would replace the select and the button under the cursor
  const prog = el('span', 'note');
  const showProgress = () => {
    const { done, total } = store.stabMapProgress;
    prog.textContent = store.stabMapBusy ? S.running(total ? Math.floor((100 * done) / total) : 0) : '';
  };
  showProgress();
  store.stabMapProgressListeners.add(showProgress);
  ctr.append(prog);
  c.append(ctr);
  if (store.stabMapError) c.append(el('p', 'hl-bad', t(store.stabMapError)));
  if (!sm) {
    c.append(el('p', 'note', S.empty));
  } else {
    const m = sm.map;
    if (sm.forKey !== store.stabMapKey()) c.append(el('p', 'hl-bad stale', S.stale));
    else if (m.x !== store.ui.stabX) c.append(el('p', 'hl-bad stale', S.staleX));
    c.append(mapChart(m));
    c.append(summary(m));
    c.append(el('p', 'note', S.stats(de(sm.ms / 1000, 1), m.runs)));
  }
  root.append(c);
  const n = card(S.notesTitle);
  const ul = el('ul');
  for (const note of S.notes) ul.append(el('li', undefined, note));
  n.append(ul);
  root.append(n);
  return () => void store.stabMapProgressListeners.delete(showProgress);
}

function summary(m: StabilityMap): HTMLElement {
  const box = el('div', 'stabil-summary');
  const cur = m.current;
  const me = S.mine(fmtX(m.x, cur.x), fmtL(cur.L));
  let s: string;
  if (cur.tipL !== null && cur.frozen) s = S.frozen(fmtL(cur.tipL), fmtL(withBuf(cur.tipL)));
  else if (cur.tipL !== null) {
    const pct = cur.bufferPct!;
    s = pct >= RECOMMENDED_BUFFER * 100 ? S.warmOk(de(pct, 1), fmtL(cur.tipL)) : S.warmTight(de(pct, 1), fmtL(cur.tipL), fmtL(withBuf(cur.tipL)));
  } else if (cur.state === 'warm') s = S.warmAll(fmtL(m.lums[0]));
  else s = S.frozenAll(fmtL(m.lums[m.lums.length - 1]));
  const cls = cur.frozen ? 'hl-bad' : cur.bufferPct !== null && cur.bufferPct < RECOMMENDED_BUFFER * 100 ? '' : 'hl-ok';
  const p1 = el('p');
  p1.append(el('span', cls, `${me}: ${s}`));
  box.append(p1);
  box.append(
    el('p', undefined, m.worst ? S.worst(S.xWorst[m.x], fmtX(m.x, m.worst.x), fmtL(m.worst.tipL), fmtL(withBuf(m.worst.tipL))) : S.noWorst),
  );
  if (m.columns.some((col) => !col.monotone)) box.append(el('p', 'hl-bad', S.nonMono));
  const xs = m.xs;
  if (xs.length && (cur.x < Math.min(...xs) || cur.x > Math.max(...xs) || cur.L < m.lums[0] || cur.L > m.lums[m.lums.length - 1]))
    box.append(el('p', 'note', S.outside));
  return box;
}

function mapChart(m: StabilityMap): HTMLElement {
  const wrap = el('div');
  const cv = el('canvas', 'chart');
  wrap.append(cv);
  let lim = 15;
  for (const col of m.globalC) for (const g of col) if (g !== null && g >= -10) lim = Math.max(lim, Math.abs(g));
  const scale = tempScale(-Math.ceil(lim / 5) * 5, Math.ceil(lim / 5) * 5);
  const legend = el('div', 'legend');
  legend.append(colorBar(scale, niceTicks(scale.lo, scale.hi, 4), (v) => de(v, 0), t('Globales Mittel °C')));
  const item = (sw: HTMLElement, text: string) => {
    const s = el('span');
    s.append(sw, document.createTextNode(text));
    return s;
  };
  const ice = el('span', 'sw');
  ice.style.background = SNOWBALL;
  const tip = el('span', 'ln');
  tip.style.background = INK;
  const buf = el('span', 'ln');
  buf.style.background = `repeating-linear-gradient(90deg, ${INK} 0 4px, transparent 4px 7px)`;
  const me = el('span', 'sw');
  me.style.cssText = `background:#fff;border:2px solid ${INK};border-radius:50%;width:9px;height:9px`;
  legend.append(item(ice, S.legendIce), item(tip, S.legendTip), item(buf, S.legendBuf), item(me, S.legendMe));
  wrap.append(legend);
  requestAnimationFrame(() => draw(cv, m, scale));
  return wrap;
}

function draw(cv: HTMLCanvasElement, m: StabilityMap, scale: Scale): void {
  const { ctx, w, h } = setupCanvas(cv, 340);
  const M = { l: 56, r: 14, t: 10, b: 40 };
  const nx = m.xs.length;
  const ny = m.lums.length;
  if (!nx || !ny) return;
  const pw = w - M.l - M.r;
  const ph = h - M.t - M.b;
  const cw = pw / nx;
  const ch = ph / ny;
  const dL = ny > 1 ? m.lums[1] - m.lums[0] : m.lums[0] * 0.025;
  const dx = nx > 1 ? m.xs[1] - m.xs[0] : 1;
  const L0 = m.lums[0] - dL / 2;
  const L1 = m.lums[ny - 1] + dL / 2;
  const X0 = m.xs[0] - dx / 2;
  const px = (x: number) => M.l + ((x - X0) / (dx * nx)) * pw;
  const py = (L: number) => M.t + ph - ((L - L0) / (L1 - L0)) * ph;
  for (let i = 0; i < nx; i++)
    for (let j = 0; j < ny; j++) {
      const g = m.globalC[i][j];
      ctx.fillStyle = m.frozen[i][j] ? SNOWBALL : scale.css(g ?? 0);
      // integer edges shared by neighbours: no seams between cells
      const x0 = Math.round(M.l + i * cw);
      const y0 = Math.round(M.t + ph - (j + 1) * ch);
      ctx.fillRect(x0, y0, Math.round(M.l + (i + 1) * cw) - x0, Math.round(M.t + ph - j * ch) - y0);
    }
  // axes and ticks
  ctx.strokeStyle = AXIS;
  ctx.lineWidth = 1;
  ctx.strokeRect(M.l + 0.5, M.t + 0.5, pw, ph);
  ctx.fillStyle = INK2;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  for (const L of niceTicks(L0, L1, 6)) {
    const y = py(L);
    ctx.fillRect(M.l - 4, Math.round(y), 4, 1);
    ctx.fillText(fmtL(L), M.l - 6, y);
  }
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  const every = Math.max(1, Math.ceil(nx / Math.max(1, Math.floor(pw / 48))));
  m.xs.forEach((x, i) => {
    if (i % every) return;
    ctx.fillRect(Math.round(px(x)), M.t + ph, 1, 4);
    ctx.fillText(fmtX(m.x, x), px(x), M.t + ph + 6);
  });
  ctx.fillText(S.xLabel[m.x], M.l + pw / 2, M.t + ph + 22);
  ctx.save();
  ctx.translate(12, M.t + ph / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.fillText(S.yLabel, 0, -4);
  ctx.restore();
  // curves: threshold solid, recommended buffer dashed
  ctx.save();
  ctx.beginPath();
  ctx.rect(M.l, M.t, pw, ph);
  ctx.clip();
  const curve = (f: (t: number) => number, dash: number[]) => {
    ctx.setLineDash(dash);
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2;
    ctx.beginPath();
    let on = false;
    for (const col of m.columns) {
      if (col.tipL === null) {
        on = false;
        continue;
      }
      const X = px(col.x);
      const Y = py(f(col.tipL));
      if (on) ctx.lineTo(X, Y);
      else ctx.moveTo(X, Y);
      on = true;
    }
    ctx.stroke();
  };
  curve((t) => t, []);
  curve(withBuf, [6, 4]);
  ctx.setLineDash([]);
  // marker for the current setting
  const cx = px(m.current.x);
  const cy = py(m.current.L);
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = INK;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, cy, 6, 0, 2 * Math.PI);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
  // hover
  cv.onmousemove = (ev) => {
    const r = cv.getBoundingClientRect();
    const i = Math.floor((ev.clientX - r.left - M.l) / cw);
    const j = ny - 1 - Math.floor((ev.clientY - r.top - M.t) / ch);
    if (i < 0 || i >= nx || j < 0 || j >= ny) return hideTip();
    const g = m.globalC[i][j];
    const L = m.lums[j];
    const lines = [S.tipCell(fmtX(m.x, m.xs[i]), fmtL(L))];
    const mean = () =>
      m.frozen[i][j] ? t('Globales Mittel {v} °C (Schneeball)', { v: de(g!, 1) }) : t('Globales Mittel {v} °C', { v: de(g!, 1) });
    lines.push(m.frozen[i][j] && g === null ? S.tipFrozenSkipped : mean());
    const tipL = m.columns[i].tipL;
    if (tipL !== null) lines.push(S.tipBuffer(de((1 - tipL / L) * 100, 1)));
    showTip(ev.clientX, ev.clientY, lines.join('\n'));
  };
  cv.onmouseleave = () => hideTip();
}
