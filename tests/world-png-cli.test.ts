// `npm run world -- refine`: the CLI writes the refined world and refuses a wrong call.
// `npm run world -- png`: the CLI writes a PNG that decodes to the grid size and holds the compositor's pixels.
// Runs the real CLI through tsx (~0.3 s).
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { EARTH_RADIUS_M, composeImage, makeGrid, refineWorld } from '../src/map';
import { terrainPalette } from '../src/ui/colors';
import { decodeWorld, encodeWorld } from '../src/world';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const FIXTURE = fileURLToPath(new URL('./fixtures/v1-mini.world', import.meta.url));

/** Minimal PNG reader for 8-bit RGB without interlace and filter type 0 on every row (what scripts/lib/png.ts writes). */
function decodePng(b: Buffer): { width: number; height: number; rgb: Uint8Array } {
  expect([...b.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  let p = 8, width = 0, height = 0;
  const idat: Buffer[] = [];
  while (p < b.length) {
    const len = b.readUInt32BE(p), type = b.toString('latin1', p + 4, p + 8), data = b.subarray(p + 8, p + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      expect([data[8], data[9], data[12]]).toEqual([8, 2, 0]); // 8 bit, RGB, no interlace
    } else if (type === 'IDAT') idat.push(data);
    p += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  expect(raw.length).toBe((3 * width + 1) * height);
  const rgb = new Uint8Array(3 * width * height);
  for (let y = 0; y < height; y++) {
    expect(raw[y * (3 * width + 1)]).toBe(0);
    rgb.set(raw.subarray(y * (3 * width + 1) + 1, (y + 1) * (3 * width + 1)), 3 * width * y);
  }
  return { width, height, rgb };
}

describe('world png CLI', () => {
  it('elevation PNG of the fixture: grid size, compositor pixels', () => {
    const dir = mkdtempSync(join(tmpdir(), 'demiurg-png-'));
    try {
      const out = join(dir, 'fixture.png');
      const r = spawnSync(process.execPath, [join(ROOT, 'node_modules/tsx/dist/cli.mjs'), join(ROOT, 'scripts/world.ts'), 'png', FIXTURE, '--out', out], { encoding: 'utf8', cwd: ROOT });
      expect(r.status, r.stderr + r.stdout).toBe(0);
      expect(r.stdout).toMatch(/72x36, elevation/);
      const png = decodePng(readFileSync(out));
      const { doc } = decodeWorld(new Uint8Array(readFileSync(FIXTURE)));
      expect([png.width, png.height]).toEqual([doc.width, doc.height]);
      const img = composeImage({ grid: makeGrid(doc.width, doc.height), elevation: doc.elevation, seaLevelM: doc.seaLevelM },
        { palette: terrainPalette(), radiusM: doc.params.planet.radiusRE * EARTH_RADIUS_M });
      const want = new Uint8Array(3 * doc.width * doc.height);
      for (let k = 0; k < doc.width * doc.height; k++) want.set(img.data.subarray(4 * k, 4 * k + 3), 3 * k);
      expect(Buffer.from(png.rgb).equals(Buffer.from(want))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('world refine CLI', () => {
  it('writes the bytes of refineWorld; a missing --out, an existing target and a wrong size are usage errors', () => {
    const dir = mkdtempSync(join(tmpdir(), 'demiurg-refine-'));
    const cli = (...a: string[]) => spawnSync(process.execPath, [join(ROOT, 'node_modules/tsx/dist/cli.mjs'), join(ROOT, 'scripts/world.ts'), 'refine', FIXTURE, ...a], { encoding: 'utf8', cwd: ROOT });
    try {
      const out = join(dir, 'fine.world');
      const r = cli('--out', out, '--size', '180');
      expect(r.status, r.stderr + r.stdout).toBe(0);
      expect(r.stdout).toMatch(/72x36 -> 360x180/);
      const { doc } = decodeWorld(new Uint8Array(readFileSync(FIXTURE)));
      expect(doc.seed).toBeUndefined();
      doc.seed = decodeWorld(new Uint8Array(readFileSync(out))).doc.seed; // drawn by the CLI
      expect(doc.seed).toBeTypeOf('number');
      expect(Buffer.from(encodeWorld(refineWorld(doc, 180))).equals(readFileSync(out))).toBe(true);
      expect(cli().status).toBe(2);
      expect(cli('--out', out, '--size', '180').status).toBe(2); // exists, no --force
      expect(cli('--out', join(dir, 'x.world'), '--size', '100').status).toBe(2);
      expect(existsSync(join(dir, 'x.world'))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
