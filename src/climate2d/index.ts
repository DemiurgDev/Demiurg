// src/climate2d: what connects the map and the climate model.
// - derive: map -> the model's SurfaceInput, the land fraction per band (coupling stage A, changes the climate).
// - fetch, downscale, cache: the model's band columns -> fields per map cell (coupling stage B, diagnostic only):
//   continentality weight, monthly temperature, thermal zone, sea ice, and the cache entry that stores them.
// - march, moisture, dryzone: a moisture index per land cell from winds, coasts and mountains, and the climate zone with
//   steppe and desert (experimental, diagnostic only).
// Contract: pure (no DOM, no three.js, no store; imports only the pure directories). Nothing here runs the
// model; the caller passes the derived input to it. Every derived layer states in its header what it does not
// capture.
export * from './derive';
export * from './fetch';
export * from './downscale';
export * from './stations';
export * from './cache';
export * from './render';
export * from './march';
export * from './moisture';
export * from './dryzone';
