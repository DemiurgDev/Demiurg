// Headless smoke test for the built single-file app (dist/index.html over file://).
// Purpose: prove with ONE command that the app starts, all tabs render, WebGL runs,
// nothing throws and nothing loads from the network. Terse output, exit code 1 on failure.
//
// Usage: node scripts/smoke.mjs [--build] [--tab a,b] [--preset fragment] [--shot] [--text] [--sidebar]
//         [--lang de|en] [--file path.html] [--width 1400] [--height 900] [--timeout 60] [--help]
//
// WebGL without a GPU (measured with headless Edge and Chrome on Windows, Dec. 2026):
//   --use-angle=swiftshader      the decisive flag: forces software rendering (SwiftShader),
//                                so every machine renders the same, with or without a GPU
//   --enable-unsafe-swiftshader  keeps software WebGL allowed (Chromium is removing the silent fallback)
//   --use-gl=angle, --ignore-gpu-blocklist   not needed here, a safeguard for other systems
// Without flags headless Edge renders through the GPU here (D3D11); with --disable-gpu it (still)
// falls back to SwiftShader on its own.
import { chromium } from 'playwright-core';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { karteChecks } from './lib/smoke-karte.mjs';
import { editorChecks } from './lib/smoke-editor.mjs';
import { regionChecks } from './lib/smoke-regions.mjs';
import { layerChecks } from './lib/smoke-layers.mjs';
import { docsChecks } from './lib/smoke-docs.mjs';
import { fineChecks } from './lib/smoke-fine.mjs';
import { flowChecks } from './lib/smoke-flow.mjs';
import { germanWord, sidebarChecks, sidebarLines } from './lib/smoke-sidebar.mjs';
import { tabsChecks } from './lib/smoke-tabs.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);

if (argv.includes('--help')) {
  console.log(`smoke.mjs: headless smoke test of the built app (file://), exit 1 on failure
  --build            run "vite build" first (no typecheck)
  --tab a,b          only these tab ids (klima stabil pruef gastring globus karte orrery himmel monde annahmen)
  --preset frag      only presets whose label contains frag (case-insensitive)
  --shot             save .shots/<preset>-<tab>.png per visited tab, print paths
  --text             print visible text of each visited tab (max 1200 chars)
  --find TEXT        print the visible text of each visited tab from the first occurrence of TEXT on
                     (case-insensitive, max 1500 chars; "not found" otherwise): for text beyond --text's cut
  --sidebar          print the sidebar text of each preset (max 4000 chars, tooltips left out); --find searches it too,
                     tooltips included
  --lang de|en       UI language via ?lang= (default de); with en the tab bar, header, presets and status must
                     contain none of the German stop-list words (STOP_DE), nor must the sidebar with its tooltips
  --page flow,docs,fine,sidebar,tabs   only these checks that run on pages of their own, no tabs (flow: start screen and the four
                     steps, in German and English; docs: new/open/save/draft; fine: the
                     2880 × 1440 grid with its time limits; sidebar: every preset and warning state, no German in English; tabs: every tab and control outside the
                     sidebar, no German in English; about 2 min, so the full run includes it only with --lang en)
  --file path        test another HTML file (default dist/index.html)
  --width/--height   viewport (default 1400x900)
  --timeout s        wait limit for the model (default 60)
All tabs run with the first preset; further presets only visit the first selected tab.
Checks: no console/page/worker errors, no http(s)/ws requests, no extra files loaded,
content present, 3D tabs have a non-blank canvas (HTML overlays hidden); globus also drives the GlobeViewer
through window.__demiurg.globe (pick, flyTo, render on demand, dispose); karte loads the v1 fixture and probes
pixels (land, ocean, no step at 180°, partial and full row upload), see scripts/lib/smoke-karte.mjs; then the map
editor with a real mouse drag (land area, stale flag, no worker message, timing, Ctrl+Z/Y), scripts/lib/smoke-editor.mjs;
then the regions (Testland: label node, land lock, flyToRegion within 1°, undo of a delete), scripts/lib/smoke-regions.mjs;
then the climate layers (fields in the store, each layer on the globe, cache), scripts/lib/smoke-layers.mjs;
finally, on a page of its own, new/open/save/draft (download decoded in Node and compared by raster hash, reload restores
the draft, newer file read-only), scripts/lib/smoke-docs.mjs, and the fine grid (choice in "Neu", refine, brush and
sea-level frame times, draft, a GPU texture limit of 2048), scripts/lib/smoke-fine.mjs.
Browser: system msedge, else chrome (never downloaded).`);
  process.exit(0);
}

