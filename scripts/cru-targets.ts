// cru-targets: zonal land temperatures of the real Earth for the calibration (M23), from the CRU CL v2.0
// climatology (New, Lister, Hulme & Makin 2002, Climate Research 21, 1-25; station means 1961-1990 on a
// 10-minute grid, land without Antarctica; Open Database License, https://crudata.uea.ac.uk/cru/data/hrg/).
// Contract: reads `.cache/cru/grid_10min_tmp.dat.gz` and `grid_10min_elv.dat.gz` (not in the repo, see --help)
// and tests/fixtures/earth.world; prints one row per 10-degree band and month (January, July). `--write`
// replaces the entries with `"source": "cru"` in config/calibration-targets.json and touches nothing else.
// Method, per CRU cell:
//   - dropped when the Earth fixture (ETOPO 2022) has sea there, and on the Greenland ice sheet (boxes below);
//   - reduced to sea level with the cell's own CRU height and 6.5 K/km, because the model's columns are
//     temperatures at sea level (src/climate2d/downscale.ts subtracts the same term again);
//   - weighted with cos(latitude) (equal-angle cells).
// Per band: `land` is the weighted mean. `coast` and `inland` are the values at w = 0 and w = 1 of a weighted
// straight-line fit of the reduced temperature against the continentality weight w of the fixture
// (src/climate2d/fetch.ts, default lengths, Earth's wind belts 30 and 60 degrees). That is how the 2D layer
// reads the model's coast and inland columns (T = land + (w - wMean) * (inland - coast)), so the fit compares
// like with like; it inherits every assumption of w. Where the band's land spans little of w (p95 - p05 below
// MIN_W_SPAN) the two ends are extrapolations and are printed but not written as targets.
// Not captured: stations are sparse in the Sahara, Tibet and the Amazon (the grid is interpolated there); the
// fixed 6.5 K/km is wrong over plateaus in winter (inversions), which biases plateau bands warm after reduction.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { FETCH_DEFAULTS, LAPSE_K_PER_KM, continentality } from '../src/climate2d';
import { cellAt, makeGrid } from '../src/map';
import { R_EARTH_KM } from '../src/model/constants';
import { decodeWorld } from '../src/world';

const HELP = `usage: npm run -s targets:cru -- [--write] [--all]
  Zonal land temperatures (sea level) per 10-degree band from CRU CL v2.0, for config/calibration-targets.json.
  needs (owner-approved download, 13.5 MB, kept out of the repo):
    .cache/cru/grid_10min_tmp.dat.gz   https://crudata.uea.ac.uk/cru/data/hrg/tmc/grid_10min_tmp.dat.gz
    .cache/cru/grid_10min_elv.dat.gz   https://crudata.uea.ac.uk/cru/data/hrg/tmc/grid_10min_elv.dat.gz
  --write   replace the "source": "cru" entries of config/calibration-targets.json
  --all     print every band (default: the target bands only)`;

const rel = (p: string): URL => new URL(`../${p}`, import.meta.url);
const TMP = '.cache/cru/grid_10min_tmp.dat.gz';
const ELV = '.cache/cru/grid_10min_elv.dat.gz';
const FIXTURE = 'tests/fixtures/earth.world';
export const TARGETS_FILE = 'config/calibration-targets.json';
/**
 * Band centres that become targets. The brief asks for 30-50 degrees in both hemispheres (CORE, full weight);
 * the land mean of the other bands between 70 N and 50 S enters with half weight so that a fit cannot buy the
 * mid-latitudes with the tropics or the north. Their coast and inland ends are reported with weight 0: at 55
 * and 65 N they disagree with the older "deep inland at 62 N" target, which stays as it is.
 */
