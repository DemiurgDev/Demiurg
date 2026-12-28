// The cell size of a map grid as text for the user (document bar, Karte view, "Neu", "Raster verfeinern").
// Contract: formatting only; sizes come from src/map/grid.ts. A cell's width in km is that at the equator.
import { fmtNum } from '../i18n/format';
import { cellKm, planetRadiusM } from '../map';

/** Degrees per cell of a grid of `height` rows, with as many decimals as it needs (at most 3): "0,25", "0,125". */
export function cellDegText(height: number): string {
  const d = 180 / height;
  let n = 1;
  while (n < 3 && Math.abs(d * 10 ** n - Math.round(d * 10 ** n)) > 1e-9) n++;
  return fmtNum(d, n);
}

/** Km per cell on a planet of `radiusRE` Earth radii: "28", "14", "3,5". */
export function cellKmText(height: number, radiusRE: number): string {
  const km = cellKm(height, planetRadiusM(radiusRE));
  return fmtNum(km, km < 10 ? 1 : 0);
}