const FLAGS = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--use-gl=angle', '--ignore-gpu-blocklist'];
const IS3D = new Set(['globus', 'karte', 'orrery', 'himmel']);
// For the canvas check hide everything except the canvas (labels lie over it as HTML)
// German words that must not appear in the English chrome (tab bar, header, presets, status). Proper names such as
// Orrery or Azgaar are fine.
const STOP_DE = /Klima|Stabilität|Prüf|Gaststern|Globus|Himmel|Monde|Kalender|Annahmen|Eichung|Erde|Ringwelt|Voller Himmel|Sonne|Modell|rechnet|Jahre|Energiebilanz|Jahresgang|zonale|keine Karte|startet/i;
const HIDE = '#view * { visibility: hidden !important } #view canvas { visibility: visible !important }';

const t0 = Date.now();
class Fail extends Error {}
const die = (msg) => { throw new Fail(msg); };
const cut = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
const flat = (s) => s.replace(/\s+/g, ' ').trim();
const slug = (s) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** Read the options; unknown options and missing values are errors (no silent ignoring). */
function parseArgs() {
  const VAL = ['tab', 'page', 'preset', 'lang', 'file', 'width', 'height', 'timeout', 'find'];
  const FLG = ['build', 'shot', 'text', 'sidebar'];
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const [name, inline] = argv[i].startsWith('--') ? argv[i].slice(2).split(/=(.*)/s) : [''];
    if (FLG.includes(name) && inline === undefined) o[name] = true;
    else if (VAL.includes(name)) {
      const v = inline ?? argv[++i];
      if (v === undefined || v === '' || v.startsWith('--')) die(`option --${name} needs a value`);
      o[name] = v;
    } else die(`unknown option ${argv[i]} (see --help)`);
  }
  return o;
}

/** Newest file under p (for the warning about a stale build). */
function newest(p, best) {
  const st = statSync(p, { throwIfNoEntry: false });
  if (st?.isDirectory()) for (const n of readdirSync(p)) newest(join(p, n), best);
  else if (st && st.mtimeMs > best.t) { best.t = st.mtimeMs; best.p = p; }
  return best;
}

async function launch() {
  for (const channel of ['msedge', 'chrome']) {
    try { return await chromium.launch({ channel, headless: true, args: FLAGS }); } catch { /* next channel */ }
  }
  die('no browser found (tried msedge, chrome); install Edge or Chrome');
}