const TARGET_BANDS = [65, 55, 45, 35, 25, 15, 5, -5, -15, -25, -35, -45];
const CORE = (lat: number): boolean => Math.abs(lat) > 30 && Math.abs(lat) < 50;
/** Tolerances, K: the land mean, and the two ends of the line fit. */
const TOL = { land: 2, coast: 3, inland: 3 };
const MIN_W_SPAN = 0.45;
/** Cells higher than this are left out: over plateaus the fixed lapse rate does not give a sea-level temperature. */
const MAX_ELEV_KM = 1;
const MONTHS = [['jan', 0], ['jul', 6]] as const;

/** Greenland's ice sheet (not Iceland, not the Canadian islands), left out like Antarctica. */
function onIceSheet(lat: number, lon: number): boolean {
  if (lat >= 63 && lat <= 67 && lon >= -25 && lon <= -13) return false;
  return (lat >= 59.7 && lon >= -57 && lon <= -11) || (lat >= 76 && lon >= -73 && lon < -57);
}

interface Acc { sw: number; st: number; sx: number; sxx: number; sxt: number; n: number; ws: number[] }
const acc = (): Acc => ({ sw: 0, st: 0, sx: 0, sxx: 0, sxt: 0, n: 0, ws: [] });

export interface BandRow {
  lat: number; month: 'jan' | 'jul'; cells: number; land: number; coast: number; inland: number;
  wMean: number; wP05: number; wP95: number; meanElevM: number;
}

function lines(file: string): string[] {
  return gunzipSync(readFileSync(rel(file))).toString('latin1').split('\n');
}

export function cruBands(): BandRow[] {
  const { doc } = decodeWorld(new Uint8Array(readFileSync(rel(FIXTURE))));
  const g = makeGrid(doc.width, doc.height);
  const w = continentality(doc, R_EARTH_KM, { hadleyDeg: 30, ferrelDeg: 60 }, FETCH_DEFAULTS);
  const elev = new Map<string, number>();
  for (const l of lines(ELV)) {
    const f = l.trim().split(/\s+/);
    if (f.length === 3) elev.set(`${f[0]} ${f[1]}`, Number(f[2]));
  }
  const accs = new Map<string, Acc>();
  const elevSum = new Map<number, [number, number]>();
  for (const l of lines(TMP)) {
    const f = l.trim().split(/\s+/);
    if (f.length !== 14) continue;
    const lat = Number(f[0]);
    const lon = Number(f[1]);
    const hKm = elev.get(`${f[0]} ${f[1]}`);
    if (hKm === undefined || onIceSheet(lat, lon) || hKm > MAX_ELEV_KM) continue;
    const c = cellAt(g, lat, lon).index;
    if (!(doc.elevation[c] > doc.seaLevelM)) continue;
    const band = Math.floor(lat / 10) * 10 + 5;
    const wt = Math.cos((lat * Math.PI) / 180);
    const e = elevSum.get(band) ?? [0, 0];
    e[0] += wt * hKm;
    e[1] += wt;
    elevSum.set(band, e);
    for (const [name, m] of MONTHS) {
      const key = `${band} ${name}`;
      let a = accs.get(key);
      if (!a) accs.set(key, (a = acc()));
      const t = Number(f[2 + m]) + LAPSE_K_PER_KM * hKm;
      const x = w[c];
      a.sw += wt; a.st += wt * t; a.sx += wt * x; a.sxx += wt * x * x; a.sxt += wt * x * t; a.n++;
      a.ws.push(x);
    }
  }
  const rows: BandRow[] = [];
  for (const [key, a] of accs) {
    const [band, month] = key.split(' ');
    const mx = a.sx / a.sw;
    const mt = a.st / a.sw;
    const varX = a.sxx / a.sw - mx * mx;
    const slope = varX > 1e-9 ? (a.sxt / a.sw - mx * mt) / varX : 0;
    a.ws.sort((p, q) => p - q);
    const pct = (q: number): number => a.ws[Math.min(a.ws.length - 1, Math.floor(q * a.ws.length))];
    const e = elevSum.get(Number(band))!;
    rows.push({
      lat: Number(band), month: month as 'jan' | 'jul', cells: a.n, land: mt, coast: mt - mx * slope, inland: mt + (1 - mx) * slope,
      wMean: mx, wP05: pct(0.05), wP95: pct(0.95), meanElevM: (1000 * e[0]) / e[1],
    });
  }
  return rows.sort((p, q) => q.lat - p.lat || p.month.localeCompare(q.month));
}

