// What the plugin does with a world file, without Obsidian: find the world in the vault's file list, read its
// bytes into a WorldDoc, and paint the globe texture (terrain tint, hillshade, region tint and borders, as the
// Karte tab shows them). Contract: no DOM, no Obsidian API, no writing; every failure is a LoadResult, never a throw.
import { composeImage, displayHeight, makeGrid, planetRadiusM, regionLut, resampleElevation, resampleLayer, type ComposeSource, type RgbaPixels } from '../src/map';
import { GRID, INK, hexToRgb, terrainPalette } from '../src/ui/colors';
import { FORMAT_VERSION, WorldError, decodeWorld, type WorldDoc, type WorldErrorCode } from '../src/world';

/** File extension of a world file. */
export const WORLD_EXT = 'world';
/** Share of a region's colour over the terrain tint (same as the Karte tab). */
export const REGION_TINT = 0.45;

export type LoadResult =
  | { ok: true; doc: WorldDoc; warnings: string[]; newerVersion?: number }
  | { ok: false; code: WorldErrorCode; message: string };

/**
 * The world to show: the configured path when set (with or without a leading slash), else the first `.world` file
 * of the vault in path order (auto-detect). Null when there is none.
 */
export function resolveWorldPath(setting: string, files: readonly { path: string; extension: string }[]): string | null {
  const want = setting.trim().replace(/\\/g, '/').replace(/^(?:\.?\/)+/, '');
  if (want) return want;
  const worlds = files.filter((f) => f.extension === WORLD_EXT).map((f) => f.path).sort();
  return worlds[0] ?? null;
}

/** Decodes world bytes; a newer format that this reader may still read opens with `newerVersion` set (shown only). */
export function loadWorld(bytes: ArrayBuffer | Uint8Array): LoadResult {
  try {
    const r = decodeWorld(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
    return { ok: true, doc: r.doc, warnings: r.warnings, newerVersion: r.newerVersion };
  } catch (e) {
    if (e instanceof WorldError) return { ok: false, code: e.code, message: e.message };
    return { ok: false, code: 'corrupt', message: e instanceof Error ? e.message : String(e) };
  }
}

/** The format version this plugin reads (for the "too new" message). */
export const READER_VERSION = FORMAT_VERSION;

/** The globe texture of a world: terrain with regions, at most maxTextureSize wide (nearest-cell resampling). */
export function worldImage(doc: WorldDoc, maxTextureSize: number): RgbaPixels {
  const grid = makeGrid(doc.width, doc.height);
  const h = displayHeight(doc.height, maxTextureSize);
  const resampled = h < doc.height ? resampleElevation(grid, doc.elevation, h) : null;
  const regions = resampled ? resampleLayer(grid, doc.regionMap, h) : doc.regionMap;
  const src: ComposeSource = resampled
    ? { ...resampled, seaLevelM: doc.seaLevelM, regions }
    : { grid, elevation: doc.elevation, seaLevelM: doc.seaLevelM, regions };
  return composeImage(src, {
    palette: terrainPalette(),
    radiusM: planetRadiusM(doc.params.planet.radiusRE),
    regions: { lut: regionLut(doc.regions), tint: REGION_TINT, border: hexToRgb(INK), borderLight: hexToRgb(GRID) },
  });
}