let browser;
try {
  const o = parseArgs();
  const num = (n, d) => { const v = Number(o[n] ?? d); if (!(v > 0)) die(`bad --${n}: ${o[n]}`); return v; };
  const timeout = num('timeout', 60) * 1000;
  const viewport = { width: Math.round(num('width', 1400)), height: Math.round(num('height', 900)) };
  const only = (o.tab ?? '').split(',').filter(Boolean);
  const presetFrag = (o.preset ?? '').toLowerCase();
  const lang = o.lang ?? 'de'; // always explicit: the headless browser's own language would otherwise decide
  if (lang !== 'de' && lang !== 'en') die(`bad --lang: ${lang} (de or en)`);

  const PAGES = { flow: flowChecks, sidebar: sidebarChecks, tabs: tabsChecks, docs: docsChecks, fine: fineChecks };
  const onlyPages = (o.page ?? '').split(',').filter(Boolean);
  for (const p of onlyPages) if (!PAGES[p]) die(`bad --page: ${p} (have ${Object.keys(PAGES).join(', ')})`);
  if (onlyPages.length && only.length) die('--page and --tab exclude each other');

  if (o.build) {
    const vite = resolve(root, 'node_modules/vite/bin/vite.js');
    const r = spawnSync(process.execPath, [vite, 'build'], { cwd: root, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' } });
    if (r.status !== 0) {
      console.log(flat(`${r.stdout ?? ''} ${r.stderr ?? ''}`.replace(/\x1b\[[0-9;]*m/g, '')).slice(-600));
      die('build');
    }
  }
  const file = o.file ? resolve(o.file) : resolve(root, 'dist/index.html');
  if (!existsSync(file)) die(`file not found: ${file}${o.file ? '' : ' (run with --build)'}`);
  if (!o.file) {
    const src = ['src', 'config', 'index.html', 'vite.config.ts'].reduce((b, n) => newest(resolve(root, n), b), { t: 0, p: '' });
    if (src.t > statSync(file).mtimeMs) console.log(`warn stale build: ${relative(root, src.p).replace(/\\/g, '/')} is newer than dist/index.html (use --build)`);
  }

  browser = await launch();
  const pageChecks = async (names) => {
    for (const n of names) {
      const t1 = Date.now(), d = await PAGES[n](browser, file, lang, root);
      console.log(`${d.reason ? 'FAIL' : 'ok  '} ${n.padEnd(9)} ${d.text}  ${((Date.now() - t1) / 1000).toFixed(1)}s`);
      if (d.reason) die(`${n}: ${d.reason}`);
    }
  };
  if (onlyPages.length) {
    await pageChecks(onlyPages);
    console.log(`SMOKE OK (pages ${onlyPages.join(', ')}, ${((Date.now() - t0) / 1000).toFixed(0)}s)`);
    await browser.close();
    process.exit(0);
  }
  // offline: true, so that an accidental network access does not really go out (it is reported all the same)
  const page = await (await browser.newContext({ viewport, offline: true, locale: lang })).newPage();
  const problems = [];
  const note = (m) => problems.push(cut(flat(m), 220));
  page.on('console', (m) => { if (m.type() === 'error') note(`console: ${m.text()}`); });
  page.on('pageerror', (e) => note(`pageerror: ${e.message}`)); // also uncaught errors from workers
  page.on('crash', () => note('page crashed'));
  page.on('request', (r) => {
    const u = r.url();
    if (/^(https?|wss?):/i.test(u)) note(`network: ${u}`);
    // the build's promise: one single self-contained file, so no neighbouring files either
    else if (!/^(blob|data|about):/i.test(u) && !r.isNavigationRequest()) note(`extra file: ${u}`);
  });
  page.on('websocket', (w) => note(`network: ${w.url()}`));

  /** Polls fn until true; gives up on timeout (null) or as soon as a new problem appears ('problem'). */
  async function until(fn, ms, from = 0) {
    const end = Date.now() + ms;
    for (;;) {
      if (problems.length > from) return 'problem';
      const v = await fn();
      if (v) return v;
      if (Date.now() > end) return null;
      await page.waitForTimeout(40);
    }
  }

  /** Waits for a finished result; with fresh for a new result object (after a preset click). */
  async function ready(what, fresh) {
    const r = await until(() => page.evaluate((f) => {
      const s = window.__app?.store;
      return !!s && !s.busy && (!!s.error || (!!s.result && !!s.reference && (!f || s.result !== window.__old)));
    }, fresh), timeout);
    if (r === 'problem') die(`${what}: ${problems[0]}`);
    const st = await page.evaluate(() => {
      const s = window.__app?.store;
      return s ? { error: s.error, text: `busy=${s.busy} result=${!!s.result} reference=${!!s.reference}` } : { error: '', text: 'window.__app missing' };
    });
    if (st.error) die(`${what}: model error: ${st.error}`);
    if (!r) die(`${what}: model not ready after ${timeout / 1000}s (${st.text})`);
  }

  await page.goto(`${pathToFileURL(file).href}?lang=${lang}`);
  await ready('startup', false);
  const htmlLang = await page.evaluate(() => document.documentElement.lang);
  if (htmlLang !== lang) die(`document language is "${htmlLang}", expected "${lang}"`);

  const tabs = await page.$$eval('#tabs button[data-tab]', (bs) => bs.map((b) => b.dataset.tab));
  const presets = await page.$$eval('#presets button[data-preset]', (bs) => bs.map((b) => b.dataset.preset));
  if (!tabs.length) die('no tab buttons with data-tab');
  if (lang === 'en') {
    const chrome = flat(await page.evaluate(() => ['.topbar', '#tabs'].map((q) => document.querySelector(q)?.innerText ?? '').join(' ')));
    const hit = chrome.match(STOP_DE);
    if (hit) die(`lang=en: German word "${hit[0]}" in tab bar/header: ${cut(chrome, 200)}`);
    console.log(`lang en: ${cut(chrome, 220)}`);
    const side = germanWord(await sidebarLines(page));
    if (side) die(`lang=en: German word in the sidebar: ${side}`);
  }
  const wantTabs = only.length ? only : tabs;
  for (const t of wantTabs) if (!tabs.includes(t)) die(`${t}: unknown tab (have ${tabs.join(',')})`);
  const wantPresets = presets.filter((p) => p.toLowerCase().includes(presetFrag));
  if (!wantPresets.length) die(`no preset matches "${presetFrag}" (have ${presets.join(' | ')})`);
  if (o.shot) mkdirSync(resolve(root, '.shots'), { recursive: true });
  const tabSel = (t) => `#tabs button[data-tab=${JSON.stringify(t)}]`;

  /** Colour statistics of the canvas alone (without HTML overlays, without a 6 % margin because of rounded corners). */
  async function canvasStats(i) {
    const png = await page.locator('#view canvas').nth(i).screenshot({ style: HIDE, timeout: 10000 });
    return page.evaluate(async (b64) => {
      const img = new Image(); img.src = 'data:image/png;base64,' + b64; await img.decode();
      const mx = Math.round(img.width * 0.06), my = Math.round(img.height * 0.06);
      const c = document.createElement('canvas'); c.width = img.width - 2 * mx; c.height = img.height - 2 * my;
      const g = c.getContext('2d'); g.drawImage(img, -mx, -my);
      const d = g.getImageData(0, 0, c.width, c.height).data;
      const hist = new Map();
      for (let k = 0; k < d.length; k += 4) { const key = ((d[k] >> 3) << 10) | ((d[k + 1] >> 3) << 5) | (d[k + 2] >> 3); hist.set(key, (hist.get(key) ?? 0) + 1); }
      // colors: distinct colours (5 bits per channel); fill: share of pixels other than the most frequent colour, in %
      return { colors: hist.size, fill: 100 * (1 - Math.max(...hist.values()) / (d.length / 4)) };
    }, png.toString('base64'));
  }

  /**
   * GlobeViewer through the test hook window.__demiurg.globe (M5): pick(canvas centre) within 0.5° of the camera
   * sub-point, flyTo(48, 11) within 1°, flyTo(89, 0) within 6° (camera clamped to 85°), no frames while idle
   * (render on demand), and dispose on leaving the tab (hook cleared, canvas removed, WebGL context lost).
   */
  async function globeChecks(before) {
    const m = await page.evaluate(async () => {
      const g = window.__demiurg?.globe;
      if (!g) return { err: 'window.__demiurg.globe missing' };
      const D = Math.PI / 180;
      const vec = (p) => [Math.cos(p.latDeg * D) * Math.cos(p.lonDeg * D), Math.cos(p.latDeg * D) * Math.sin(p.lonDeg * D), Math.sin(p.latDeg * D)];
      const ang = (a, b) => { const x = vec(a), y = vec(b); const c = [x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]]; return Math.atan2(Math.hypot(...c), x[0] * y[0] + x[1] * y[1] + x[2] * y[2]) / D; };
      const centre = () => g.pick(g.canvas.clientWidth / 2, g.canvas.clientHeight / 2);
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const c0 = centre();
      if (!c0) return { err: 'pick(canvas centre) missed the globe' };
      const out = { pick: ang(c0, g.view()) };
      await g.flyTo(48, 11);
      out.fly48 = ang(g.view(), { latDeg: 48, lonDeg: 11 });
      const c1 = centre();
      out.pick48 = c1 ? ang(c1, { latDeg: 48, lonDeg: 11 }) : 999;
      await g.flyTo(89, 0);
      out.fly89 = ang(g.view(), { latDeg: 89, lonDeg: 0 });
      await wait(250);
      const n0 = g.renderCount;
      await wait(400);
      out.idle = g.renderCount - n0;
      window.__smokeGlobeCanvas = g.canvas;
      window.__smokeGlobe = g;
      return out;
    });
    if (m.err) return { reason: m.err, text: '' };
    let text = `pick ${m.pick.toFixed(3)}° fly48 ${m.fly48.toFixed(3)}° (pick ${m.pick48.toFixed(3)}°) fly89 ${m.fly89.toFixed(2)}° idle ${m.idle} frames`;
    const bad = m.pick > 0.5 ? `pick(centre) ${m.pick.toFixed(3)}° from the camera sub-point (max 0.5)`
      : m.fly48 > 1 ? `flyTo(48, 11) ended ${m.fly48.toFixed(3)}° away (max 1)`
      : m.pick48 > 1 ? `after flyTo(48, 11) pick(centre) is ${m.pick48.toFixed(3)}° away (max 1)`
      : m.fly89 > 6 ? `flyTo(89, 0) ended ${m.fly89.toFixed(2)}° away (max 6)`
      : m.idle > 0 ? `${m.idle} frames rendered while idle (render on demand expected)` : null;
    if (bad) return { reason: bad, text };
    // Off-centre pick against the analytic projection: from distance D a ray at angle a off the view axis meets the
    // sphere asin(D sin a) - a away from the sub-point; screen up is north and screen right is east.
    const off = await page.evaluate(async () => {
      const g = window.__demiurg.globe;
      await g.flyTo(0, 0);
      const D = Math.PI / 180, w = g.canvas.clientWidth, h = g.canvas.clientHeight, dist = g.view().distance;
      const a = Math.atan(0.25 * Math.tan((g.fovDeg / 2) * D));
      const th = (Math.asin(dist * Math.sin(a)) - a) / D;
      const up = g.pick(w / 2, h / 2 - h / 8), right = g.pick(w / 2 + h / 8, h / 2);
      const err = (p, lat, lon) => (p ? Math.hypot(p.latDeg - lat, p.lonDeg - lon) : 999);
      const out = { up: err(up, th, 0), right: err(right, 0, th) };
      // Flight from (60, 0) to its antipode (-60, 180), sampled every frame: a path over a pole would exceed 60°
      await g.flyTo(60, 0, { durationMs: 0 });
      let polar = 0, arrived = false;
      const fly = g.flyTo(-60, 180, { durationMs: 400 }).then(() => (arrived = true));
      while (!arrived) { polar = Math.max(polar, Math.abs(g.view().latDeg)); await new Promise((r) => requestAnimationFrame(r)); }
      await fly;
      out.polar = polar;
      // Non-finite input is refused and leaves the camera intact
      out.nan = await g.flyTo(NaN, 0).then(() => 'resolved', (e) => (e instanceof RangeError ? 'RangeError' : String(e)));
      out.finite = Object.values(g.view()).every(Number.isFinite);
      await g.flyTo(0, 0, { durationMs: 0 });
      return out;
    });
    // A right-drag (pan) must not move the globe off the centre: pick(centre) stays the camera sub-point
    {
      const b = await page.locator('.three-wrap canvas').first().boundingBox();
      const [x, y] = [b.x + b.width / 2, b.y + b.height / 2];
      await page.mouse.move(x, y);
      await page.mouse.down({ button: 'right' });
      await page.mouse.move(x + 150, y + 60, { steps: 4 });
      await page.mouse.up({ button: 'right' });
    }
    off.pan = await page.evaluate(async () => {
      const g = window.__demiurg.globe;
      await new Promise((r) => setTimeout(r, 300));
      const p = g.pick(g.canvas.clientWidth / 2, g.canvas.clientHeight / 2), v = g.view();
      return p ? Math.hypot(p.latDeg - v.latDeg, p.lonDeg - v.lonDeg) : 999;
    });
    // A fast drag, released, then flyTo at once: the camera must not keep turning after arrival
    const box = await page.locator('.three-wrap canvas').first().boundingBox();
    const [mx, my] = [box.x + box.width / 2, box.y + box.height / 2];
    await page.mouse.move(mx, my);
    await page.mouse.down();
    await page.mouse.move(mx + 200, my + 40, { steps: 4 });
    await page.mouse.up();
    const drag = await page.evaluate(async () => {
      const g = window.__demiurg.globe;
      await g.flyTo(48, 11);
      await new Promise((r) => setTimeout(r, 1200));
      const v = g.view(), D = Math.PI / 180;
      const c = Math.sin(v.latDeg * D) * Math.sin(48 * D) + Math.cos(v.latDeg * D) * Math.cos(48 * D) * Math.cos((v.lonDeg - 11) * D);
      const res = Math.acos(Math.min(1, c)) / D;
      await g.flyTo(89, 0);
      return res;
    });
    text += ` off-centre ${off.up.toFixed(3)}°/${off.right.toFixed(3)}° antipode max lat ${off.polar.toFixed(2)}° pan ${off.pan.toFixed(3)}° drag+fly48 ${drag.toFixed(3)}°`;
    const bad2 = Math.max(off.up, off.right) > 0.5 ? `off-centre pick ${off.up.toFixed(3)}°/${off.right.toFixed(3)}° from the analytic projection (max 0.5)`
      : off.polar > 60.01 ? `flyTo(-60, 180) from (60, 0) reached latitude ${off.polar.toFixed(2)}° (max 60: no pole crossing)`
      : off.nan !== 'RangeError' || !off.finite ? `flyTo(NaN, 0): ${off.nan}, view finite: ${off.finite}`
      : off.pan > 0.5 ? `after a right-drag pick(centre) is ${off.pan.toFixed(3)}° from the camera sub-point (pan must be off)`
      : drag > 1 ? `flyTo(48, 11) right after a drag drifted to ${drag.toFixed(3)}° (max 1)` : null;
    if (bad2) return { reason: bad2, text };
    // Map layer: opaque magenta, then green in memory but only the southern half re-uploaded (the camera looks at
    // 85° N, so the centre must stay magenta), then the northern half (now green). Proves setMapTexture and that
    // updateRows uploads only the rows it names.
    const centre = async () => {
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      const b = await page.locator('.three-wrap canvas').first().boundingBox();
      const png = await page.screenshot({ clip: { x: b.x + b.width / 2 - 3, y: b.y + b.height / 2 - 3, width: 6, height: 6 }, style: HIDE });
      return page.evaluate(async (b64) => {
        const img = new Image(); img.src = 'data:image/png;base64,' + b64; await img.decode();
        const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
        const g = c.getContext('2d'); g.drawImage(img, 0, 0);
        const d = g.getImageData(0, 0, c.width, c.height).data, s = [0, 0, 0];
        for (let k = 0; k < d.length; k += 4) for (let q = 0; q < 3; q++) s[q] += d[k + q];
        const [r, gr, bl] = s;
        return gr > Math.max(r, bl) ? 'green' : r > gr && bl > gr ? 'magenta' : `other(${s.map((v) => Math.round(v / (d.length / 4))).join(',')})`;
      }, png.toString('base64'));
    };
    await page.evaluate(() => {
      const w = 64, h = 32, data = new Uint8Array(w * h * 4);
      for (let k = 0; k < data.length; k += 4) data.set([255, 0, 255, 255], k);
      window.__smokeMap = { width: w, height: h, data };
      window.__demiurg.globe.setMapTexture(window.__smokeMap);
    });
    const c1 = await centre();
    await page.evaluate(() => {
      const m = window.__smokeMap;
      for (let k = 0; k < m.data.length; k += 4) m.data.set([0, 255, 0, 255], k);
      window.__demiurg.globe.updateRows(16, 32);
    });
    const c2 = await centre();
    await page.evaluate(() => window.__demiurg.globe.updateRows(0, 16));
    const c3 = await centre();
    await page.evaluate(() => window.__demiurg.globe.setMapTexture(null));
    const mapText = `map ${c1}/${c2}/${c3}`;
    if (c1 !== 'magenta' || c2 !== 'magenta' || c3 !== 'green') return { reason: `map layer: centre ${c1}/${c2}/${c3}, expected magenta/magenta/green`, text: `${text} ${mapText}` };
    await page.click(tabSel(tabs.find((t) => t !== 'globus')));
    const gone = await until(() => page.evaluate(() => {
      const c = window.__smokeGlobeCanvas;
      const gl = c.getContext('webgl2') ?? c.getContext('webgl');
      return window.__demiurg?.globe === null && !c.isConnected && !!gl?.isContextLost();
    }), 3000, before);
    if (gone !== true) return { reason: 'dispose: hook not cleared, canvas still attached or WebGL context not lost', text: `${text} ${mapText}` };
    const late = await page.evaluate(() => Promise.race([window.__smokeGlobe.flyTo(1, 1).then(() => 'ok'), new Promise((r) => setTimeout(() => r('pending'), 500))]));
    if (late !== 'ok') return { reason: 'flyTo after dispose did not resolve', text: `${text} ${mapText}` };
    return { reason: null, text: `${text} ${mapText}, dispose ok` };
  }

  /** Checks one tab: content present, for 3D a non-empty canvas, no new errors. Error text or null. */
  async function checkTab(tab, preset) {
    const t1 = Date.now();
    const before = problems.length;
    const is3d = IS3D.has(tab);
    await page.click(tabSel(tab));
    // content: text or canvas; for 3D the largest canvas must have a usable size
    const probe = () => page.evaluate((need) => {
      const v = document.getElementById('view');
      if (!v) return null;
      const cs = [...v.querySelectorAll('canvas')];
      let i = -1;
      cs.forEach((c, k) => { if (i < 0 || c.clientWidth * c.clientHeight > cs[i].clientWidth * cs[i].clientHeight) i = k; });
      const text = v.innerText.replace(/\s+/g, ' ').trim().length;
      if (need) return i >= 0 && cs[i].clientWidth > 50 && cs[i].clientHeight > 50 ? { i, w: cs[i].clientWidth, h: cs[i].clientHeight, text } : null;
      return text >= 20 || i >= 0 ? { i, text } : null;
    }, is3d);
    let info = await until(probe, 15000, before);
    let reason = info ? null : `view has no content${is3d ? ' / canvas' : ''}`;
    let extra = '';
    if (info && info !== 'problem') {
      if (is3d) {
        // the first frames can take a while (shader compilation): wait up to 8 s for a non-empty picture
        let st = null;
        const ok = await until(async () => { st = await canvasStats(info.i); return st.colors >= 8 && st.fill >= 0.5; }, 8000, before);
        if (!ok) reason = `canvas looks blank (${st.colors} colors, ${st.fill.toFixed(2)}% non-background)`;
        extra = `canvas ${info.w}x${info.h}`;
      } else {
        // charts and legends are built in requestAnimationFrame: wait two frames, then measure
        await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(1)))));
        info = (await probe()) ?? info;
        extra = `text ${info.text}`;
      }
    }
    if (o.shot) {
      const p = resolve(root, '.shots', `${slug(preset)}-${tab}.png`);
      await page.screenshot({ path: p });
      console.log(`shot ${p}`);
    }
    if (o.text) console.log(`text[${tab}] ${cut(flat(await page.locator('#view').innerText()), 1200)}`);
    if (o.find) {
      const all = flat(await page.locator('#view').innerText());
      const at = all.toLowerCase().indexOf(o.find.toLowerCase());
      console.log(`find[${tab}] ${at < 0 ? `"${o.find}" not found in ${all.length} chars` : cut(all.slice(at), 1500)}`);
    }
    // Last, because it turns the camera and leaves the tab
    if (tab === 'globus' && !reason) {
      const g = await globeChecks(before);
      reason = g.reason;
      extra += `  ${g.text}`;
    }
    if (tab === 'karte' && !reason) {
      const k = await karteChecks(page, root);
      reason = k.reason;
      extra += `  ${k.text}`;
      if (!reason) {
        const e = await editorChecks(page);
        reason = e.reason;
        extra += `  ${e.text}`;
      }
      if (!reason) {
        const g = await regionChecks(page);
        reason = g.reason;
        extra += `  ${g.text}`;
      }
      if (!reason) {
        const l = await layerChecks(page);
        reason = l.reason;
        extra += `  ${l.text}`;
      }
      if (!reason) {
        await page.click(tabSel(tabs.find((x) => x !== 'karte')));
        const gone = await until(() => page.evaluate(() => window.__demiurg?.karte === null), 3000, before);
        if (gone !== true) reason = 'leaving the tab did not clear window.__demiurg.karte';
        await page.click(tabSel('karte'));
      }
    }
    const errs = problems.slice(before);
    reason = errs[0] ?? reason;
    const dt = ((Date.now() - t1) / 1000).toFixed(1);
    if (reason) console.log(`FAIL ${tab}  ${extra}  ${errs.length} errors  ${dt}s`.replace(/ {3,}/, '  '));
    else console.log(`ok  ${tab.padEnd(9)} ${extra}  0 errors  ${dt}s`);
    return reason;
  }

  for (let pi = 0; pi < wantPresets.length; pi++) {
    const preset = wantPresets[pi];
    // apply the preset on the first tab (also the one already active: every click recomputes)
    await page.click(tabSel(tabs[0]));
    await page.evaluate(() => { window.__old = window.__app.store.result; });
    await page.click(`#presets button[data-preset=${JSON.stringify(preset)}]`);
    await ready(preset, true);
    const status = flat(await page.locator('#status').innerText());
    const banners = await page.$$eval('#banner .alert', (as) => as.map((a) => [...a.childNodes].map((n) => (n.textContent ?? '').trim()).filter(Boolean).join(' ')));
    console.log(`preset ${preset}: ${cut(status, 160)}`);
    for (const b of banners) console.log(`  banner ${cut(flat(b), 160)}`);
    if (o.sidebar) {
      const lines = await sidebarLines(page);
      console.log(`sidebar ${cut(lines.filter((l) => !l.startsWith('title: ')).join(' | '), 4000)}`);
      if (o.find) {
        const all = lines.join(' | ');
        const at = all.toLowerCase().indexOf(o.find.toLowerCase());
        console.log(`find[sidebar] ${at < 0 ? `"${o.find}" not found` : cut(all.slice(at), 1500)}`);
      }
    }
    // first preset: all requested tabs; further ones: only the first requested tab (effect of the preset)
    for (const tab of pi === 0 ? wantTabs : [wantTabs[0]]) {
      const err = await checkTab(tab, preset);
      if (err) die(`${tab}: ${err}`);
    }
    if (problems.length) die(`${preset}: ${problems[0]}`);
  }
  // The page checks assert frame and stamp times (fine). The tab page above would keep drawing its globes beside
  // them, so it is closed first: nothing reads it after this point.
  await page.context().close();
  // tabs takes minutes and only looks for German words: with --lang en (or --page tabs)
  if (!only.length || only.includes('karte')) await pageChecks(Object.keys(PAGES).filter((n) => n !== 'tabs' || lang === 'en'));
  console.log(`SMOKE OK (${wantTabs.length} tabs, ${wantPresets.length} presets, ${((Date.now() - t0) / 1000).toFixed(0)}s)`);
} catch (e) {
  console.log(`SMOKE FAILED: ${cut(flat(String(e?.message ?? e)), 300)}`);
  process.exitCode = 1;
} finally {
  await browser?.close().catch(() => {});
}
