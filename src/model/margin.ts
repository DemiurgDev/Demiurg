// Abstand zur Schneeball-Schwelle: Um wie viel Prozent darf die Sonne schwächer werden,
// bevor der Warmstart vereist? Ein vollständig vereister Planet bleibt im Modell (wie real)
// immer vereist; aussagekräftig ist daher der Abstand, nicht „zwei Zustände ja/nein“.
import { earthPreset, cloneParams, type Params } from './params';
import { globalMean } from './grid';
import { ClimateSimulation } from './simulation';
import { columnStats } from './stats';
import type { SurfaceInput } from './surface';

/** globales Mittel ab Warmstart; unter −10 °C gilt als Schneeball */
export function globalWarmStart(p: Params, surface?: SurfaceInput): number {
  const s = new ClimateSimulation(p, surface);
  s.run();
  const y = s.year(s.yearOfPhase(p.guest.cyclePhase));
  return globalMean(s.info.grid, columnStats(y.Tz, y.days, y.nb).annual);
}

export const SNOWBALL_C = -10;

export interface Margin {
  /** globales Mittel ab Warmstart */
  warm: number;
  /** schon vereist */
  frozen: boolean;
  /** Prozent weniger Sonnenlicht bis zum Kippen (0, wenn schon vereist) */
  marginPct: number;
}

/** Bisektion über einen Faktor auf die Leuchtkraft der Hauptsonne. `surface`: land from a map (landMode 'map'). */
export function snowballMargin(p: Params, iterations = 7, maxPct = 20, surface?: SurfaceInput): Margin {
  const warm = globalWarmStart(p, surface);
  if (warm < SNOWBALL_C) return { warm, frozen: true, marginPct: 0 };
  let lo = 1 - maxPct / 100; // vereist (angenommen)
  let hi = 1; // warm
  const test = (f: number) => {
    const q = cloneParams(p);
    q.sun.luminosity *= f;
    return globalWarmStart(q, surface) < SNOWBALL_C;
  };
  if (!test(lo)) return { warm, frozen: false, marginPct: maxPct };
  for (let k = 0; k < iterations; k++) {
    const mid = (lo + hi) / 2;
    if (test(mid)) lo = mid;
    else hi = mid;
  }
  return { warm, frozen: false, marginPct: (1 - (lo + hi) / 2) * 100 };
}

/** Dasselbe für die Erde mit denselben Modellparametern (Vergleichsmaßstab). */
export function earthMargin(model: Params['model']): Margin {
  const e = earthPreset();
  e.model = { ...model };
  return snowballMargin(e);
}
