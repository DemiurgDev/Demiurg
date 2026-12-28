// RowSweep (src/three/sweep.ts): every row is redrawn after the last restart, within the budget per frame.
import { describe, expect, it } from 'vitest';
import { RowSweep } from '../src/three/sweep';

/** A fake clock on which one drawn row costs `cost` ms, and a frame queue that is run by hand. */
function rig(cost: number) {
  let now = 0, id = 0;
  const queue = new Map<number, () => void>(), drawn: [number, number, number][] = [];
  const st = { value: 0, done: 0, rows: [] as number[] };
  const sweep = new RowSweep((a, b) => {
    drawn.push([a, b, st.value]);
    for (let j = a; j < b; j++) st.rows[j] = st.value;
    now += (b - a) * cost;
  }, () => st.done++, { budgetMs: 10, chunk: 16, now: () => now, raf: (f) => (queue.set(++id, f), id), caf: (k) => void queue.delete(k) });
  const frame = () => { const t = now, fs = [...queue.values()]; queue.clear(); fs.forEach((f) => f()); return now - t; };
  return { sweep, st, drawn, frame, queue };
}

describe('RowSweep', () => {
  it('finishes a small image at once', () => {
    const r = rig(0.01);
    r.sweep.restart(90);
    expect([r.st.done, r.queue.size, r.sweep.busy, r.st.rows.length]).toEqual([1, 0, false, 90]);
  });

  it('spreads a large one over frames, each within the budget plus one chunk, and covers every row once', () => {
    const r = rig(0.03);
    r.sweep.restart(1440);
    let frames = 0;
    while (r.queue.size) { expect(r.frame()).toBeLessThanOrEqual(10 + 16 * 0.03 + 1e-9); frames++; }
    expect(frames).toBeGreaterThan(2);
    expect(r.st.done).toBe(1);
    expect(r.drawn.reduce((n, [a, b]) => n + b - a, 0)).toBe(1440);
  });

  it('a value that changes every frame: rows keep being redrawn in turn, and all end at the last value', () => {
    const r = rig(0.03);
    for (let k = 1; k <= 12; k++) {
      r.st.value = k;
      r.sweep.restart(1440);
      expect(r.queue.size).toBe(1);
      expect(r.frame()).toBeLessThanOrEqual(10 + 16 * 0.03 + 1e-9);
    }
    expect(Math.min(...r.st.rows)).toBeGreaterThan(5); // no row is starved during the drag
    while (r.queue.size) r.frame();
    expect(new Set(r.st.rows)).toEqual(new Set([12]));
    expect(r.st.done).toBe(1);
  });

  it('cancel drops the rest; a restart with another row count begins at the top', () => {
    const r = rig(0.03);
    r.sweep.restart(1440);
    r.sweep.cancel();
    expect([r.queue.size, r.sweep.busy, r.st.done]).toEqual([0, false, 0]);
    r.drawn.length = 0;
    r.sweep.restart(720);
    expect(r.drawn[0][0]).toBe(0);
  });
});
