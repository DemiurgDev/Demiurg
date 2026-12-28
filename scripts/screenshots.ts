// The screenshots of README.md and README.de.md, made from the built app (dist/index.html over file://).
//   npm run build && npm run -s screenshots              writes docs/img/en/*.png and docs/img/de/*.png
//   npm run -s screenshots -- --out DIR                  another target folder
// The worlds are built here from scratch (seeded noise, Earth parameters), so no saved file of anyone enters a
// picture; only the main column of the window or the 3D view in it is captured. Uses the installed Edge or
// Chrome, offline.
// Exit 0 ok, 1 failed, 2 wrong usage.
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright-core';
import { randomElevation, valueNoise } from '../src/map/noise';
import { earthPreset } from '../src/model/params';
import { createWorld, encodeWorld, type WorldDoc } from '../src/world';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const APP = join(ROOT, 'dist', 'index.html');
const FLAGS = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--use-gl=angle', '--ignore-gpu-blocklist'];
const ROWS = 720, COLS = 2 * ROWS;
const RAD = Math.PI / 180;
const GLOBE = '#view .three-wrap';

interface Point { lat: number; lon: number }

const vec = (lat: number, lon: number): [number, number, number] =>
  [Math.cos(lat * RAD) * Math.cos(lon * RAD), Math.sin(lat * RAD), -Math.cos(lat * RAD) * Math.sin(lon * RAD)];
const angle = (a: number[], b: number[]): number => Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))) / RAD;
const cellLat = (j: number): number => 90 - ((j + 0.5) / ROWS) * 180;
const cellLon = (i: number): number => ((i + 0.5) / COLS) * 360 - 180;

/** The mid-latitude point with the most land around it: where the countries go and the camera looks. */
function landCentre(w: WorldDoc): Point {
  let best = { lat: 0, lon: 0 }, most = -1;
  for (let lat = -40; lat <= 45; lat += 5) {
    for (let lon = -175; lon < 180; lon += 10) {
      const c = vec(lat, lon);
      let land = 0;
      for (let j = 4; j < ROWS; j += 8) {
        if (Math.abs(cellLat(j) - lat) > 30) continue;
        for (let i = 4; i < COLS; i += 8) if (w.elevation[j * COLS + i] > 0 && angle(c, vec(cellLat(j), cellLon(i))) < 30) land++;
      }
      if (land > most) [most, best] = [land, { lat, lon }];
    }
  }
  return best;
}

/** A random world with three countries around its largest land, their borders roughened by noise. */
function countriesWorld(): { doc: WorldDoc; look: Point } {
  const params = earthPreset();
  params.name = 'Demo';
  params.planet.landMode = 'map';
  const doc = createWorld({ height: ROWS, params });
  doc.elevation.set(randomElevation(doc, 7, 0.62));
  const look = landCentre(doc);
  const seats: [string, string, number, number][] = [['Aldmark', '#e6842a', 9, -11], ['Nordbund', '#8e5bd1', 13, 13], ['Ostmark', '#d9435b', -12, 5]];
  doc.regions = seats.map(([name, color], k) => ({ index: k + 1, id: name.toLowerCase(), name, color }));
  const centres = seats.map(([, , dLat, dLon]) => vec(look.lat + dLat, look.lon + dLon));
  for (let j = 0; j < ROWS; j++) {
    for (let i = 0; i < COLS; i++) {
      const k = j * COLS + i;
      if (doc.elevation[k] <= 0) continue;
      const v = vec(cellLat(j), cellLon(i));
      const rough = (s: number): number => valueNoise(v[0] * s, v[1] * s, v[2] * s, 11) - 0.5;
      let owner = 0, near = 21 + 12 * rough(9) + 5 * rough(31);
      centres.forEach((c, n) => {
        const d = angle(v, c) + 9 * (valueNoise(v[0] * 14, v[1] * 14, v[2] * 14, 23 + n) - 0.5);
        if (d < near) [owner, near] = [n + 1, d];
      });
      doc.regionMap[k] = owner;
    }
  }
  return { doc, look };
}

/** Earth parameters with a ring and the two guest stars switched on, for the view of the sky. */
function skyWorld(): WorldDoc {
  const params = earthPreset();
  params.name = 'Demo';
  params.ring.enabled = true;
  params.ring.transmission = 0.95;
  params.guest.enabled = true;
  params.guest.semiMajorAU = 30;
  params.guest.cyclePhase = 0;
  return createWorld({ height: 90, params });
}

const idle = (page: Page): Promise<unknown> =>
  page.waitForFunction(() => { const s = (window as any).__app?.store; return !!s?.result && !s.busy && s.result.name === s.params.name; }, null, { timeout: 120_000 });

