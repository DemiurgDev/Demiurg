// derive: the map of a world -> the model's SurfaceInput (coupling stage A, docs/ARCHITECTURE.md).
// Contract: pure; the same map always gives the same surface. Land is every cell whose elevation is above the
// sea level (src/world/types.ts); the land fraction per 2° band is area-weighted (src/map/bands.ts). A grid that
// is not 2:1, an elevation of the wrong length or a non-finite sea level is a RangeError.
// Assumptions, shown in the UI (assumptions view, tooltip of the land-mode choice):
//   - A cell below the sea level counts as ocean wherever it lies: an inland basin below sea level (Dead Sea,
//     Caspian depression) is ocean, a lake above sea level is land. No flood fill decides what the sea reaches.
//   - Only the land fraction per latitude band enters the model. Two maps with the same band table give the
//     same climate.
// Not captured: longitude and the shape of continents, elevation (no lapse rate, no snow by altitude), ice
// sheets and land cover, lakes, ocean depth and currents.
import { landFractionByBand, makeGrid } from '../map';
import type { SurfaceInput } from '../model/surface';

/** The part of a world document that the climate reads. */
export interface MapSource {
  width: number;
  height: number;
  /** Elevation in metres, row-major from the north-west corner. */
  elevation: ArrayLike<number>;
  seaLevelM: number;
}

/** Band width of the derived land table: the model's default band width. */
export const SURFACE_BAND_DEG = 2;

/** The surface the model reads from a map: land fraction per 2° band, north to south. */
export function deriveSurface(src: MapSource): SurfaceInput {
  const bands = landFractionByBand(makeGrid(src.width, src.height), src.elevation, src.seaLevelM, SURFACE_BAND_DEG);
  return { bandDeg: SURFACE_BAND_DEG, landFraction: Array.from(bands, (f) => Math.min(1, Math.max(0, f))) };
}
