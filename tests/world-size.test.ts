// File size of full-resolution (1440x720) worlds: the row-delta codec plus deflate must keep an
// all-ocean world tiny and a detailed one well under the budget. Sizes are printed (the check's reporter
// hides them): npx vitest run tests/world-size.test.ts --silent=false --reporter=verbose
import { describe, expect, it } from 'vitest';
import { createWorld, decodeWorld, encodeWorld } from '../src/world';
import { noiseTerrain, voronoiRegions } from '../scripts/lib/terrain';

const kb = (n: number) => `${(n / 1024).toFixed(1)} kB`;

describe('world file size at 1440x720', () => {
  it('an all-ocean world is under 20 kB', () => {
    const bytes = encodeWorld(createWorld({ height: 720 }));
    console.log(`all-ocean 1440x720: ${kb(bytes.length)}`);
    expect(bytes.length).toBeLessThan(20 * 1024);
  });

  it('a noise world is under 4 MB and round-trips', () => {
    const doc = createWorld({ height: 720 });
    noiseTerrain(doc, 3);
    voronoiRegions(doc, 40, 3);
    const fractal = encodeWorld(doc);
    // worst case for elevation: white noise over the full Int16 range, regions kept
    let s = 12345;
    for (let k = 0; k < doc.elevation.length; k++) {
      s = (Math.imul(s, 1103515245) + 12345) >>> 0;
      doc.elevation[k] = (s >>> 16) - 32768;
    }
    const white = encodeWorld(doc);
    console.log(`noise 1440x720: fractal terrain + 40 regions ${kb(fractal.length)}, white-noise elevation ${kb(white.length)}`);
    expect(fractal.length).toBeLessThan(4 * 1024 * 1024);
    expect(white.length).toBeLessThan(4 * 1024 * 1024);
    expect(decodeWorld(white).doc.elevation).toEqual(doc.elevation);
  });
});