async function openWorld(page: Page, path: string): Promise<void> {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser', { timeout: 15_000 }), page.click('[data-doc="open"]')]);
  await chooser.setFiles(path);
  await page.waitForFunction(() => (window as any).__app.store.params.name === 'Demo', null, { timeout: 30_000 });
  await idle(page);
}

async function tab(page: Page, id: string): Promise<void> {
  await page.click(`#tabs button[data-tab="${id}"]`);
  if (id === 'karte') await page.waitForFunction(() => !!(window as any).__demiurg?.karte && !!(window as any).__app.store.fields, null, { timeout: 60_000 });
  await page.mouse.move(0, 0);
  await page.waitForTimeout(800);
}

const fly = (page: Page, p: Point, distance: number): Promise<unknown> =>
  page.evaluate(([lat, lon, d]) => (window as any).__demiurg.karte.flyTo(lat, lon, { durationMs: 0, distance: d }), [p.lat, p.lon, distance]);

/** The main column of the window, or only the element `of`. */
async function shoot(page: Page, file: string, of = 'main.main'): Promise<void> {
  await page.waitForTimeout(600);
  await page.locator(of).first().screenshot({ path: file, animations: 'disabled' });
  console.log(`${file.slice(ROOT.length + 1).replace(/\\/g, '/')}  ${Math.round(statSync(file).size / 1024)} KB`);
}

async function language(browser: Browser, lang: 'en' | 'de', out: string, files: { countries: string; sky: string; look: Point }): Promise<void> {
  const dir = join(out, lang);
  mkdirSync(dir, { recursive: true });
  const url = `${pathToFileURL(APP).href}?lang=${lang}`;
  // every picture from a fresh profile: no draft of the one before
  const fresh = async (run: (page: Page) => Promise<void>): Promise<void> => {
    const ctx = await browser.newContext({ viewport: { width: 1400, height: 1000 }, offline: true, locale: lang });
    try {
      const page = await ctx.newPage();
      page.on('dialog', (d) => void d.accept());
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto(url);
      await page.waitForSelector('[data-start="earth"]', { timeout: 30_000 });
      await run(page);
      if (errors.length) throw new Error(`page error: ${errors[0]}`);
    } finally {
      await ctx.close();
    }
  };
  await fresh(async (page) => {
    await page.click('[data-start="earth"]');
    await idle(page);
    await tab(page, 'karte');
    await page.click('[data-layer="temp"]');
    await page.click('[data-month="6"]');
    await fly(page, { lat: 30, lon: 40 }, 3.6);
    await shoot(page, join(dir, 'map.png'), GLOBE);
    await tab(page, 'klima');
    await shoot(page, join(dir, 'climate.png'));
  });
  await fresh(async (page) => {
    await openWorld(page, files.countries);
    await tab(page, 'karte');
    await fly(page, files.look, 3.1);
    await shoot(page, join(dir, 'countries.png'), GLOBE);
  });
  await fresh(async (page) => {
    await openWorld(page, files.sky);
    await tab(page, 'himmel');
    // latitude of the place, day of the year, local time: an autumn evening with the ring across the sky
    const set = [30, 188, 20];
    for (const [k, value] of set.entries()) {
      await page.locator('#view input[type="range"]').nth(k).evaluate((e, v) => {
        (e as HTMLInputElement).value = String(v);
        e.dispatchEvent(new Event('input', { bubbles: true }));
      }, value);
    }
    await shoot(page, join(dir, 'sky.png'), '#view .card:has(canvas)');
  });
}

const args = process.argv.slice(2);
const at = args.indexOf('--out');
if (args.length && !(at === 0 && args.length === 2)) {
  console.log('usage: screenshots.ts [--out DIR]');
  process.exit(2);
}
const out = resolve(ROOT, at === 0 ? args[1] : 'docs/img');
if (!existsSync(APP)) {
  console.log('dist/index.html is missing: npm run build first');
  process.exit(1);
}

const temp = mkdtempSync(join(tmpdir(), 'demiurg-shots-'));
let browser: Browser | null = null;
try {
  const { doc, look } = countriesWorld();
  const files = { countries: join(temp, 'countries.world'), sky: join(temp, 'sky.world'), look };
  writeFileSync(files.countries, encodeWorld(doc));
  writeFileSync(files.sky, encodeWorld(skyWorld()));
  for (const channel of ['msedge', 'chrome']) {
    browser = await chromium.launch({ channel, headless: true, args: FLAGS }).catch(() => null);
    if (browser) break;
  }
  if (!browser) throw new Error('no Edge or Chrome found');
  for (const lang of ['en', 'de'] as const) await language(browser, lang, out, files);
} catch (e) {
  console.log(`FAILED: ${e instanceof Error ? e.message.split('\n')[0] : String(e)}`);
  process.exitCode = 1;
} finally {
  await browser?.close();
  rmSync(temp, { recursive: true, force: true });
}
