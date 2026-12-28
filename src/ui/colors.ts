// Farbskalen: sequenziell (eine Farbe hell→dunkel), divergierend (blau–grau–rot), Kategorien.
// Interpolation in OKLab. Kategorienfarben sind mit dem Palettenprüfer validiert.

export type RGB = [number, number, number];

function srgbToLin(c: number): number {
  c /= 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}
function linToSrgb(c: number): number {
  const v = c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  return Math.max(0, Math.min(255, Math.round(v * 255)));
}

export function hexToRgb(h: string): RGB {
  const s = h.replace('#', '');
  return [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16)];
}

export function rgbToHex([r, g, b]: RGB): string {
  return '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');
}

function toOklab([r, g, b]: RGB): RGB {
  const R = srgbToLin(r);
  const G = srgbToLin(g);
  const B = srgbToLin(b);
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function fromOklab([L, a, b]: RGB): RGB {
  const l = Math.pow(L + 0.3963377774 * a + 0.2158037573 * b, 3);
  const m = Math.pow(L - 0.1055613458 * a - 0.0638541728 * b, 3);
  const s = Math.pow(L - 0.0894841775 * a - 1.291485548 * b, 3);
  return [
    linToSrgb(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    linToSrgb(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    linToSrgb(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ];
}

/** Skala aus Stützfarben, Abtastung in n Stufen (LUT) */
export class Scale {
  readonly lut: Uint8ClampedArray;
  readonly n: number;
  constructor(
    stops: string[],
    readonly lo: number,
    readonly hi: number,
    n = 256,
  ) {
    this.n = n;
    this.lut = new Uint8ClampedArray(n * 3);
    const labs = stops.map((h) => toOklab(hexToRgb(h)));
    for (let k = 0; k < n; k++) {
      const t = (k / (n - 1)) * (labs.length - 1);
      const j = Math.min(labs.length - 2, Math.floor(t));
      const f = t - j;
      const a = labs[j];
      const b = labs[j + 1];
      const c = fromOklab([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f]);
      this.lut[k * 3] = c[0];
      this.lut[k * 3 + 1] = c[1];
      this.lut[k * 3 + 2] = c[2];
    }
  }
  index(v: number): number {
    const t = (v - this.lo) / (this.hi - this.lo);
    return Math.max(0, Math.min(this.n - 1, Math.round(t * (this.n - 1))));
  }
  css(v: number): string {
    const k = this.index(v) * 3;
    return `rgb(${this.lut[k]},${this.lut[k + 1]},${this.lut[k + 2]})`;
  }
}

// Blau-Rampe (Referenzpalette, Stufen 100–700), Rot-Arm im Farbton des Kategorie-Rots.
const BLUE = ['#0e3d7e', '#1b64be', '#338ced', '#84b9f3', '#cce3fd'];
const NEUTRAL = '#efefef';
const RED = ['#fbd3cf', '#f59088', '#ec4647', '#b3292b', '#6e1416'];

/** Temperatur: divergierend um 0 °C, blau ↔ grau ↔ rot */
export function tempScale(lo = -45, hi = 45): Scale {
  return new Scale([...BLUE, NEUTRAL, ...RED], lo, hi);
}

/** Sequenziell blau (hell = wenig) */
export function blueSeq(lo: number, hi: number): Scale {
  return new Scale(['#f2f7fe', '#cce3fd', '#84b9f3', '#338ced', '#1b64be', '#0e3d7e'], lo, hi);
}

/** Sequenziell orange (Einstrahlung) */
export function orangeSeq(lo: number, hi: number): Scale {
  return new Scale(['#fff6ef', '#fdd9c2', '#f9a877', '#f47230', '#c4511a', '#7d300c'], lo, hi);
}

/** Klimazonen (validiert: adjazente CVD ≥ 8, Normalsicht ≥ 15, hell) */
export const ZONE_COLOR: Record<string, string> = {
  eis: '#257de0',
  tundra: '#00b894',
  kaltkontinental: '#6a4ce2',
  gemaessigt: '#008a17',
  tropisch: '#ec4647',
  // dry zones of the moisture layer (src/climate2d/moisture.ts): the validated yellow of `trocken`, and the second
  // stop of the orange sequence. Against the five above, as 100 x OKLab distance: normal vision >= 21, Machado
  // simulation deutan >= 15, protan >= 11 (desert against tundra); steppe against desert 18. Measured by hand
  // for M18, the repo has no tool for it.
  steppe: '#fdd9c2',
  wueste: '#f2a600',
};

/** Feuchte (validiert): feucht blau, trocken gelb, wechselfeucht violett, immerfeucht aqua; polar = Kontextgrau */
export const HUMIDITY_COLOR: Record<string, string> = {
  feucht: '#257de0',
  trocken: '#f2a600',
  wechselfeucht: '#6a4ce2',
  immerfeucht: '#00b894',
  polar: '#c9c9c9',
};

/** Textfarbe in einer Kategoriefläche */
export function inkOn(hex: string): string {
  return hex === '#f2a600' || hex === '#c9c9c9' ? '#0b0b0b' : '#ffffff';
}

export const SERIES = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'];
export const CONTEXT = '#9c9c9c';
/** snowball cells in the tipping-threshold map: one flat colour outside both arms of the temperature scale */
export const SNOWBALL = CONTEXT;
export const INK = '#191919';
export const INK2 = '#666666';
export const GRID = '#e7e7e7';
export const AXIS = '#c2c2c2';

/**
 * Terrain tint for the compositor (src/map/compose.ts): ocean by depth 0..8000 m, land by height 0..6000 m. Both ramps
 * are the validated blue and orange sequences without their near-white first stop, so shallow sea and lowland stay
 * apart at the coast.
 */
export function terrainPalette(): { ocean: Scale; land: Scale } {
  return {
    ocean: new Scale(['#cce3fd', '#84b9f3', '#338ced', '#1b64be', '#0e3d7e'], 0, 8000),
    land: new Scale(['#fdd9c2', '#f9a877', '#f47230', '#c4511a', '#7d300c'], 0, 6000),
  };
}

/**
 * Sea-ice layer (src/three/karte-layers.ts): ice by thickness 0..3 m from the light half of the validated blue
 * sequence (thick ice is nearly white), open water in its darkest blue, land in the context grey.
 */
export function seaIcePalette(): { ice: Scale; water: RGB; land: RGB } {
  return { ice: new Scale(['#84b9f3', '#cce3fd', '#f2f7fe'], 0, 3), water: hexToRgb('#0e3d7e'), land: hexToRgb(CONTEXT) };
}