const r1 = (x: number): number => Math.round(x * 10) / 10;
const bandName = (lat: number): string => `${Math.abs(lat)}${lat >= 0 ? 'N' : 'S'}`;
const spanOk = (r: BandRow): boolean => r.wP95 - r.wP05 >= MIN_W_SPAN;

/** The target entries of the target bands, in the shape of config/calibration-targets.json. */
export function cruTargets(rows: BandRow[]): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  for (const r of rows.filter((x) => TARGET_BANDS.includes(x.lat))) {
    for (const column of ['land', 'inland', 'coast'] as const) {
      if (column !== 'land' && !spanOk(r)) continue;
      out.push({
        id: `cru.${column}.${r.month}.${bandName(r.lat)}`,
        label: `${column} column, ${r.month === 'jan' ? 'January' : 'July'}, ${r.lat - 5} to ${r.lat + 5} degrees`,
        quantity: { column, stat: r.month, band: [r.lat - 5, r.lat + 5] },
        value: r1(r[column]), tol: TOL[column], weight: column === 'land' ? (CORE(r.lat) ? 1 : 0.5) : CORE(r.lat) ? (column === 'coast' ? 0.5 : 1) : 0, source: 'cru',
        note: `${r.cells} cells, w ${r.wP05.toFixed(2)}..${r.wP95.toFixed(2)} (mean ${r.wMean.toFixed(2)}), mean height ${Math.round(r.meanElevM)} m`,
      });
    }
  }
  return out;
}

function main(): void {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.some((a) => !['--write', '--all'].includes(a))) {
    process.stdout.write(HELP + '\n');
    process.exit(args.includes('--help') ? 0 : 2);
  }
  if (!existsSync(rel(TMP)) || !existsSync(rel(ELV))) {
    process.stderr.write(`missing ${TMP} or ${ELV}\n${HELP}\n`);
    process.exit(1);
  }
  const rows = cruBands();
  const shown = args.includes('--all') ? rows : rows.filter((r) => TARGET_BANDS.includes(r.lat));
  const out = ['band month  cells   land  coast inland  wMean  w05  w95  elev_m  ends'];
  for (const r of shown) {
    out.push(
      `${bandName(r.lat).padStart(4)} ${r.month}  ${String(r.cells).padStart(6)} ${r.land.toFixed(1).padStart(6)} ${r.coast.toFixed(1).padStart(6)} ${r.inland.toFixed(1).padStart(6)}` +
        `  ${r.wMean.toFixed(2)} ${r.wP05.toFixed(2)} ${r.wP95.toFixed(2)}  ${String(Math.round(r.meanElevM)).padStart(5)}  ${spanOk(r) ? 'fit' : 'extrapolated'}`,
    );
  }
  if (args.includes('--write')) {
    const file = JSON.parse(readFileSync(rel(TARGETS_FILE), 'utf8')) as { targets: { id: string; source: string; expect?: string }[] };
    // a documented miss (`expect`) is a decision made by hand: it survives the rewrite
    const marks = new Map(file.targets.filter((t) => t.expect).map((t) => [t.id, t.expect]));
    const fresh = cruTargets(rows).map((t) => (marks.has(t.id as string) ? { ...t, expect: marks.get(t.id as string) } : t));
    file.targets = [...file.targets.filter((t) => t.source !== 'cru'), ...(fresh as { id: string; source: string }[])];
    writeFileSync(rel(TARGETS_FILE), JSON.stringify(file, null, 2) + '\n');
    out.push(`wrote ${fresh.length} targets to ${TARGETS_FILE}`);
  }
  process.stdout.write(out.join('\n') + '\n');
}

main();
