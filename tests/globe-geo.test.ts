// src/globe/geo.ts: frame convention, analytic ray-sphere pick, camera clamp, fly path.
import { describe, expect, it } from 'vitest';
import { angleDeg, clampCameraLat, fitDistance, narrowFov, flyPath, latLonToVec, raySphere, vecToLatLon } from '../src/globe/geo';
import { latLonToVector } from '../src/map/grid';

describe('globe geo', () => {
  it('z-up frame: lon 0 is +x, lon 90 E is +y, north is +z; grid y-up frame is (x, z, -y)', () => {
    const near = (v: number[], w: number[]) => v.forEach((x, k) => expect(x).toBeCloseTo(w[k], 12));
    near(latLonToVec(0, 0), [1, 0, 0]);
    near(latLonToVec(0, 90), [0, 1, 0]);
    near(latLonToVec(90, 0), [0, 0, 1]);
    for (const [la, lo] of [[48, 11], [-33, -70], [10, 179]]) {
      const g = latLonToVec(la, lo), m = latLonToVector(la, lo);
      near([g[0], g[2], -g[1]], m);
    }
  });

  it('lat/lon round trip, lon in (-180, 180]', () => {
    for (const [la, lo] of [[48, 11], [-89.5, 179.9], [0, -179], [12, 180]]) {
      const p = vecToLatLon(latLonToVec(la, lo));
      expect(angleDeg(p.latDeg, p.lonDeg, la, lo)).toBeLessThan(1e-9);
      expect(p.lonDeg).toBeGreaterThan(-180);
      expect(p.lonDeg).toBeLessThanOrEqual(180);
    }
  });

  it('a ray from outside towards the centre hits the near surface point', () => {
    const o = latLonToVec(48, 11).map((x) => x * 4) as [number, number, number];
    const hit = raySphere(o, [-o[0], -o[1], -o[2]])!;
    const p = vecToLatLon(hit);
    expect(angleDeg(p.latDeg, p.lonDeg, 48, 11)).toBeLessThan(1e-9);
    expect(Math.hypot(...hit)).toBeCloseTo(1, 12);
  });

  it('misses return null: ray passing by, ray pointing away', () => {
    expect(raySphere([0, -4, 0], [0, 0, 1])).toBeNull();
    expect(raySphere([0, -4, 1.01], [0, 1, 0])).toBeNull();
    expect(raySphere([0, -4, 0], [0, -1, 0])).toBeNull();
    expect(raySphere([0, -4, 0], [0, 0, 0])).toBeNull();
    // grazing ray at height 0.99 still hits
    expect(raySphere([0, -4, 0.99], [0, 1, 0])).not.toBeNull();
  });

  it('camera latitude is clamped to ±85°', () => {
    expect(clampCameraLat(89)).toBe(85);
    expect(clampCameraLat(-90)).toBe(-85);
    expect(clampCameraLat(48)).toBe(48);
  });

  it('fly path: exact ends, short way round in longitude, never beyond the end latitudes (no pole crossing)', () => {
    const cases: [number, number, number, number][] = [[0, 0, 0, 180], [80, 0, 80, 180], [-80, 10, -80, -170], [85, 170, -85, -170], [0, 0, 48, 11]];
    for (const [a, b, c, d] of cases) {
      const s0 = flyPath(a, b, c, d, 0), s1 = flyPath(a, b, c, d, 1);
      expect(angleDeg(s0[0], s0[1], a, b)).toBeLessThan(1e-9);
      expect(angleDeg(s1[0], s1[1], c, d)).toBeLessThan(1e-9);
      let lonStep = 0;
      for (let k = 0; k <= 100; k++) {
        const [la, lo] = flyPath(a, b, c, d, k / 100);
        expect(Math.abs(la)).toBeLessThanOrEqual(Math.max(Math.abs(a), Math.abs(c)) + 1e-9);
        if (k) lonStep = Math.max(lonStep, Math.abs(lo - flyPath(a, b, c, d, (k - 1) / 100)[1]));
      }
      expect(lonStep * 100).toBeLessThanOrEqual(180 + 1e-9);
    }
    // 170 E to 170 W goes east across the date line (20°), not west (340°)
    expect(flyPath(0, 170, 0, -170, 1)[1]).toBeCloseTo(190, 9);
  });
});

describe('fitDistance (flyToRegion)', () => {
  it('shows a cap of radius ρ at the given share of the field of view', () => {
    for (const rho of [2, 10, 30, 60]) {
      const d = fitDistance(rho, 35, 0.6), r = (rho * Math.PI) / 180;
      // angle at the camera between the sub-point and the cap's rim
      const a = Math.atan2(Math.sin(r), d - Math.cos(r));
      expect(a).toBeCloseTo((0.6 * 35 * Math.PI) / 360, 12);
    }
    expect(fitDistance(120, 35)).toBe(fitDistance(80, 35));
  });

  it('a canvas narrower than high uses its horizontal field of view; a wide one keeps the vertical', () => {
    for (const aspect of [1, 1.6, 4]) expect(narrowFov(35, aspect)).toBe(35);
    const f = narrowFov(35, 300 / 760);
    expect(f).toBeCloseTo(14.2, 1); // the Obsidian side leaf
    expect(Math.tan((f * Math.PI) / 360) / Math.tan((35 * Math.PI) / 360)).toBeCloseTo(300 / 760, 12);
    expect(fitDistance(80, f)).toBeLessThan(20); // even the widest region stays within the controls' maxDistance there
  });
});
