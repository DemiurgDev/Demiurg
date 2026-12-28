// Himmel von einem Ort: Ganzhimmelskarte (Zenit in der Mitte, Norden oben, Osten links)
// mit Sonnenbahn, Ringbogen (beleuchtet/Planetenschatten), Monden und Gaststern.
import { t } from '../i18n/t';
import type { ClimateResult } from '../model/analysis';
import { DEG, LUX_FULLMOON, RAD } from '../model/constants';
import { deriveConstellation } from '../model/constellation';
import { guestView } from '../model/guest';
import { ringIlluminance } from '../model/ring';
import { de, fmtLat, setupCanvas } from '../ui/charts';
import { store } from '../ui/store';
import { card, el } from '../ui/views/common';

interface V3 {
  x: number;
  y: number;
  z: number;
}

const sub = (a: V3, b: V3): V3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const dot = (a: V3, b: V3) => a.x * b.x + a.y * b.y + a.z * b.z;
const len = (a: V3) => Math.sqrt(dot(a, a));

export function mount(root: HTMLElement, r0: ClimateResult): () => void {
  let r = r0;
  const c = card(
    t('Himmel vom Ort'),
    t('Ganzhimmelskarte: Zenit in der Mitte, Horizont am Rand, Norden oben, Osten links (wie eine Sternkarte über dem Kopf). Der Ring erscheint als Bogen; hell = beleuchtete Seite, dunkel = Nachtseite oder Planetenschatten. Annahme: Monde starten am Tag 0 bei gemeinsamem Neumond.'),
  );
  const row = el('div', 'row');
  const left = el('div');
  left.style.flex = '1 1 480px';
  const cv = el('canvas', 'chart');
  left.append(cv);
  const right = el('div');
  right.style.flex = '1 1 300px';
  row.append(left, right);
  c.append(row);
  const sliders = el('div');
  c.append(sliders);
  root.append(c);

  const slider = (label: string, min: number, max: number, step: number, get: () => number, set: (v: number) => void, fmt: (v: number) => string) => {
    const rw = el('div', 'slider-row');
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
      draw();
    });
    rw.append(el('span', undefined, label), rng, val);
    sliders.append(rw);
    return { rng, refresh: () => ((rng.value = String(get())), (val.textContent = fmt(get()))) };
  };
  slider(t('Breite des Ortes'), -89, 89, 0.5, () => store.ui.skyLat, (v) => (store.ui.skyLat = v), fmtLat);
  const daySl = slider(t('Tag des Jahres'), 0, r.days - 1, 1, () => store.ui.day, (v) => (store.ui.day = v), (v) => t('Tag {d} · δ☉ {dec}°', { d: Math.round(v), dec: de(r.declDeg[Math.round(v)] ?? 0, 1) }));
  slider(t('Ortszeit'), 0, store.params.planet.dayHours, 0.05, () => store.ui.hour, (v) => (store.ui.hour = v), (v) => `${de(v, 2)} h`);

  function draw(): void {
    const p = store.params;
    const con = deriveConstellation(p.sun, p.planet);
    const yearDays = con.yearDays;
    const size = Math.min(560, Math.max(320, left.clientWidth));
    cv.style.width = `${size}px`;
    const { ctx, w, h } = setupCanvas(cv, size);
    const cx = w / 2;
    const cy = h / 2;
    const R = Math.min(w, h) / 2 - 22;
    const phi = store.ui.skyLat * DEG;
    const d = Math.min(r.days - 1, Math.max(0, Math.round(store.ui.day)));
    const dec = r.declDeg[d] * DEG;
    const dayH = p.planet.dayHours;
    const H = 2 * Math.PI * (store.ui.hour / dayH - 0.5); // Stundenwinkel der Sonne
    // Beobachter im Körpersystem bei Länge 0
    const P: V3 = { x: Math.cos(phi), y: 0, z: Math.sin(phi) };
    const UP = P;
    const N: V3 = { x: -Math.sin(phi), y: 0, z: Math.cos(phi) };
    const E: V3 = { x: 0, y: 1, z: 0 };
    const dirOf = (decl: number, ha: number): V3 => ({ x: Math.cos(decl) * Math.cos(ha), y: -Math.cos(decl) * Math.sin(ha), z: Math.sin(decl) });
    const altaz = (v: V3) => {
      const l = len(v);
      return { alt: Math.asin(dot(v, UP) / l), az: Math.atan2(dot(v, E), dot(v, N)) };
    };
    const proj = (alt: number, az: number) => {
      const rr = ((Math.PI / 2 - alt) / (Math.PI / 2)) * R;
      return { x: cx - rr * Math.sin(az), y: cy - rr * Math.cos(az) };
    };
    const sun = dirOf(dec, H);
    const sunAA = altaz(sun);
    // Himmelshintergrund
    const sa = sunAA.alt * RAD;
    const bg = sa > 0 ? '#9cc3ea' : sa > -6 ? '#41597e' : sa > -12 ? '#1d2a44' : '#0b1020';
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, 2 * Math.PI);
    ctx.fill();
    // Höhenkreise
    ctx.strokeStyle = sa > 0 ? 'rgba(255,255,255,0.5)' : 'rgba(255,255,255,0.15)';
    for (const a of [30, 60]) {
      ctx.beginPath();
      ctx.arc(cx, cy, (R * (90 - a)) / 90, 0, 2 * Math.PI);
      ctx.stroke();
    }
    ctx.fillStyle = '#191919';
    ctx.font = '12px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(t('N'), cx, cy - R - 11);
    ctx.fillText(t('S'), cx, cy + R + 11);
    ctx.fillText(t('O'), cx - R - 11, cy);
    ctx.fillText(t('W'), cx + R + 11, cy);
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, 2 * Math.PI);
    ctx.clip();
    // Ring
    const info: string[] = [];
    let ringLux = 0;
    if (p.ring.enabled) {
      const rin = Math.min(p.ring.innerRP, p.ring.outerRP);
      const rout = Math.max(p.ring.innerRP, p.ring.outerRP);
      const litSide = Math.sin(dec) * Math.sin(phi) > 0;
      const nr = 14;
      const nth = 240;
      for (let a = 0; a < nr; a++) {
        const rr = rin + ((a + 0.5) * (rout - rin)) / nr;
        for (let b = 0; b < nth; b++) {
          const th = (b / nth) * 2 * Math.PI;
          const q: V3 = { x: rr * Math.cos(th), y: rr * Math.sin(th), z: 0 };
          const v = sub(q, P);
          const aa = altaz(v);
          if (aa.alt <= 0) continue;
          const qs = dot(q, sun);
          let shadow = false;
          if (qs < 0) {
            const perp = { x: q.x - qs * sun.x, y: q.y - qs * sun.y, z: q.z - qs * sun.z };
            shadow = len(perp) < 1;
          }
          const bright = shadow ? 0.12 : litSide ? 0.85 : 0.35;
          const pt = proj(aa.alt, aa.az);
          ctx.fillStyle = `rgba(${Math.round(190 * bright + 40)},${Math.round(172 * bright + 36)},${Math.round(150 * bright + 30)},${1 - p.ring.transmission * 0.6})`;
          ctx.fillRect(pt.x - 1.6, pt.y - 1.6, 3.2, 3.2);
        }
      }
      ringLux = sa < 0 ? ringIlluminance(store.ui.skyLat, dec, H, { enabled: true, rIn: rin, rOut: rout, tNormal: p.ring.transmission, slant: p.ring.slantPath }, { albedo: p.ring.particleAlbedo, luminosity: con.fluxRel, nr: 12, nth: 60 }) : 0;
    }
    // Sonnenbahn
    ctx.strokeStyle = 'rgba(255,200,80,0.9)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    let pen = false;
    for (let k = 0; k <= 200; k++) {
      const hh = 2 * Math.PI * (k / 200 - 0.5);
      const aa = altaz(dirOf(dec, hh));
      if (aa.alt < 0) {
        pen = false;
        continue;
      }
      const pt = proj(aa.alt, aa.az);
      if (!pen) ctx.moveTo(pt.x, pt.y);
      else ctx.lineTo(pt.x, pt.y);
      pen = true;
    }
    ctx.stroke();
    const body = (v: V3, color: string, radiusPx: number, label: string) => {
      const aa = altaz(v);
      if (aa.alt < 0) return aa;
      const pt = proj(aa.alt, aa.az);
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, radiusPx + 2, 0, 2 * Math.PI);
      ctx.fill();
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, radiusPx, 0, 2 * Math.PI);
      ctx.fill();
      ctx.fillStyle = sa > 0 ? '#191919' : '#f0f0f0';
      ctx.textAlign = 'left';
      ctx.fillText(label, pt.x + radiusPx + 5, pt.y);
      return aa;
    };
    body(sun, '#ffcc33', 8, t('Sonne'));
    // Zeit in Stunden seit Tag 0
    const tH = d * 24 * (yearDays / r.days) + store.ui.hour;
    const m = r.moons;
    const Rkm = r.planet.radiusKm;
    const elong = (synH: number) => ((2 * Math.PI * tH) / synH) % (2 * Math.PI);
    const phaseTxt = (e: number) => {
      const illum = (1 - Math.cos(e)) / 2;
      return t('{n} % beleuchtet', { n: de(illum * 100, 0) });
    };
    const objRows: [string, string][] = [];
    const sunAAh = sunAA;
    objRows.push([t('Sonne'), t('Höhe {h}°, Azimut {az}°', { h: de(sunAAh.alt * RAD, 1), az: de(((sunAAh.az * RAD) % 360 + 360) % 360, 0) })]);
    if (m.fall) {
      // Fallmond in der Äquatorebene; Länge relativ zum Beobachter läuft mit der Himmelsperiode
      const e = elong(m.fall.periodH * (1 / (1 - m.fall.periodH / (yearDays * 24))));
      const psi = (2 * Math.PI * tH) / m.fall.skyPeriodH;
      const a = m.fall.aKm / Rkm;
      const q: V3 = { x: a * Math.cos(psi), y: a * Math.sin(psi), z: 0 };
      const aa = body(sub(q, P), '#c8a07a', 6, t('Fallmond'));
      const inSeason = Math.abs(Math.sin(dec)) < Rkm / m.fall.aKm;
      objRows.push([t('Fallmond'), aa.alt > 0 ? t('Höhe {h}°, {phase}', { h: de(aa.alt * RAD, 0), phase: phaseTxt(e) }) : t('unter dem Horizont')]);
      info.push(inSeason ? t('Fallmond: Finsternis-Saison (Sonnenfinsternisse möglich)') : t('Fallmond: keine Finsternis-Saison'));
    }
    const moonDir = (synD: number, label: string, color: string, rad: number) => {
      const e = elong(synD * 24);
      // ekliptikale Länge = Sonne + Elongation; in Äquatorkoordinaten → Stundenwinkel
      const lamSun = (r.lambdaDeg[d] * DEG) % (2 * Math.PI);
      const lamM = lamSun + e;
      const eps = p.planet.obliquityDeg * DEG;
      const decM = Math.asin(Math.sin(eps) * Math.sin(lamM));
      const raM = Math.atan2(Math.cos(eps) * Math.sin(lamM), Math.cos(lamM));
      const raS = Math.atan2(Math.cos(eps) * Math.sin(lamSun), Math.cos(lamSun));
      const Hm = H + (raS - raM);
      const aa = body(dirOf(decM, Hm), color, rad, label);
      objRows.push([label, aa.alt > 0 ? t('Höhe {h}°, {phase}', { h: de(aa.alt * RAD, 0), phase: phaseTxt(e) }) : t('unter dem Horizont ({phase})', { phase: phaseTxt(e) })]);
      return e;
    };
    let eMain = 0;
    let eRes = 0;
    if (m.main) eMain = moonDir(m.main.synodicD, t('Hauptmond'), '#e4e4e4', 7);
    if (m.resonance) eRes = moonDir(m.resonance.synodicD, t('Resonanzmond'), '#b9c3d3', 4);
    if (m.main && m.resonance) {
      const both = Math.cos(eMain) < -0.97 && Math.cos(eRes) < -0.97;
      if (both) info.push(t('Doppelvollmond!'));
    }
    // Gaststern
    let guestLux = 0;
    if (p.guest.enabled) {
      const gv = guestView(p.guest, p.guest.cyclePhase, p.planet.obliquityDeg * DEG, 0, 0, r.guest.luminosity);
      const lamSun = r.lambdaDeg[d] * DEG;
      const eps = p.planet.obliquityDeg * DEG;
      const raS = Math.atan2(Math.cos(eps) * Math.sin(lamSun), Math.cos(lamSun));
      const Hg = H + (raS - gv.raDeg * DEG);
      const aa = body(dirOf(gv.declDeg * DEG, Hg), '#ffa060', 5, t('Gaststern'));
      guestLux = aa.alt > 0 ? gv.flux * 100000 * Math.sin(aa.alt) : 0;
      objRows.push([t('Gaststern'), aa.alt > 0 ? t('Höhe {h}°, {lx} lx senkrecht', { h: de(aa.alt * RAD, 0), lx: de(gv.flux * 100000, 0) }) : t('unter dem Horizont')]);
    }
    ctx.restore();
    ctx.strokeStyle = '#c2c2c2';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, 2 * Math.PI);
    ctx.stroke();

    // Infotafel
    right.innerHTML = '';
    const kv = el('div', 'kv');
    const add = (k: string, v: string) => {
      kv.append(el('div', 'k', k), el('div', undefined, v));
    };
    add(t('Ort'), t('{lat}, Tag {d}, {h} h', { lat: fmtLat(store.ui.skyLat), d, h: de(store.ui.hour, 2) }));
    add(t('Himmel'), sa > 0 ? t('Tag') : sa > -6 ? t('bürgerliche Dämmerung') : sa > -12 ? t('nautische Dämmerung') : sa > -18 ? t('astronomische Dämmerung') : t('Nacht'));
    for (const [k, v] of objRows) add(k, v);
    if (p.ring.enabled && r.ringVis) {
      const vis = Math.abs(store.ui.skyLat) < r.ringVis.invisibleBeyondDeg;
      add(t('Ring'), vis ? (Math.abs(store.ui.skyLat) < r.ringVis.fullyVisibleBelowDeg ? t('ganz sichtbar') : t('nur der äußere Teil sichtbar')) : t('unter dem Horizont (unsichtbar)'));
      if (sa < 0) add(t('Ringlicht'), t('{lux} lx ({n}× Vollmond){dark}', { lux: de(ringLux, 3), n: de(ringLux / LUX_FULLMOON, 2), dark: ringLux < store.ringLightThresholdLux ? t(' → Sternwochen-dunkel') : '' }));
    }
    if (p.guest.enabled && sa < 0) add(t('Gaststernlicht'), t('{lux} lx am Boden ({n}× Vollmond)', { lux: de(guestLux, 1), n: de(guestLux / LUX_FULLMOON, 0) }));
    right.append(kv);
    for (const line of info) right.append(el('div', 'alert info', line));
    right.append(el('p', 'note', t('Helligkeiten ohne Wolken und Extinktion. Mondpositionen sind schematisch (Bahn des Haupt- und Resonanzmonds in der Ekliptik).')));
  }
  draw();
  const onResult = () => {
    if (!store.result) return;
    r = store.result;
    daySl.rng.max = String(r.days - 1); // the year may have another length now
    daySl.refresh();
    draw();
  };
  window.addEventListener('demiurg-result', onResult);
  const onResize = () => draw();
  window.addEventListener('resize', onResize);
  return () => {
    window.removeEventListener('demiurg-result', onResult);
    window.removeEventListener('resize', onResize);
  };
}
