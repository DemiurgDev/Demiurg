// Demo presets: the ring world and the guest-star world are habitable, and a ring that is much darker tips.
import { describe, expect, test } from 'vitest';
import { earthMargin, globalWarmStart, snowballMargin } from '../src/model/margin';
import { MODEL_DEFAULTS } from '../src/model/params';
import { guestPreset, ringPreset } from '../src/presets/demo';

describe('demo presets', () => {
  test('the ring world with a much darker ring (T 0.55, tilt 32°) tips into the snowball', () => {
    const p = ringPreset();
    p.ring.transmission = 0.55;
    p.planet.obliquityDeg = 32;
    expect(globalWarmStart(p)).toBeLessThan(-10);
  });

  const earth = earthMargin(MODEL_DEFAULTS);

  test('Earth: 2–6 % less sunlight to the snowball threshold', () => {
    expect(earth.frozen).toBe(false);
    expect(earth.marginPct).toBeGreaterThan(2);
    expect(earth.marginPct).toBeLessThan(6);
  });

  test('guest-star world: warm and at least as robust as Earth', () => {
    const m = snowballMargin(guestPreset(), 5);
    expect(m.frozen).toBe(false);
    expect(m.warm).toBeGreaterThan(10);
    expect(m.marginPct).toBeGreaterThan(earth.marginPct - 1);
  });

  test('ring world: warm, but closer to the threshold than Earth', () => {
    const m = snowballMargin(ringPreset(), 5);
    expect(m.frozen).toBe(false);
    expect(m.warm).toBeGreaterThan(5);
    expect(m.marginPct).toBeGreaterThan(0.5);
    expect(m.marginPct).toBeLessThan(earth.marginPct);
  });
});
