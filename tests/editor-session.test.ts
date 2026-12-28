// Edit session (src/editor/session.ts): painted area against the spherical-cap and strip areas, dirty rows,
// undo/redo of strokes and sea level by world input hash. Grid 1440 × 720, the app's start world.
import { describe, expect, it } from 'vitest';
import { EditSession, sessionFor } from '../src/editor/session';
import { arcDeg, makeGrid, oceanShare } from '../src/map';
import { createWorld, worldInputHash } from '../src/world';

const D2R = Math.PI / 180;
const world = () => createWorld({ height: 720 });
const land = (s: EditSession) => 1 - oceanShare(s.grid, s.doc.elevation, s.doc.seaLevelM);
/** Area share of the set within ρ of a great-circle arc of length L (both degrees): strip plus one cap. */
const stripShare = (rhoDeg: number, lenDeg: number) => (2 * lenDeg * D2R * Math.sin(rhoDeg * D2R) + 2 * Math.PI * (1 - Math.cos(rhoDeg * D2R))) / (4 * Math.PI);

describe('EditSession', () => {
  it('converts km to degrees on the planet', () => {
    const s = new EditSession(world());
    expect(s.radiusDeg((Math.PI * 6371) / 180)).toBeCloseTo(1, 9); // Earth radius, default params radiusRE 1
  });

  it('one land dab adds the cap area within 5 %', () => {
    const s = new EditSession(world());
    const set = { tool: 'land' as const, radiusKm: 1000, strength: 1 };
    s.beginStroke(set);
    s.strokeTo(20, 30);
    expect(s.endStroke()).toBe(true);
    const rho = s.radiusDeg(1000);
    expect(land(s) / ((1 - Math.cos(rho * D2R)) / 2)).toBeGreaterThan(0.95);
    expect(land(s) / ((1 - Math.cos(rho * D2R)) / 2)).toBeLessThan(1.05);
  });

  it('a land stroke along a great circle adds the strip area within 5 %', () => {
    const s = new EditSession(world());
    s.beginStroke({ tool: 'land', radiusKm: 800, strength: 1 });
    const pts: [number, number][] = [];
    for (let k = 0; k <= 40; k++) pts.push([0, -40 + 2 * k]);
    for (const p of pts) s.strokeTo(p[0], p[1]);
    s.endStroke();
    const len = pts.slice(1).reduce((a, p, k) => a + arcDeg(pts[k], p), 0);
    const r = land(s) / stripShare(s.radiusDeg(800), len);
    expect(r).toBeGreaterThan(0.95);
    expect(r).toBeLessThan(1.05);
  });

  it('strokeTo reports every row it changed', () => {
    const s = new EditSession(world());
    const g = makeGrid(s.doc.width, s.doc.height);
    s.beginStroke({ tool: 'raise', radiusKm: 400, strength: 1 });
    for (const p of [[60, 10], [70, 40], [85, 100]] as const) {
      const before = s.doc.elevation.slice();
      const rows = s.strokeTo(p[0], p[1]);
      for (let j = 0; j < g.height; j++) {
        let diff = false;
        for (let i = 0; i < g.width && !diff; i++) diff = before[j * g.width + i] !== s.doc.elevation[j * g.width + i];
        if (diff) expect(rows && j >= rows[0] && j < rows[1], `row ${j}`).toBe(true);
      }
    }
    s.endStroke();
  });

  it('undo restores the map hash, redo the edited one', () => {
    const doc = world();
    const s = sessionFor(doc);
    expect(sessionFor(doc)).toBe(s);
    const h0 = worldInputHash(doc);
    s.beginStroke({ tool: 'land', radiusKm: 500, strength: 1 });
    s.strokeTo(10, 10);
    s.strokeTo(15, 25);
    s.endStroke();
    const h1 = worldInputHash(doc);
    expect(h1).not.toBe(h0);
    expect(s.undoStep()).toBe(true);
    expect(worldInputHash(doc)).toBe(h0);
    expect(s.redoStep()).toBe(true);
    expect(worldInputHash(doc)).toBe(h1);
  });

  it('a sea-level drag is one undo step, mixed with strokes', () => {
    const doc = world();
    const s = new EditSession(doc);
    const h0 = worldInputHash(doc);
    s.beginStroke({ tool: 'land', radiusKm: 500, strength: 1 });
    s.strokeTo(-30, 120);
    s.endStroke();
    const h1 = worldInputHash(doc);
    for (const m of [10, 40, 75.4]) s.setSeaLevel(m);
    s.commitSeaLevel();
    expect(doc.seaLevelM).toBe(75);
    expect(s.undo.undoCount).toBe(2);
    const h2 = worldInputHash(doc);
    s.undoStep();
    expect(doc.seaLevelM).toBe(0);
    expect(worldInputHash(doc)).toBe(h1);
    s.undoStep();
    expect(worldInputHash(doc)).toBe(h0);
    s.redoStep();
    s.redoStep();
    expect(worldInputHash(doc)).toBe(h2);
    expect(s.setSeaLevel(75)).toBe(false); // no change, no step
    expect(s.undo.inStep).toBe(false);
  });

  it('smoothing a flat ocean changes nothing and pushes no step', () => {
    const s = new EditSession(world());
    s.beginStroke({ tool: 'smooth', radiusKm: 300, strength: 1 });
    expect(s.strokeTo(0, 0)).toBeNull();
    expect(s.endStroke()).toBe(false);
  });
});
