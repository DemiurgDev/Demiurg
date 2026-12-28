// Builds tests/fixtures/earth.world, the Earth test world of the map -> climate coupling, from ETOPO 2022.
//   npm run -s fixture:earth              build from the raw grid in .cache/etopo/ (fails when it is missing)
//   npm run -s fixture:earth -- --fetch   download the raw grid first when it is missing (4.2 MB, NOAA only)
//   npm run -s fixture:earth -- --check   build in memory and compare with the committed fixture (exit 1 if not equal)
// Source: NOAA NCEI ETOPO 2022, 60 arc-second, ice surface, through the ERDDAP server of NOAA PIFSC OceanWatch,
// thinned on the server to every 15th point from index 7 in both directions: one 60" sample at the centre of each
// 0.25° cell of the 1440 × 720 world grid. A point sample keeps the land fraction unbiased (a block mean of
// elevation would not). The download needs the owner's approval (AGENTS.md rule 5; given for this subset on
// 2026-12-20, docs/milestones/M10.md); the raw file stays in .cache/ (git-ignored), only the fixture and
// tests/fixtures/earth.world.md (citation) are committed.
// Contract: the fixture's bytes depend only on the raw grid and this script (encodeWorld is deterministic).
// World: the Earth preset with planet.landMode 'map', sea level 0 m. Elevation is rounded to whole metres and
// the sign of the source is kept (a cell is land exactly when ETOPO is above 0 m). "Ice surface" makes the
// Antarctic and Greenland ice sheets land; water surfaces below sea level (Caspian Sea) are ocean, lakes above
// it are land.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deriveSurface } from '../src/climate2d';
import { earthPreset } from '../src/model/params';
import { surfaceLandShare } from '../src/model/surface';
import { createWorld, decodeWorld, encodeWorld, fnv1a64, worldInputHash } from '../src/world';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const W = 1440, H = 720, STRIDE = 15, FIRST = 7;
export const ETOPO_URL =
  `https://oceanwatch.pifsc.noaa.gov/erddap/griddap/ETOPO_2022_v1_60s.dods?z%5B${FIRST}:${STRIDE}:${FIRST + STRIDE * (H - 1)}%5D%5B${FIRST}:${STRIDE}:${FIRST + STRIDE * (W - 1)}%5D`;
const RAW = join(ROOT, '.cache/etopo/ETOPO_2022_v1_60s_surface_stride15.dods');
const OUT = join(ROOT, 'tests/fixtures/earth.world');
/** The copy the app embeds as its example Earth (src/ui/start.ts; app code must not import from tests/). */
const APP_COPY = join(ROOT, 'config/example-earth.world');

class Fail extends Error {}

/**
 * Parses the OPeNDAP binary response (.dods): a text header up to "Data:\n", then the array z[latitude][longitude]
 * and its two axes, each as two big-endian int32 lengths followed by the values (float32 for z, float64 for the axes).
 * Returns metres, row-major, rows north to south, columns from 0.125° E eastwards.
 */
function parseGrid(raw: Uint8Array): Float32Array {
  const mark = Buffer.from('\nData:\n');
  const at = Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength).indexOf(mark);
  if (at < 0) throw new Fail('raw grid: no "Data:" marker (not an OPeNDAP .dods response)');
  const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  let pos = at + mark.length;
  const array = (bytes: 4 | 8, n: number, what: string): number[] => {
    if (dv.getInt32(pos) !== n || dv.getInt32(pos + 4) !== n) throw new Fail(`raw grid: ${what} has ${dv.getInt32(pos)} values, expected ${n}`);
    pos += 8;
    const out = new Array<number>(n);
    for (let k = 0; k < n; k++, pos += bytes) out[k] = bytes === 4 ? dv.getFloat32(pos) : dv.getFloat64(pos);
    return out;
  };
  const z = array(4, W * H, 'z'), lat = array(8, H, 'latitude'), lon = array(8, W, 'longitude');
  if (pos !== raw.byteLength) throw new Fail(`raw grid: ${raw.byteLength - pos} bytes after the last axis`);
  for (let j = 0; j < H; j++) if (!(Math.abs(lat[j] - (-89.875 + 0.25 * j)) < 1e-6)) throw new Fail(`raw grid: latitude ${j} is ${lat[j]}`);
  for (let i = 0; i < W; i++) if (!(Math.abs(lon[i] - (0.125 + 0.25 * i)) < 1e-6)) throw new Fail(`raw grid: longitude ${i} is ${lon[i]}`);
  const out = new Float32Array(W * H);
  for (let j = 0; j < H; j++) {
    for (let i = 0; i < W; i++) {
      const v = z[(H - 1 - j) * W + i]; // the source runs south to north
      if (!Number.isFinite(v) || v < -12000 || v > 9000) throw new Fail(`raw grid: value ${v} at latitude ${lat[H - 1 - j]}, longitude ${lon[i]} is not an elevation`);
      out[j * W + i] = v;
    }
  }
  return out;
}

