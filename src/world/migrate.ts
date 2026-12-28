// Migration chain: raw (parsed, not yet validated) world content of an older format version is
// lifted one version at a time to FORMAT_VERSION before validation.
// Contract: pure; a step takes the raw content of version n and returns that of version n + 1;
// steps never drop unknown keys or entries. A file whose minReaderVersion is newer than the reader is
// 'too-new'; a file with a newer formatVersion but a readable minReaderVersion passes through unmigrated
// (the caller opens it read-only, see DecodeResult.newerVersion); one with no path to the current version is 'too-old'.
// Adding format version 2: append the 1 -> 2 step to MIGRATIONS, bump FORMAT_VERSION, commit a
// tests/fixtures/v2-*.world, and keep tests/fixtures/v1-mini.world loading.

import { WorldError } from './errors';
import { FORMAT_VERSION } from './types';

export interface RawWorld {
  manifest: Record<string, unknown>;
  world: Record<string, unknown>;
  entries: Map<string, Uint8Array>;
}

export type MigrationStep = (raw: RawWorld) => RawWorld;

/** MIGRATIONS[n] lifts version n to n + 1. Version 1 is the first format, so the chain is empty. */
export const MIGRATIONS: Readonly<Record<number, MigrationStep>> = {};

/** Runs the chain from `from` to `to`; exported with an explicit chain so the mechanism is testable. */
export function runMigrations(raw: RawWorld, from: number, to: number, steps: Readonly<Record<number, MigrationStep>>): RawWorld {
  let r = raw;
  for (let v = from; v < to; v++) {
    const step = steps[v];
    if (!step) throw new WorldError('too-old', `format version ${from} cannot be migrated: no step from version ${v} to ${v + 1}`);
    r = step(r);
  }
  return r;
}

/**
 * Checks the version fields of a manifest and migrates to FORMAT_VERSION. `minReaderVersion` is the
 * oldest reader the writer allowed: a file that needs a newer reader is refused ('too-new'); a file with a newer
 * formatVersion that this reader may still read is returned unchanged and must be treated as read-only.
 */
export function migrate(raw: RawWorld): RawWorld {
  const v = raw.manifest.formatVersion;
  const min = Object.prototype.hasOwnProperty.call(raw.manifest, 'minReaderVersion') ? raw.manifest.minReaderVersion : v;
  if (!Number.isInteger(v) || (v as number) < 1) throw new WorldError('invalid', `manifest.json: formatVersion must be a positive integer, got ${JSON.stringify(v)}`);
  if (!Number.isInteger(min) || (min as number) < 1) throw new WorldError('invalid', `manifest.json: minReaderVersion must be a positive integer, got ${JSON.stringify(min)}`);
  if ((min as number) > FORMAT_VERSION)
    throw new WorldError('too-new', `this world file has format version ${v as number} (needs a reader for version ${min as number} or newer); this Demiurg reads up to version ${FORMAT_VERSION}. Update Demiurg to open it.`);
  return runMigrations(raw, v as number, FORMAT_VERSION, MIGRATIONS);
}
