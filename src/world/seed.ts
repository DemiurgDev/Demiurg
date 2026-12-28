// The world seed (world.json key `seed`) and the random numbers derived from it.
// Contract: streamSeed is pure and pinned by a test: its values may never change, because later modules make
// their content from them. drawSeed is the one function of src/world that is not deterministic; the container
// never calls it (equal docs encode to equal bytes), only the callers that create or save a world do.
import { fnv1a64 } from './hash';

/** Largest world seed; the smallest is 0. */
export const SEED_MAX = 999_999_999;

export const isSeed = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= SEED_MAX;

/** A seed for a world that has none. */
export function drawSeed(): number {
  return Math.floor(Math.random() * (SEED_MAX + 1));
}

/**
 * The only source of random numbers for modules that generate content: a 32-bit unsigned number that depends on
 * nothing but the four arguments. Never draw several entities or ticks from one sequential stream: then adding a
 * module would change the numbers of the others. `entity` 1 and '1' are two entities.
 */
export function streamSeed(seed: number, module: string, entity: string | number, tick: number): number {
  const d = fnv1a64(JSON.stringify([seed, module, entity, tick]));
  // FNV mixes its last bytes (the tick) badly: fold to 32 bits and finish as MurmurHash3 does
  let h = parseInt(d.slice(0, 8), 16) ^ parseInt(d.slice(8), 16);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}
