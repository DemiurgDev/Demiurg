// Einstrahlung, Tageslänge, Ringschatten, Polarnacht.
import { describe, expect, test } from 'vitest';
import { DEG } from '../src/model/constants';
import { dailyInsolation, halfDayArc, insolationTable, NO_RING, type RingGeom } from '../src/model/insolation';
import { makeGrid } from '../src/model/grid';
import { seasonState, timeOfLongitude } from '../src/model/orbit';

const S0 = 1361;
const sc = (deg: number) => [Math.sin(deg * DEG), Math.cos(deg * DEG)] as const;

describe('Einstrahlung Erde (S₀ = 1361, ε = 23,44°, Kreisbahn)', () => {
  test('Nordpol zur Sommersonnenwende ≈ 541 W/m²', () => {
    const [sp, cp] = sc(90);
    const [sd, cd] = sc(23.44);
    const q = dailyInsolation(sp, cp, sd, cd, S0, NO_RING).q;
    expect(q).toBeGreaterThan(539);
    expect(q).toBeLessThan(543);
  });

  test('Jahresmittel am Äquator ≈ 417 W/m²', () => {
    const [sp, cp] = sc(0);
    let s = 0;
    const N = 3650;
    for (let k = 0; k < N; k++) {
      const st = seasonState((k + 0.5) / N, 0, 0);
      const sd = Math.sin(23.44 * DEG) * Math.sin(st.lambda);
      s += dailyInsolation(sp, cp, sd, Math.sqrt(1 - sd * sd), S0, NO_RING).q;
    }
    const mean = s / N;
    expect(mean).toBeGreaterThan(415);
    expect(mean).toBeLessThan(419);
  });

  test('globales Jahresmittel = S₀/4', () => {
    const g = makeGrid(2);
    const t = insolationTable(g, { obliquity: 23.44 * DEG, eccentricity: 0, perihelionLon: 0, S0, dayHours: 24 }, NO_RING, 365);
    let s = 0;
    for (let d = 0; d < t.days; d++) for (let i = 0; i < g.nb; i++) s += g.area[i] * t.q[d * g.nb + i];
    expect(s / t.days).toBeCloseTo(S0 / 4, 0);
  });

  test('Tagundnachtgleiche: 12 h Tag überall', () => {
    for (const lat of [0, 30, 60, 80]) {
      const [sp, cp] = sc(lat);
      const h0 = halfDayArc(sp, cp, 0, 1);
      expect((h0 / Math.PI) * 24).toBeCloseTo(12, 6);
    }
  });

  test('Polartag und Polarnacht werden abgefangen', () => {
    const [sp, cp] = sc(80);
    const [sd, cd] = sc(20);
    expect(halfDayArc(sp, cp, sd, cd)).toBeCloseTo(Math.PI, 9);
    expect(halfDayArc(sp, cp, -sd, cd)).toBe(0);
    expect(dailyInsolation(sp, cp, -sd, cd, S0, NO_RING).q).toBe(0);
  });
});

describe('Exzentrische Bahn', () => {
  test('Bahnlänge wächst monoton, Frühlingspunkt bei t = 0', () => {
    const e = 0.0167;
    const w = 282.9 * DEG;
    expect(seasonState(0, e, w).lambda).toBeCloseTo(0, 9);
    let prev = -1;
    for (let k = 1; k < 365; k++) {
      const l = seasonState(k / 365, e, w).lambda;
      expect(l).toBeGreaterThan(prev);
      prev = l;
    }
    // Sommerhalbjahr Nord ist bei der heutigen Erde ~7,6 Tage länger als das Winterhalbjahr
    const tAut = timeOfLongitude(Math.PI, e, w) * 365.25;
    const diff = tAut - (365.25 - tAut);
    expect(diff).toBeGreaterThan(6.5);
    expect(diff).toBeLessThan(8.5);
  });
});

// By hand, circular orbit: dark while sin δ ≤ −cos φ with sin δ = sin ε · sin λ, so the share of the year is
// (π − 2·asin(cos φ / sin ε)) / 2π. For ε = 30°: 65° → 65.5 days, 75° → 119.4 days.
describe('polar night at 30° tilt (65° → 65.5 days, 75° → 119.4 days)', () => {
  const nightDays = (lat: number) => {
    const [sp, cp] = sc(lat);
    const N = 36525;
    let n = 0;
    for (let k = 0; k < N; k++) {
      const st = seasonState((k + 0.5) / N, 0, 0);
      const sd = Math.sin(30 * DEG) * Math.sin(st.lambda);
      if (halfDayArc(sp, cp, sd, Math.sqrt(1 - sd * sd)) === 0) n++;
    }
    return (n * 365.25) / N;
  };
  test('65° N', () => expect(Math.abs(nightDays(65) - 65.5)).toBeLessThan(1));
  test('75° N', () => expect(Math.abs(nightDays(75) - 119.4)).toBeLessThan(1));
});

describe('Ringschatten', () => {
  const ring: RingGeom = { enabled: true, rIn: 1.4, rOut: 2.2, tNormal: 0.6, slant: false };

  test('kein Schatten, wenn φ und δ dasselbe Vorzeichen haben', () => {
    const [sp, cp] = sc(40);
    const [sd, cd] = sc(20);
    const r = dailyInsolation(sp, cp, sd, cd, S0, ring);
    expect(r.q).toBeCloseTo(r.qFree, 9);
  });

  test('winter at 40° N with the sun at −28°: noon in the shadow, loss between 0 and 1 − T', () => {
    const [sp, cp] = sc(40);
    const [sd, cd] = sc(-28);
    const r = dailyInsolation(sp, cp, sd, cd, S0, ring, 96);
    const loss = 1 - r.q / r.qFree;
    expect(loss).toBeGreaterThan(0.2);
    expect(loss).toBeLessThanOrEqual(0.4 + 1e-9);
  });

  test('Äquator liegt nie im Ringschatten', () => {
    const [sd, cd] = sc(-30);
    const r = dailyInsolation(0, 1, sd, cd, S0, ring);
    expect(r.q).toBeCloseTo(r.qFree, 9);
  });

  test('schräger Lichtweg dunkelt stärker ab als senkrechter', () => {
    const [sp, cp] = sc(40);
    const [sd, cd] = sc(-28);
    const a = dailyInsolation(sp, cp, sd, cd, S0, ring, 96).q;
    const b = dailyInsolation(sp, cp, sd, cd, S0, { ...ring, slant: true }, 96).q;
    expect(b).toBeLessThan(a);
  });

  test('Konvergenz der Tagesintegration (48 gegen 192 Stützstellen < 1 %)', () => {
    const [sp, cp] = sc(45);
    const [sd, cd] = sc(-25);
    const a = dailyInsolation(sp, cp, sd, cd, S0, ring, 24).q;
    const b = dailyInsolation(sp, cp, sd, cd, S0, ring, 96).q;
    expect(Math.abs(a - b) / b).toBeLessThan(0.01);
  });
});
