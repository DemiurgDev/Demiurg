// The world document: the one source of truth that a `.world` file holds.
// Contract: plain data (typed arrays for rasters); the grid conventions are those of src/map/grid.ts
// (row 0 north, width = 2 * height). Land is elevation above seaLevelM; there is no land mask.

import type { Params } from '../model/params';
import type { WorldCheckpoints } from './checkpoints';

export const WORLD_FORMAT = 'demiurg-world';
/** The format version this code writes and the newest it reads. */
export const FORMAT_VERSION = 1;

/** Fixed entry names of format version 1. */
export const ENTRY = {
  manifest: 'manifest.json',
  world: 'world.json',
  elevation: 'layers/elevation.i16',
  regions: 'layers/regions.u16',
  cache: 'cache/climate.json',
} as const;

/** A country or other area: `index` is the value in the regions raster, `id` a stable slug. */
export interface Region {
  /** Raster value, 1..65535 (0 means "no region"). */
  index: number;
  /** Stable slug for note links; never reused. */
  id: string;
  name: string;
  /** `#rrggbb` */
  color: string;
  kind?: string;
}

/**
 * How a random world was made: with the world's `seed`, everything needed to make it again. It describes the start,
 * not the map as it is now. Other generators may need other keys; the container keeps the object as it is.
 */
export interface WorldGenerator {
  name: string;
  version: number;
  /** Wanted ocean share, 0..1. */
  oceanTarget?: number;
  /** The grid it was made on; the world may have been refined since. */
  grid?: { width: number; height: number };
}

/** What the reader found but does not understand; written back unchanged on save. */
export interface WorldUnknown {
  /** The whole manifest.json as read; known fields are written over it on save. */
  manifest: Record<string, unknown>;
  /** The whole world.json as read; known fields are written over it on save, so unknown keys at any depth survive. */
  world: Record<string, unknown>;
  /** Each region object as read, by id; the region's known fields are written over it on save. */
  regions: Record<string, Record<string, unknown>>;
  /** Entries other than the fixed ones, in file order. */
  entries: Map<string, Uint8Array>;
}

export interface WorldDoc {
  width: number;
  height: number;
  params: Params;
  /** Sea level in metres; a cell is land when its elevation is above it. */
  seaLevelM: number;
  regions: Region[];
  /**
   * Ids of deleted regions: never handed out again, so a note link to a deleted country does not silently point
   * at a new one. world.json key `retiredRegionIds`, written only when not empty (owner decision 2026-12-21).
   */
  retiredRegionIds?: string[];
  /**
   * A checkpoint set of this world (tab Prüfpunkte); missing: config/pruefpunkte.json. world.json key
   * `checkpoints`, written only when set (owner decision 2026-12-28).
   */
  checkpoints?: WorldCheckpoints;
  /**
   * World seed, 0..SEED_MAX (seed.ts). Missing only in a world from a file without one, until its next save. Not a
   * model input. world.json key `seed` (owner decision 2026-12-28).
   */
  seed?: number;
  /** Set when the map came from a generator; needs `seed`. world.json key `generator`. */
  generator?: WorldGenerator;
  /** Elevation in metres, Int16, row-major from the north-west corner. */
  elevation: Int16Array;
  /** Region index per cell (0 = none). */
  regionMap: Uint16Array;
  /** Derived climate cache (band tables, input hash, model version); opaque here, may be dropped any time. */
  cache?: Record<string, unknown>;
  unknown: WorldUnknown;
}

export interface DecodeResult {
  doc: WorldDoc;
  /** Things the reader repaired or ignored (invalid parameter values, unknown region indices, ...). */
  warnings: string[];
  /** Parameters the file does not have (written before they existed), set to today's defaults. */
  filled: string[];
  /**
   * Set when the file was written by a newer format version that this reader may still read (its
   * minReaderVersion allows it): the version it declares. Such a world must be opened read-only; saving it
   * would drop what this version does not know.
   */
  newerVersion?: number;
}
