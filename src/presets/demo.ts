// Demo presets: three invented worlds that show the ring, the guest stars and the moons.
// Contract: pure data builders on top of src/model/params.ts; no DOM, no store. The Earth
// preset (the calibration reference) stays in the model next to MODEL_DEFAULTS, which also
// holds the values of every switched-off feature.
import { earthPreset, type Params } from '../model/params';

/** What the store appends to the name of a preset world once a parameter is changed (stored in the world file). */
export const CHANGED_SUFFIX = ' (geändert)';

/** Stable names of the preset buttons (the test hook data-preset), whatever the UI language. */
export const PRESET_KEYS = { earth: 'Erde (Eichung)', ring: 'Ringwelt', guest: 'Gaststerne', sky: 'Voller Himmel' } as const;

/** The base of the demo worlds: Earth's star, distance and day, one large moon, land spread evenly. */
function demoBase(name: string, obliquityDeg: number, oceanFraction: number): Params {
  const p = earthPreset();
  p.name = name;
  p.planet.obliquityDeg = obliquityDeg;
  p.planet.landMode = 'uniform';
  p.planet.oceanFraction = oceanFraction;
  return p;
}

export function ringPreset(): Params {
  const p = demoBase('Ringwelt', 20, 0.65);
  p.ring.enabled = true;
  p.ring.transmission = 0.88;
  return p;
}

export function guestPreset(): Params {
  const p = demoBase('Gaststerne', 28, 0.6);
  p.guest.enabled = true;
  return p;
}

/** Everything at once: ring, guest stars and all three moons. */
export function skyPreset(): Params {
  const p = demoBase('Voller Himmel', 30, 0.75);
  p.guest.enabled = true;
  p.ring.enabled = true;
  p.ring.transmission = 0.9;
  p.sun.luminosity = 1.02;
  p.moons.fallEnabled = true;
  p.moons.resonanceEnabled = true;
  return p;
}
