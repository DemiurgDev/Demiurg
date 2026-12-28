// Felder für die Globus-Einfärbung: Farbtextur Breite × Tag aus einem Modellergebnis.
import * as THREE from 'three';
import { t } from '../i18n/t';
import { ZONE_LABEL, type ClimateResult, type ColumnKey, type Zone } from '../model/analysis';
import { ZONE_COLOR, blueSeq, hexToRgb, orangeSeq, tempScale, type Scale } from '../ui/colors';
import { zoneLabel } from '../ui/model-text';

export type GlobeField = 'temp' | 'insol' | 'daylen' | 'ring' | 'zone' | 'ice';

export const GLOBE_FIELDS: { value: GlobeField; label: string }[] = [
  { value: 'temp', label: t('Temperatur') },
  { value: 'insol', label: t('Einstrahlung') },
  { value: 'daylen', label: t('Tageslänge') },
  { value: 'ring', label: t('Ringschatten-Verlust') },
  { value: 'zone', label: t('Klimazone') },
  { value: 'ice', label: t('Meereis') },
];

export interface FieldTexture {
  tex: THREE.DataTexture;
  scale: Scale | null;
  label: string;
  unit: string;
  value: (d: number, i: number) => number;
}

export function buildField(r: ClimateResult, field: GlobeField, col: ColumnKey, dayHours: number): FieldTexture {
  const W = r.days;
  const H = r.nb;
  const data = new Uint8Array(W * H * 4);
  let scale: Scale | null = null;
  let src: ArrayLike<number> | null = null;
  let label = '';
  let unit = '';
  if (field === 'temp') {
    scale = tempScale(-45, 45);
    src = r.daily[col];
    label = t('Temperatur');
    unit = '°C';
  } else if (field === 'insol') {
    let mx = 100;
    for (const v of r.qSun) mx = Math.max(mx, v);
    scale = orangeSeq(0, mx);
    src = r.qSun;
    label = t('Einstrahlung');
    unit = 'W/m²';
  } else if (field === 'daylen') {
    scale = blueSeq(0, dayHours);
    src = r.dayLength;
    label = t('Tageslänge');
    unit = 'h';
  } else if (field === 'ring') {
    scale = blueSeq(0, 1);
    src = r.ringLossDaily;
    label = t('Ringschatten-Verlust');
    unit = '';
  } else if (field === 'ice') {
    let mx = 0.5;
    for (const v of r.iceThickness) mx = Math.max(mx, v);
    scale = blueSeq(0, mx);
    src = r.iceThickness;
    label = t('Meereis');
    unit = 'm';
  }
  for (let d = 0; d < W; d++) {
    for (let i = 0; i < H; i++) {
      const o = (i * W + d) * 4;
      if (field === 'zone') {
        const [cr, cg, cb] = hexToRgb(ZONE_COLOR[r.zones[col][i]]);
        data[o] = cr;
        data[o + 1] = cg;
        data[o + 2] = cb;
      } else if (scale && src) {
        const k = scale.index(src[d * H + i]) * 3;
        data[o] = scale.lut[k];
        data[o + 1] = scale.lut[k + 1];
        data[o + 2] = scale.lut[k + 2];
      }
      data[o + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, W, H, THREE.RGBAFormat);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  const value = (d: number, i: number) => {
    if (field === 'zone') return 0;
    return src ? src[d * H + i] : 0;
  };
  if (field === 'zone') label = t('Klimazone ({zones})', { zones: (Object.keys(ZONE_LABEL) as Zone[]).map(zoneLabel).join(', ') });
  return { tex, scale, label, unit, value };
}
