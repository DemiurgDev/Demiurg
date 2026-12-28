// Monde, Gezeiten, Finsternisse, Kalender.
import type { ClimateResult } from '../../model/analysis';
import { deriveConstellation } from '../../model/constellation';
import { t } from '../../i18n/t';
import { de } from '../charts';
import { store } from '../store';
import { card, el } from './common';
import { moonNoteText } from '../model-text';

function table(rows: [string, string, string?][]): HTMLElement {
  const grid = el('table', 'data');
  const head = el('thead');
  const hr = el('tr');
  hr.append(...[t('Größe'), t('Wert'), t('Vergleich')].map((h) => el('th', undefined, h)));
  head.append(hr);
  const tb = el('tbody');
  for (const [k, v, n] of rows) {
    const tr = el('tr');
    tr.append(el('td', undefined, k), el('td', 'num', v), el('td', 'note', n ?? ''));
    tb.append(tr);
  }
  grid.append(head, tb);
  return grid;
}

export function renderMonde(root: HTMLElement, r: ClimateResult): void {
  const m = r.moons;
  const p = store.params;
  const intro = card(
    t('Monde'),
    t('Mehr als zwei große Monde sind langfristig nicht stabil. Der Bahnradius des Fallmonds skaliert mit dem Planetenradius. Annahme: Der Fallmond kreist in der Äquatorebene.'),
  );
  intro.append(
    table([
      [t('Siderischer Tag'), `${de(m.siderealDayH, 3)} h`, t('Sonnentag {h} h', { h: de(p.planet.dayHours, 1) })],
      [t('Synchronbahn (mitlaufender Mond)'), `${de(m.synchronousKm, 0)} km`, t('{r} Planetenradien · „mitlaufender Mond“ würde dort über einem Ort stehen', { r: de(m.synchronousKm / r.planet.radiusKm, 2) })],
    ]),
  );
  root.append(intro);
  if (m.fall) {
    const f = m.fall;
    const c = card(t('Fallmond'));
    c.append(
      table([
        [t('Bahnradius'), `${de(f.aKm, 0)} km`, t('{r} Planetenradien', { r: de(f.aRP, 2) })],
        [t('Umlauf (siderisch)'), `${de(f.periodH, 2)} h`, ''],
        [t('Am Himmel: Aufgang zu Aufgang'), `${de(f.skyPeriodH, 2)} h`, f.risesInWest ? t('geht im Westen auf') : t('geht im Osten auf')],
        [t('Scheinbare Größe (Zenit / Horizont)'), `${de(f.diamZenithDeg, 2)}° / ${de(f.diamHorizonDeg, 2)}°`, t('{x}× Erdmond', { x: de(f.sizeVsMoon, 2) })],
        [t('Gezeitenkraft'), t('{x}× Erdmond', { x: de(f.tideAccelRatio, 2) }), t('Gezeitenhöhe {x}×', { x: de(f.tideHeightRatio, 2) })],
        [t('Gezeitenperiode'), `${de(f.tidePeriodH, 2)} h`, ''],
        [t('Phasenzyklen pro Jahr'), `${de(f.cyclesPerYear, 0)}`, t('wechselt die Phase innerhalb einer Nacht')],
        [
          t('Finsternis-Saison je Tagundnachtgleiche'),
          f.eclipseAllYear ? t('ganzjährig') : t('{n} Tage', { n: de(f.eclipseSeasonDays, 0) }),
          t('solange |δ☉| < arcsin(R/a) = {deg}°', { deg: de((Math.asin(r.planet.radiusKm / f.aKm) * 180) / Math.PI, 1) }),
        ],
        [t('Sonnenfinsternis im Zenit'), `${de(f.eclipseDurationMin, 1)} min`, t('davon total {s} s · {n} Finsternisse pro Tag irgendwo', { s: de(f.totalityMin * 60, 0), n: de(f.eclipsesPerDay, 1) })],
        [t('Roche-Grenze (flüssig / starr)'), `${de(f.rocheFluidKm, 0)} / ${de(f.rocheRigidKm, 0)} km`, f.aKm > f.rocheFluidKm ? t('Fallmond liegt außerhalb') : t('⚠ Fallmond liegt innerhalb')],
        [t('Sinkrate heute'), t('{m} m/Jahr', { m: de(f.decayMPerYear, 0) }), f.insideSynchronous ? t('für k₂/Q = 0,025 (Erde heute, Annahme) · innerhalb der Synchronbahn: sinkt') : t('für k₂/Q = 0,025 (Erde heute, Annahme) · außerhalb: steigt')],
        [t('Zeit bis zur Roche-Grenze'), t('{a}–{b} Tsd. Jahre', { a: de(f.fallTimeYearsFast / 1000, 0), b: de(f.fallTimeYearsSlow / 1000, 0) }), t('k₂/Q 0,025 bis 0,001')],
        [t('Masse'), `${de(f.massKg / 1e19, 2)}·10¹⁹ kg`, t('aus {d} km und {rho} g/cm³ (Annahme)', { d: de(p.moons.fallDiameterKm, 0), rho: de(p.moons.fallDensity, 1) })],
      ]),
    );
    if (r.ringVis) {
      const ringOuterKm = p.ring.outerRP * r.planet.radiusKm;
      c.append(
        el(
          'p',
          'note',
          ringOuterKm < f.rocheFluidKm
            ? t('Der Ring (bis {outer} km) liegt innerhalb der flüssigen Roche-Grenze ({roche} km). Dort kann er der Rest eines zerrissenen Monds sein.', { outer: de(ringOuterKm, 0), roche: de(f.rocheFluidKm, 0) })
            : t('Der Ring (bis {outer} km) liegt außerhalb der flüssigen Roche-Grenze ({roche} km). Dort würde sich sein Material eher zu einem Mond zusammenballen.', { outer: de(ringOuterKm, 0), roche: de(f.rocheFluidKm, 0) }),
        ),
      );
    }
    root.append(c);
  }
  if (m.main) {
    const c = card(t('Hauptmond'));
    c.append(
      table([
        [t('Synodisch (Phasen)'), `${de(m.main.synodicD, 2)} d`, ''],
        [t('Siderisch'), `${de(m.main.siderealD, 2)} d`, ''],
        [t('Bahnradius'), `${de(m.main.aKm, 0)} km`, t('Erdmond 384.400 km')],
        [t('Zyklen pro Jahr'), `${de(m.main.cyclesPerYear, 2)}`, ''],
        [t('Scheinbare Größe'), `${de(m.main.diamDeg, 2)}°`, t('Annahme: Durchmesser wie der Erdmond')],
      ]),
    );
    root.append(c);
  }
  if (m.resonance) {
    const q = m.resonance;
    const c = card(
      t('Kleiner Resonanzmond'),
      t('Bahnresonanzen gelten für die siderischen Umläufe. Daraus folgen der synodische Phasenzyklus und wie oft beide Monde zugleich voll sind.'),
    );
    c.append(
      table([
        [t('Siderisch ({ratio}:1 zum Hauptmond)', { ratio: q.ratio }), `${de(q.siderealD, 3)} d`, ''],
        [t('Synodisch (Phasen)'), `${de(q.synodicD, 3)} d`, t('Vergleichswert {d} d → Abweichung {p} %', { d: de(q.refD, 1), p: de(q.refDeviationPct, 1) })],
        [t('Naiv: {d} / {ratio}', { d: de(store.params.moons.mainSynodicDays, 2), ratio: q.ratio }), `${de(q.naiveD, 2)} d`, t('synodisch geteilt, physikalisch nicht die Resonanz')],
        [t('Doppelvollmond alle'), `${de(q.doubleFullIntervalD, 1)} d`, t('{n}× pro Jahr', { n: de(q.doubleFullPerYear, 2) })],
        [t('… mit dem Vergleichswert als synodisch'), `${de(q.doubleFullIntervalRefD, 1)} d`, t('{n}× pro Jahr', { n: de(deriveConstellation(store.params.sun, store.params.planet).yearDays / q.doubleFullIntervalRefD, 2) })],
        [t('Bahnradius'), `${de(q.aKm, 0)} km`, ''],
        [t('Zyklen pro Jahr'), `${de(q.cyclesPerYear, 1)}`, ''],
      ]),
    );
    root.append(c);
  }
  const cal = card(t('Kalender'), t('Phasenzyklen pro Jahr, also wie viele „Monate“ jeder Mond in einem Jahr macht.'));
  const rows: [string, string, string?][] = [];
  if (m.fall) rows.push([t('Fallmond'), de(m.fall.cyclesPerYear, 0), t('eher Uhr als Kalender')]);
  if (m.main) rows.push([t('Hauptmond'), de(m.main.cyclesPerYear, 2), '']);
  if (m.resonance) rows.push([t('Resonanzmond'), de(m.resonance.cyclesPerYear, 1), '']);
  cal.append(table(rows));
  if (m.notes.length) for (const n of m.notes) cal.append(el('div', 'alert warn', moonNoteText(n)));
  root.append(cal);
}
