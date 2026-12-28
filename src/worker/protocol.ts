// Nachrichten zwischen Oberfläche und Klima-Worker.
// `surface` (optional): the land fraction derived from the map (src/climate2d). The model reads it only when
// params.planet.landMode is 'map' and then needs it; 'stabilitymap' carries it in options.surface.
import type { CheckpointConfig, ClimateResult } from '../model/analysis';
import type { Params } from '../model/params';
import type { RingScanOptions, RingScanResult } from '../model/ringscan';
import type { Margin } from '../model/margin';
import type { StabilityMap, StabilityOptions } from '../model/stability';
import type { SurfaceInput } from '../model/surface';

export type WorkerRequest =
  | { type: 'run'; id: number; params: Params; surface?: SurfaceInput; checkpoints: CheckpointConfig; ringLightThresholdLux: number }
  | { type: 'year'; id: number; cyclePhase: number; checkpoints: CheckpointConfig; ringLightThresholdLux: number }
  | { type: 'stability'; id: number; params: Params; surface?: SurfaceInput }
  | { type: 'ringscan'; id: number; options: RingScanOptions }
  | { type: 'stabilitymap'; id: number; params: Params; options: StabilityOptions };

export type WorkerResponse =
  | { type: 'result'; id: number; result: ClimateResult; ms: number }
  | { type: 'stability'; id: number; margin: Margin; earth: Margin; ms: number }
  | { type: 'ringscan'; id: number; result: RingScanResult; ms: number }
  | { type: 'stabilitymap-progress'; id: number; done: number; total: number }
  | { type: 'stabilitymap'; id: number; map: StabilityMap; ms: number }
  | { type: 'error'; id: number; message: string };
