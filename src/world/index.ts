// src/world: the world document and its `.world` container (format version 1).
// Contract: pure (no DOM, no three.js, no store; imports only the pure directories and fflate).
// decodeWorld turns bytes into a WorldDoc or throws a WorldError with a stable code; encodeWorld
// writes deterministic bytes and keeps whatever the reader did not understand. Migrations of older
// format versions run inside decodeWorld (migrate.ts). Agents never read `.world` files directly:
// `npm run -s world -- inspect <file>`.
export * from './types';
export { checkpointProblem, worldCheckpointsProblem, type CheckpointProblem, type WorldCheckpoints } from './checkpoints';
export { WorldError, type WorldErrorCode } from './errors';
export { decodeWorld, encodeWorld, checkWorld, createWorld, worldInputHash, worldMapHash, regionProblems, type CreateWorldOptions } from './container';
export { SEED_MAX, drawSeed, streamSeed } from './seed';
export { normalizeParams, modelDeviations, PARAM_ENUMS } from './params';
export { migrate, runMigrations, MIGRATIONS, type RawWorld, type MigrationStep } from './migrate';
export { fnv1a64, Fnv64, crc32 } from './hash';
export { encodeRowDelta, decodeRowDeltaI16, decodeRowDeltaU16 } from './codec';
export { readZipDirectory, extractZipEntry, type ZipEntryInfo } from './zip';
