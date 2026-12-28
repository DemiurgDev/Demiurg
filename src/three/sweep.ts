// RowSweep: redraws all rows of an image a slice per animation frame, so that a whole-map change on a fine grid
// (sea level, undo) never holds a frame for longer than the budget.
// Contract: restart(rows) says that every row is out of date. The first slice is drawn at once, the rest in the next
// frames, until `rows` rows were drawn since the last restart; a restart under way goes on from the current row, so
// during a slider drag every row is redrawn in turn, each with the values of its moment. `draw(a, b)` redraws rows
// [a, b) from the live data; `done` runs once when all rows are up to date. cancel() drops the rest (the image was
// rebuilt or is gone). A slice is at least one chunk. Small images finish in the first slice.

export interface SweepOptions {
  /** Drawing time per frame, ms. */
  budgetMs?: number;
  /** Rows per draw call. */
  chunk?: number;
  now?: () => number;
  raf?: (f: () => void) => number;
  caf?: (id: number) => void;
}

/** Drawing time per frame: leaves room in a 33 ms frame for the statistics, the texture upload and the rendering. */
export const SWEEP_BUDGET_MS = 10;

export class RowSweep {
  private rows = 0;
  private at = 0;
  private left = 0;
  private id: number | null = null;
  private readonly o: Required<SweepOptions>;

  constructor(private readonly draw: (a: number, b: number) => void, private readonly done: () => void, o: SweepOptions = {}) {
    this.o = {
      budgetMs: SWEEP_BUDGET_MS, chunk: 16, now: () => performance.now(), raf: (f) => requestAnimationFrame(f), caf: (id) => cancelAnimationFrame(id), ...o,
    };
  }

  /** Rows are still waiting to be redrawn. */
  get busy(): boolean {
    return this.left > 0;
  }

  restart(rows: number): void {
    if (rows !== this.rows) this.at = 0;
    this.rows = this.left = rows;
    if (this.id === null) this.slice();
  }

  cancel(): void {
    if (this.id !== null) this.o.caf(this.id);
    this.id = null;
    this.left = this.at = 0;
  }

  private slice(): void {
    this.id = null;
    const end = this.o.now() + this.o.budgetMs;
    while (this.left > 0) {
      const b = Math.min(this.rows, this.at + Math.min(this.o.chunk, this.left));
      this.draw(this.at, b);
      this.left -= b - this.at;
      this.at = b === this.rows ? 0 : b;
      if (this.o.now() >= end) break;
    }
    if (this.left > 0) this.id = this.o.raf(() => this.slice());
    else this.done();
  }
}
