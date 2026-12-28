// Ambient globals of the pure core (src/model, src/world, src/map, src/climate2d).
// tsconfig.core.json compiles those directories with lib ES2022 only: no DOM, no Node types.
// `performance` is the one host global they may use; anything added here is a decision.
declare const performance: { now(): number };
