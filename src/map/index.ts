// src/map: the map grid, brush, undo, band aggregation, compositor, regions, refinement and random terrain.
// Contract: pure (no DOM, no three.js, no store); imports only the pure directories.
export * from './grid';
export * from './brush';
export * from './undo';
export * from './bands';
export * from './compose';
export * from './regions';
export * from './resample';
export { NOISE_GENERATOR, elevationForOcean, noiseRows, randomElevation } from './noise';
