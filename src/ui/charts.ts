// Diagramme auf Canvas: Heatmap (Breite × Tag), Linien (mit Band), Kategorie-Streifen.
// Dünne Marken, Haarlinien-Raster, Hover mit Fadenkreuz und Tooltip.
import { fmtNum } from '../i18n/format';
import { t } from '../i18n/t';
import { AXIS, GRID, INK, INK2, type Scale } from './colors';

const tooltipEl = () => document.getElementById('tooltip') as HTMLDivElement;

export function showTip(x: number, y: number, text: string): void {
  const t = tooltipEl();
  t.textContent = text;
  t.style.display = 'block';
  const w = t.offsetWidth;
  const h = t.offsetHeight;
  let left = x + 14;
  let top = y + 14;
  if (left + w > window.innerWidth - 8) left = x - w - 14;
  if (top + h > window.innerHeight - 8) top = y - h - 14;
  t.style.left = `${left}px`;
  t.style.top = `${top}px`;
}

export function hideTip(): void {
  tooltipEl().style.display = 'none';
}

export function setupCanvas(canvas: HTMLCanvasElement, cssH: number): { ctx: CanvasRenderingContext2D; w: number; h: number } {
  const dpr = window.devicePixelRatio || 1;
  const w = Math.max(200, canvas.clientWidth || canvas.parentElement?.clientWidth || 600);
  canvas.style.height = `${cssH}px`;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(cssH * dpr);
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.font = '11px system-ui, -apple-system, "Segoe UI", sans-serif';
  return { ctx, w, h: cssH };
}

export function niceTicks(lo: number, hi: number, n = 5): number[] {
  if (!(hi > lo)) return [lo];
  const raw = (hi - lo) / n;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const m = raw / p;
  const step = (m < 1.5 ? 1 : m < 3 ? 2 : m < 7 ? 5 : 10) * p;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(Math.round(v / step) * step);
  return out;
}

/** "48,5° N" in the UI language; whole degrees without a decimal. N and S are the same letters in both languages. */
export const fmtLat = (lat: number): string =>
  Math.abs(lat) < 0.05 ? '0°' : `${fmtNum(Math.abs(lat), Math.abs(lat) % 1 ? 1 : 0)}° ${lat > 0 ? 'N' : 'S'}`;

/** Locale number format (historic name; follows the UI language, see src/i18n/format.ts). */
export const de = (v: number, d = 1): string => fmtNum(v, d);

// ---------------------------------------------------------------- Heatmap
export interface HeatmapSpec {
  /** columns: one per day of the result, or one per `dayStep` days */
  days: number;
  /** days per column in the tooltip (default 1) */
  dayStep?: number;
  nb: number;
  lat: ArrayLike<number>;
  data: ArrayLike<number>;
  scale: Scale;
  height?: number;
  valueLabel: string;
  fmt: (v: number) => string;
  /** waagrechte Bezugslinien (Breiten) */
  latLines?: { lat: number; label: string }[];
  /** Kurven über das Jahr (Breite je Tag) */
  curves?: { name: string; color: string; y: ArrayLike<number> }[];
  xTicks: { d: number; label: string }[];
  cursorDay?: number;
  extraTip?: (d: number, i: number) => string;
}

export class Heatmap {
  private spec: HeatmapSpec | null = null;
  private base: HTMLCanvasElement | null = null;
  private m = { l: 48, r: 12, t: 8, b: 24 };
  constructor(readonly canvas: HTMLCanvasElement) {
    canvas.addEventListener('mousemove', (e) => this.hover(e));
    canvas.addEventListener('mouseleave', () => {
      hideTip();
      this.draw();
    });
  }

  set(spec: HeatmapSpec): void {
    this.spec = spec;
    const off = document.createElement('canvas');
    off.width = spec.days;
    off.height = spec.nb;
    const c = off.getContext('2d')!;
    const img = c.createImageData(spec.days, spec.nb);
    const lut = spec.scale.lut;
    for (let i = 0; i < spec.nb; i++) {
      const row = spec.nb - 1 - i; // Norden oben
      for (let d = 0; d < spec.days; d++) {
        const v = spec.data[d * spec.nb + i];
        const k = spec.scale.index(v) * 3;
        const o = (row * spec.days + d) * 4;
        img.data[o] = lut[k];
        img.data[o + 1] = lut[k + 1];
        img.data[o + 2] = lut[k + 2];
        img.data[o + 3] = Number.isFinite(v) ? 255 : 0;
      }
    }
    c.putImageData(img, 0, 0);
    this.base = off;
    this.draw();
  }

