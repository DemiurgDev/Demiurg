// stations: the downscaled temperature at a point given by latitude, longitude and height, for comparing the
// fields with weather stations (CALIBRATION.md, "2D temperature").
// Contract: pure. The value is the sea-level-reduced temperature of the map cell that holds the point, lowered
// by the lapse rate to the station's own height (not the cell's mean height: a 0.25° cell around a mountain
// city can be several hundred metres off). When that cell is sea on the map (a harbour city on a coarse grid),
// the nearest land cell by great-circle distance within SEARCH_DEG is used, and `movedKm` says how far it is.
// Not captured: anything below the cell size (urban heat, valleys, lake and sea breezes).
import { cellAt, colLon, rowLat } from '../map';
import { LAPSE_K_PER_KM, cellTemperature, type Downscale } from './downscale';

/** How far around a sea cell a land cell is looked for, degrees. */
export const SEARCH_DEG = 2;

export interface StationPoint {
  lat: number;
  lon: number;
  elevM: number;
}

export interface StationCell {
  /** Cell index on the map, or -1 when no land cell lies within SEARCH_DEG. */
  index: number;
  /** Distance from the point to the centre of the cell used, km on a sphere of `radiusKm`; 0 for the point's own cell. */
  movedKm: number;
  /** Continentality weight and height above sea level of that cell. */
  w: number;
  cellElevM: number;
}

const RAD = Math.PI / 180;

function arc(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const a = Math.sin(((lat2 - lat1) * RAD) / 2) ** 2 + Math.cos(lat1 * RAD) * Math.cos(lat2 * RAD) * Math.sin(((lon2 - lon1) * RAD) / 2) ** 2;
  return 2 * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** The land cell that stands for a station. */
export function stationCell(d: Downscale, p: StationPoint, radiusKm: number): StationCell {
  const g = d.grid;
  const { elevation, seaLevelM } = d.src;
  const isLand = (k: number): boolean => elevation[k] > seaLevelM;
  const at = cellAt(g, p.lat, p.lon);
  const describe = (index: number, movedKm: number): StationCell => ({ index, movedKm, w: d.w[index], cellElevM: elevation[index] - seaLevelM });
  if (isLand(at.index)) return describe(at.index, 0);
  const cell = 180 / g.height;
  const rj = Math.ceil(SEARCH_DEG / cell);
  let best = -1;
  let bestArc = Infinity;
  for (let j = Math.max(0, at.j - rj); j <= Math.min(g.height - 1, at.j + rj); j++) {
    const lat = rowLat(g, j);
    const ri = Math.min(g.width >> 1, Math.ceil(SEARCH_DEG / (cell * Math.max(0.05, Math.cos(lat * RAD)))));
    for (let di = -ri; di <= ri; di++) {
      const i = (((at.i + di) % g.width) + g.width) % g.width;
      const k = j * g.width + i;
      if (!isLand(k)) continue;
      const a = arc(p.lat, p.lon, lat, colLon(g, i));
      if (a < bestArc) {
        bestArc = a;
        best = k;
      }
    }
  }
  if (best < 0 || bestArc > SEARCH_DEG * RAD) return { index: -1, movedKm: NaN, w: NaN, cellElevM: NaN };
  return describe(best, bestArc * radiusKm);
}

/**
 * Temperature at the station's height in one period, °C; NaN when `cell.index` is -1. `elevM` is the station's
 * elevation on the map's datum (like the map's elevations); its height counts from the map's sea level.
 */
export function stationTemperature(d: Downscale, month: number, cell: StationCell, elevM: number): number {
  if (cell.index < 0) return NaN;
  return cellTemperature(d, month, cell.index, true) - (LAPSE_K_PER_KM / 1000) * Math.max(0, elevM - d.src.seaLevelM);
}