/** The world document bytes for the raw grid. */
function build(z: Float32Array): { bytes: Uint8Array; landPct: number; inputHash: string } {
  const params = earthPreset();
  params.name = 'Erde aus der Karte (ETOPO 2022)';
  params.planet.landMode = 'map';
  const doc = createWorld({ params, height: H });
  doc.seaLevelM = 0;
  for (let j = 0; j < H; j++) {
    for (let i = 0; i < W; i++) {
      // world column i has longitude -179.875° + 0.25°·i; the source starts at 0.125° E
      const v = z[j * W + ((i + W / 2) % W)];
      const m = Math.round(v);
      doc.elevation[j * W + i] = v > 0 ? Math.min(32767, Math.max(1, m)) : Math.max(-32768, Math.min(0, m));
    }
  }
  return { bytes: encodeWorld(doc), landPct: 100 * surfaceLandShare(deriveSurface(doc)), inputHash: worldInputHash(doc) };
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const bad = args.find((a) => !['--fetch', '--check'].includes(a));
  if (bad) {
    console.log(`unknown option ${bad} (usage: earth-fixture.ts [--fetch] [--check])`);
    process.exitCode = 2;
    return;
  }
  if (!existsSync(RAW)) {
    if (!args.includes('--fetch')) throw new Fail(`raw grid missing: ${RAW}\nrun with --fetch to download it from NOAA (4.2 MB; needs the owner's approval, AGENTS.md rule 5)`);
    const res = await fetch(ETOPO_URL, { headers: { 'User-Agent': 'demiurg-fixture-builder' } });
    if (!res.ok) throw new Fail(`download failed: HTTP ${res.status} from ${ETOPO_URL}`);
    const body = new Uint8Array(await res.arrayBuffer());
    mkdirSync(dirname(RAW), { recursive: true });
    writeFileSync(RAW, body);
    console.log(`fetched ${body.length} B from ${ETOPO_URL}`);
  }
  const raw = readFileSync(RAW);
  const { bytes, landPct, inputHash } = build(parseGrid(new Uint8Array(raw)));
  const line = `earth.world ${W}x${H}  ${bytes.length} B  land ${landPct.toFixed(2)} %  input ${inputHash}  bytes ${fnv1a64(bytes)}  raw ${raw.length} B ${fnv1a64(new Uint8Array(raw))}`;
  if (args.includes('--check')) {
    // written anew first: the committed file is older than the layer registry and keeps its bytes
    const same = existsSync(OUT) && Buffer.compare(encodeWorld(decodeWorld(readFileSync(OUT)).doc), bytes) === 0;
    console.log(`${same ? 'identical' : 'DIFFERS'}  ${line}`);
    if (!same) process.exitCode = 1;
    return;
  }
  writeFileSync(OUT, bytes);
  writeFileSync(APP_COPY, bytes);
  console.log(`wrote ${line}`);
}

main().catch((e) => {
  process.stderr.write(`error: ${e instanceof Error ? e.message : String(e)}\n`);
  process.exitCode = 1;
});