  private geom(w: number, h: number) {
    const { l, r, t, b } = this.m;
    return { x0: l, y0: t, pw: w - l - r, ph: h - t - b };
  }

  draw(hover?: { d: number; lat: number }): void {
    const s = this.spec;
    if (!s || !this.base) return;
    const { ctx, w, h } = setupCanvas(this.canvas, s.height ?? 300);
    const { x0, y0, pw, ph } = this.geom(w, h);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.base, x0, y0, pw, ph);
    const yOf = (lat: number) => y0 + ((90 - lat) / 180) * ph;
    const xOf = (d: number) => x0 + ((d + 0.5) / s.days) * pw;
    // Achsen
    ctx.fillStyle = INK2;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (const lat of [-90, -60, -30, 0, 30, 60, 90]) {
      ctx.fillText(fmtLat(lat), x0 - 6, yOf(lat));
    }
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (const t of s.xTicks) ctx.fillText(t.label, xOf(t.d), y0 + ph + 6);
    // Bezugslinien
    ctx.lineWidth = 1;
    for (const ll of s.latLines ?? []) {
      ctx.strokeStyle = 'rgba(25,25,25,0.45)';
      ctx.beginPath();
      ctx.moveTo(x0, yOf(ll.lat));
      ctx.lineTo(x0 + pw, yOf(ll.lat));
      ctx.stroke();
      ctx.fillStyle = 'rgba(25,25,25,0.75)';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'bottom';
      ctx.fillText(ll.label, x0 + pw - 4, yOf(ll.lat) - 1);
    }
    // Kurven
    for (const c of s.curves ?? []) {
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 4;
      ctx.beginPath();
      for (let d = 0; d < s.days; d++) {
        const x = xOf(d);
        const y = yOf(c.y[d]);
        if (d === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.strokeStyle = c.color;
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    if (s.cursorDay !== undefined) {
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(xOf(s.cursorDay), y0);
      ctx.lineTo(xOf(s.cursorDay), y0 + ph);
      ctx.stroke();
    }
    if (hover) {
      ctx.strokeStyle = 'rgba(0,0,0,0.6)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(xOf(hover.d), y0);
      ctx.lineTo(xOf(hover.d), y0 + ph);
      ctx.moveTo(x0, yOf(hover.lat));
      ctx.lineTo(x0 + pw, yOf(hover.lat));
      ctx.stroke();
    }
    ctx.strokeStyle = AXIS;
    ctx.strokeRect(x0 + 0.5, y0 + 0.5, pw - 1, ph - 1);
  }

  private hover(e: MouseEvent): void {
    const s = this.spec;
    if (!s) return;
    const rect = this.canvas.getBoundingClientRect();
    const { x0, y0, pw, ph } = this.geom(rect.width, rect.height);
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    if (x < x0 || x > x0 + pw || y < y0 || y > y0 + ph) {
      hideTip();
      this.draw();
      return;
    }
    const d = Math.min(s.days - 1, Math.max(0, Math.floor(((x - x0) / pw) * s.days)));
    const latv = 90 - ((y - y0) / ph) * 180;
    const i = Math.min(s.nb - 1, Math.max(0, Math.floor(((latv + 90) / 180) * s.nb)));
    const v = s.data[d * s.nb + i];
    const extra = s.extraTip ? s.extraTip(d, i) : '';
    const day = t('Tag {d}', { d: fmtNum(d * (s.dayStep ?? 1), 0) });
    showTip(e.clientX, e.clientY, `${fmtLat(s.lat[i])} · ${day}\n${s.valueLabel}: ${s.fmt(v)}${extra ? '\n' + extra : ''}`);
    this.draw({ d, lat: s.lat[i] });
  }
}

/** Farblegende als kleine Leiste */
export function colorBar(scale: Scale, ticks: number[], fmt: (v: number) => string, label: string): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'legend';
  const cv = document.createElement('canvas');
  cv.width = 240;
  cv.height = 30;
  cv.style.width = '240px';
  cv.style.height = '30px';
  const c = cv.getContext('2d')!;
  for (let x = 0; x < 240; x++) {
    const v = scale.lo + ((scale.hi - scale.lo) * x) / 239;
    c.fillStyle = scale.css(v);
    c.fillRect(x, 0, 1, 12);
  }
  c.fillStyle = INK2;
  c.font = '10px system-ui, sans-serif';
  c.textAlign = 'center';
  c.textBaseline = 'top';
  for (const t of ticks) {
    const x = ((t - scale.lo) / (scale.hi - scale.lo)) * 239;
    c.fillRect(x, 12, 1, 3);
    c.fillText(fmt(t), Math.max(10, Math.min(230, x)), 17);
  }
  const lab = document.createElement('span');
  lab.textContent = label;
  wrap.append(lab, cv);
  return wrap;
}

// ---------------------------------------------------------------- Linien
export interface LineSeries {
  name: string;
  color: string;
  y: ArrayLike<number>;
  width?: number;
  /** am rechten Ende beschriften */
  endLabel?: boolean;
}

export interface LineSpec {
  x: ArrayLike<number>;
  series: LineSeries[];
  band?: { lo: ArrayLike<number>; hi: ArrayLike<number>; color: string; name: string };
  xDomain: [number, number];
  yDomain?: [number, number];
  height?: number;
  xFmt: (v: number) => string;
  yFmt: (v: number) => string;
  xTicks?: number[];
  yLabel: string;
  hLines?: { y: number; label: string }[];
  vLines?: { x: number; label: string }[];
  /** markierte x-Bereiche (z. B. Trockengürtel) */
  xBands?: { from: number; to: number; label: string }[];
  tipExtra?: (k: number) => string;
}

export class LineChart {
  private spec: LineSpec | null = null;
  private m = { l: 46, r: 92, t: 10, b: 24 };
  constructor(readonly canvas: HTMLCanvasElement) {
    canvas.addEventListener('mousemove', (e) => this.hover(e));
    canvas.addEventListener('mouseleave', () => {
      hideTip();
      this.draw();
    });
  }

  set(spec: LineSpec): void {
    this.spec = spec;
    this.draw();
  }

  private domain(): [number, number] {
    const s = this.spec!;
    if (s.yDomain) return s.yDomain;
    let lo = Infinity;
    let hi = -Infinity;
    const scan = (a: ArrayLike<number>) => {
      for (let k = 0; k < a.length; k++) {
        const v = a[k];
        if (Number.isFinite(v)) {
          lo = Math.min(lo, v);
          hi = Math.max(hi, v);
        }
      }
    };
    s.series.forEach((x) => scan(x.y));
    if (s.band) {
      scan(s.band.lo);
      scan(s.band.hi);
    }
    for (const h of s.hLines ?? []) {
      lo = Math.min(lo, h.y);
      hi = Math.max(hi, h.y);
    }
    if (!Number.isFinite(lo)) return [0, 1];
    const pad = (hi - lo) * 0.06 || 1;
    return [lo - pad, hi + pad];
  }

  draw(hoverK?: number): void {
    const s = this.spec;
    if (!s) return;
    const { ctx, w, h } = setupCanvas(this.canvas, s.height ?? 260);
    const { l, r, t, b } = this.m;
    const pw = w - l - r;
    const ph = h - t - b;
    const [y0, y1] = this.domain();
    const X = (v: number) => l + ((v - s.xDomain[0]) / (s.xDomain[1] - s.xDomain[0])) * pw;
    const Y = (v: number) => t + (1 - (v - y0) / (y1 - y0)) * ph;
    // x-Bänder
    for (const xb of s.xBands ?? []) {
      ctx.fillStyle = 'rgba(242,166,0,0.12)';
      ctx.fillRect(X(xb.from), t, X(xb.to) - X(xb.from), ph);
    }
    // Raster
    ctx.strokeStyle = GRID;
    ctx.lineWidth = 1;
    ctx.fillStyle = INK2;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (const v of niceTicks(y0, y1, 5)) {
      ctx.beginPath();
      ctx.moveTo(l, Math.round(Y(v)) + 0.5);
      ctx.lineTo(l + pw, Math.round(Y(v)) + 0.5);
      ctx.stroke();
      ctx.fillText(s.yFmt(v), l - 6, Y(v));
    }
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    const xt = s.xTicks ?? niceTicks(s.xDomain[0], s.xDomain[1], 6);
    for (const v of xt) ctx.fillText(s.xFmt(v), X(v), t + ph + 6);
    ctx.save();
    ctx.translate(12, t + ph / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.textBaseline = 'middle';
    ctx.fillText(s.yLabel, 0, 0);
    ctx.restore();
    // Bezugslinien
    for (const hl of s.hLines ?? []) {
      ctx.strokeStyle = AXIS;
      ctx.beginPath();
      ctx.moveTo(l, Y(hl.y));
      ctx.lineTo(l + pw, Y(hl.y));
      ctx.stroke();
      ctx.fillStyle = INK2;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'bottom';
      ctx.fillText(hl.label, l + 4, Y(hl.y) - 2);
    }
    for (const vl of s.vLines ?? []) {
      ctx.strokeStyle = AXIS;
      ctx.beginPath();
      ctx.moveTo(X(vl.x), t);
      ctx.lineTo(X(vl.x), t + ph);
      ctx.stroke();
      ctx.fillStyle = INK2;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(vl.label, X(vl.x) + 3, t + 2);
    }
    // Band
    if (s.band) {
      ctx.fillStyle = s.band.color;
      ctx.beginPath();
      for (let k = 0; k < s.x.length; k++) {
        const px = X(s.x[k]);
        const py = Y(s.band.hi[k]);
        if (k === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      for (let k = s.x.length - 1; k >= 0; k--) ctx.lineTo(X(s.x[k]), Y(s.band.lo[k]));
      ctx.closePath();
      ctx.fill();
    }
    // Linien
    const ends: { y: number; name: string; color: string }[] = [];
    for (const se of s.series) {
      ctx.strokeStyle = se.color;
      ctx.lineWidth = se.width ?? 2;
      ctx.lineJoin = 'round';
      ctx.beginPath();
      let started = false;
      let lastY = NaN;
      for (let k = 0; k < s.x.length; k++) {
        const v = se.y[k];
        if (!Number.isFinite(v)) {
          started = false;
          continue;
        }
        const px = X(s.x[k]);
        const py = Y(v);
        if (!started) {
          ctx.moveTo(px, py);
          started = true;
        } else ctx.lineTo(px, py);
        lastY = py;
      }
      ctx.stroke();
      if (se.endLabel !== false && Number.isFinite(lastY)) ends.push({ y: lastY, name: se.name, color: se.color });
    }
    // Endbeschriftungen ohne Überlappung
    ends.sort((a, b) => a.y - b.y);
    for (let k = 1; k < ends.length; k++) if (ends[k].y - ends[k - 1].y < 13) ends[k].y = ends[k - 1].y + 13;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    for (const e of ends) {
      ctx.fillStyle = e.color;
      ctx.fillRect(l + pw + 6, e.y - 1, 8, 2);
      ctx.fillStyle = INK;
      ctx.fillText(e.name, l + pw + 18, e.y);
    }
    // Hover
    if (hoverK !== undefined) {
      const px = X(s.x[hoverK]);
      ctx.strokeStyle = 'rgba(0,0,0,0.5)';
      ctx.beginPath();
      ctx.moveTo(px, t);
      ctx.lineTo(px, t + ph);
      ctx.stroke();
      for (const se of s.series) {
        const v = se.y[hoverK];
        if (!Number.isFinite(v)) continue;
        ctx.fillStyle = '#fff';
        ctx.beginPath();
        ctx.arc(px, Y(v), 5, 0, 2 * Math.PI);
        ctx.fill();
        ctx.fillStyle = se.color;
        ctx.beginPath();
        ctx.arc(px, Y(v), 3.5, 0, 2 * Math.PI);
        ctx.fill();
      }
    }
    ctx.strokeStyle = AXIS;
    ctx.beginPath();
    ctx.moveTo(l, t + ph + 0.5);
    ctx.lineTo(l + pw, t + ph + 0.5);
    ctx.stroke();
  }

  private hover(e: MouseEvent): void {
    const s = this.spec;
    if (!s) return;
    const rect = this.canvas.getBoundingClientRect();
    const { l, r } = this.m;
    const pw = rect.width - l - r;
    const xv = s.xDomain[0] + ((e.clientX - rect.left - l) / pw) * (s.xDomain[1] - s.xDomain[0]);
    let best = 0;
    let bd = Infinity;
    for (let k = 0; k < s.x.length; k++) {
      const dd = Math.abs(s.x[k] - xv);
      if (dd < bd) {
        bd = dd;
        best = k;
      }
    }
    const lines = [s.xFmt(s.x[best])];
    for (const se of s.series) lines.push(`${se.name}: ${s.yFmt(se.y[best])}`);
    if (s.band) lines.push(`${s.band.name}: ${s.yFmt(s.band.hi[best] - s.band.lo[best])}`);
    if (s.tipExtra) lines.push(s.tipExtra(best));
    showTip(e.clientX, e.clientY, lines.filter(Boolean).join('\n'));
    this.draw(best);
  }
}

// ---------------------------------------------------------------- Kategorie-Streifen
export interface StripRow {
  label: string;
  cats: ArrayLike<string>;
  colors: Record<string, string>;
  names: Record<string, string>;
  ink: (hex: string) => string;
  height?: number;
}

export interface StripSpec {
  lat: ArrayLike<number>;
  bandDeg: number;
  rows: StripRow[];
  marks?: { lat: number; label: string }[];
}

export class Strips {
  private spec: StripSpec | null = null;
  private m = { l: 110, r: 12, t: 16, b: 22 };
  private rowsY: { y: number; h: number }[] = [];
  constructor(readonly canvas: HTMLCanvasElement) {
    canvas.addEventListener('mousemove', (e) => this.hover(e));
    canvas.addEventListener('mouseleave', () => hideTip());
  }

  set(spec: StripSpec): void {
    this.spec = spec;
    this.draw();
  }

  draw(): void {
    const s = this.spec;
    if (!s) return;
    const total = s.rows.reduce((a, r) => a + (r.height ?? 22) + 4, 0);
    const { ctx, w, h } = setupCanvas(this.canvas, total + this.m.t + this.m.b);
    const { l, r, t: top } = this.m;
    const pw = w - l - r;
    const X = (lat: number) => l + ((lat + 90) / 180) * pw;
    let y = top;
    this.rowsY = [];
    for (const row of s.rows) {
      const rh = row.height ?? 22;
      this.rowsY.push({ y, h: rh });
      ctx.fillStyle = INK;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(row.label, l - 8, y + rh / 2);
      // Segmente
      let start = 0;
      const n = row.cats.length;
      for (let i = 1; i <= n; i++) {
        if (i === n || row.cats[i] !== row.cats[start]) {
          const c = row.cats[start];
          const a = X(s.lat[start] - s.bandDeg / 2);
          const bx = X(s.lat[i - 1] + s.bandDeg / 2);
          ctx.fillStyle = row.colors[c] ?? '#ddd';
          ctx.fillRect(a + 1, y, Math.max(1, bx - a - 2), rh);
          const name = row.names[c] ?? c;
          const tw = ctx.measureText(name).width;
          if (bx - a - 8 > tw) {
            ctx.fillStyle = row.ink(row.colors[c] ?? '#ddd');
            ctx.textAlign = 'center';
            ctx.fillText(name, (a + bx) / 2, y + rh / 2);
          }
          start = i;
        }
      }
      y += rh + 4;
    }
    ctx.fillStyle = INK2;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (const lat of [-90, -60, -30, 0, 30, 60, 90]) ctx.fillText(fmtLat(lat), X(lat), y + 4);
    ctx.textBaseline = 'bottom';
    ctx.fillText(t('Süd'), X(-45), top - 2);
    ctx.fillText(t('Nord'), X(45), top - 2);
    for (const mk of s.marks ?? []) {
      ctx.strokeStyle = 'rgba(25,25,25,0.6)';
      ctx.beginPath();
      ctx.moveTo(X(mk.lat), top - 2);
      ctx.lineTo(X(mk.lat), y);
      ctx.stroke();
    }
    void h;
  }

  private hover(e: MouseEvent): void {
    const s = this.spec;
    if (!s) return;
    const rect = this.canvas.getBoundingClientRect();
    const { l, r } = this.m;
    const pw = rect.width - l - r;
    const lat = ((e.clientX - rect.left - l) / pw) * 180 - 90;
    const yy = e.clientY - rect.top;
    const ri = this.rowsY.findIndex((q) => yy >= q.y && yy <= q.y + q.h);
    if (ri < 0 || lat < -90 || lat > 90) {
      hideTip();
      return;
    }
    const i = Math.min(s.lat.length - 1, Math.max(0, Math.floor(((lat + 90) / 180) * s.lat.length)));
    const row = s.rows[ri];
    const c = row.cats[i];
    showTip(e.clientX, e.clientY, `${row.label} · ${fmtLat(s.lat[i])}\n${row.names[c] ?? c}`);
  }
}
