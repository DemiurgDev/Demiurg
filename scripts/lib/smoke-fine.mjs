// Smoke checks of the fine grid, 2880 × 1440 (M24), on pages of their own in fresh browser contexts. Called by
// scripts/smoke.mjs after the document checks. Real clicks and mouse drags; the limits are asserted:
//   1. "Neu", choice "fein": a 2880 × 1440 world, the cell size in the document bar; "Abbrechen" changes nothing;
//   2. the Earth fixture is opened; "Raster verfeinern" asks: declined it changes nothing, accepted the world has
//      2880 × 1440 cells, the same land share and name, is unsaved and has an empty undo history; the button is gone;
//   3. Land brush, 800 km: median of stamp plus compose under 8 ms;
//   4. a drag of the sea-level slider: no frame over 33 ms, the line below the map names the level of the moment, and
//      at rest the whole picture is that of the last level;
//   5. a region is created and filled: label on the globe, a border in the picture, "Zeigen" flies to it (within 1°); the hint of
//      the region table follows the planet's radius;
//   6. a reload restores the draft: equal raster and regions hashes;
//   7. with the GPU's texture limit forced to 2048 the refined Earth still shows land and ocean, resampled, and follows
//      a stroke and the sea level.
// Returns { reason, text } like the other smoke checks. Page errors and any network access count as failures.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const MEDIAN_MS = 8, FRAME_MS = 33;
// a hosted runner draws in software (first run on GitHub: 125 ms a frame): with CI set the two times are printed, not asserted
const TIMED = !process.env.CI;
const FIXTURE = 'tests/fixtures/earth.world';

async function onPage(browser, lang, init, f) {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, offline: true, locale: lang });
  const page = await ctx.newPage(), problems = [], dialogs = { answers: [], seen: [] };
  if (init) await page.addInitScript(init);
  page.on('console', (m) => { if (m.type() === 'error') problems.push(`console: ${m.text()}`); });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('request', (r) => { if (/^(https?|wss?):/i.test(r.url())) problems.push(`network: ${r.url()}`); });
  page.on('dialog', (d) => { dialogs.seen.push(d.message()); void (dialogs.answers.shift() === false ? d.dismiss() : d.accept()); });
  try {
    const r = await f(page, dialogs);
    return problems.length ? { reason: problems[0], text: r.text } : r;
  } finally {
    await ctx.close().catch(() => {});
  }
}

export async function fineChecks(browser, file, lang, root) {
  const url = pathToFileURL(file).href + `?lang=${lang}`;
  const a = await onPage(browser, lang, null, (p, d) => editing(p, d, url, root));
  if (a.reason) return a;
  const limit = () => {
    for (const C of [window.WebGLRenderingContext, window.WebGL2RenderingContext]) {
      const get = C.prototype.getParameter;
      C.prototype.getParameter = function (k) { return k === 0x0d33 ? 2048 : get.call(this, k); }; // MAX_TEXTURE_SIZE
    }
  };
  const b = await onPage(browser, lang, limit, (p, d) => smallGpu(p, d, url, root));
  return { reason: b.reason, text: `${a.text}  ${b.text}` };
}

const helpers = (page) => {
  const ev = (f, a) => page.evaluate(f, a);
  const h = {
    ev,
    async boot() {
      await page.waitForFunction(() => !!window.__app?.docs, null, { timeout: 30000 });
      await page.click('#tabs button[data-tab="karte"]');
      await page.waitForFunction(() => !!window.__demiurg?.karte && !!window.__demiurg?.editor, null, { timeout: 30000 });
    },
    async open(path) {
      const [fc] = await Promise.all([page.waitForEvent('filechooser', { timeout: 15000 }), page.click('[data-doc="open"]')]);
      await fc.setFiles(path);
      await page.waitForFunction(() => window.__app.docs.state.name === 'earth.world', null, { timeout: 15000 });
      await h.quiet();
    },
    /** Waits until no model run is under way. */
    async quiet() {
      await page.waitForTimeout(100);
      await page.waitForFunction(() => !window.__app.store.busy, null, { timeout: 60000 });
    },
    world: () => ev(() => {
      const st = window.__app.store, w = st.world, s = window.__demiurg.editor.session();
      return {
        size: `${w.width}x${w.height}`, ocean: s.stats().ocean, undo: s.undo.canUndo, ...window.__app.docs.state,
        cell: document.querySelector('[data-doc="cell"]')?.textContent ?? '', refine: getComputedStyle(document.querySelector('[data-edit="refine"]')).display !== 'none',
      };
    }),
    hashes: () => ev(() => window.__demiurg.editor.hash() + '|' + window.__demiurg.editor.regionHash()),
    fly: (lat, lon, distance = 3.2) => ev(([a, b, d]) => window.__demiurg.karte.flyTo(a, b, { durationMs: 0, distance: d }), [lat, lon, distance]),
    radius: (km) => page.$eval('[data-edit="radius"]', (s, v) => { s.value = v; s.dispatchEvent(new Event('input', { bubbles: true })); }, String(km)),
    /** Two frames, then until the whole-map redraw is through (the picture does not change any more). */
    async settle() {
      await ev(async () => {
        const img = () => { const d = window.__demiurg.karte.mapTex.image.data; let x = 0; for (let k = 0; k < d.length; k += 4099) x = (Math.imul(x, 31) + d[k]) | 0; return x; };
        const frames = (n) => new Promise((r) => { const f = () => (n-- ? requestAnimationFrame(f) : r()); f(); });
        for (let last = NaN, now; ; last = now) { await frames(12); if ((now = img()) === last) return; }
      });
    },
    async drag(lat, lon) {
      await page.locator('.three-wrap canvas').first().scrollIntoViewIfNeeded();
      await h.fly(lat, lon);
      const b = await page.locator('.three-wrap canvas').first().boundingBox(), y = b.y + b.height / 2;
      await page.mouse.move(b.x + b.width * 0.4, y);
      await page.mouse.down();
      await page.mouse.move(b.x + b.width * 0.6, y, { steps: 40 });
      await page.mouse.up();
      await page.waitForTimeout(100);
    },
    /** Colour of the texture at a point, as the compositor wrote it: land, ocean or other. */
    kind: (lat, lon) => ev(([la, lo]) => {
      const m = window.__demiurg.karte.mapTex.image, j = Math.floor(((90 - la) / 180) * m.height), i = Math.floor(((lo + 180) / 360) * m.width), q = 4 * (j * m.width + i);
      return m.data[q] > m.data[q + 2] + 20 ? 'land' : m.data[q + 2] > m.data[q] + 20 ? 'ocean' : 'other';
    }, [lat, lon]),
  };
  return h;
};

/** Moves the sea-level slider by mouse for about a second; returns the frame intervals, ms, sorted. */
async function seaDrag(page, h) {
  const s = page.locator('[data-edit="sea"]');
  await s.scrollIntoViewIfNeeded();
  const b = await s.boundingBox(), y = b.y + b.height / 2;
  await page.mouse.move(b.x + b.width / 2, y);
  await h.ev(() => {
    const f = (window.__frames = []), lines = (window.__levels = new Set());
    const info = [...document.querySelectorAll('p.note')].find((p) => /2[.,]880 × 1[.,]440.*°/.test(p.textContent));
    window.__framesOn = true;
    const tick = (t) => { f.push(t); lines.add(info?.textContent); if (window.__framesOn) requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  });
  await page.waitForTimeout(100);
  await page.mouse.down();
  for (let k = 0; k <= 60; k++) {
    await page.mouse.move(b.x + b.width * (0.5 + 0.12 * Math.sin((k / 60) * 2 * Math.PI + 0.3)), y);
    await page.waitForTimeout(12);
  }
  await page.mouse.up();
  const t = await h.ev(() => { window.__framesOn = false; return window.__frames; });
  return t.slice(1).map((x, k) => x - t[k]).sort((p, q) => p - q);
}

async function editing(page, dialogs, url, root) {
  const h = helpers(page), fail = (reason, text) => ({ reason, text });
  let text = '';
  await page.goto(url);
  await h.boot();

  // 1. Neu with the fine grid
  await page.click('[data-doc="new"]');
  const pre = await h.ev(() => document.querySelector('[data-grid]:checked')?.dataset.grid);
  await page.click('[data-doc="cancel"]');
  const kept = await h.world();
  await page.click('[data-doc="new"]');
  await page.click('[data-grid="fine"]');
  await page.click('[data-doc="create"]');
  const w1 = await h.world();
  text += `preselected ${pre}, Neu fine ${w1.size} "${w1.cell}"`;
  if (pre !== 'normal' || kept.size !== '1440x720') return fail(`preselected ${pre}, after Abbrechen the world is ${kept.size}`, text);
  if (w1.size !== '2880x1440' || w1.ocean !== 1 || w1.dirty) return fail(`Neu with the fine grid made ${w1.size}, ocean ${w1.ocean}, dirty ${w1.dirty}`, text);
  if (!/0[.,]125°.*14 km/.test(w1.cell)) return fail(`cell size in the document bar: "${w1.cell}"`, text);

  // 2. refine the Earth
  await h.open(join(root, FIXTURE));
  const before = await h.world();
  dialogs.seen.length = 0;
  dialogs.answers.push(false);
  await page.click('[data-edit="refine"]');
  const declined = await h.world();
  await page.click('[data-edit="refine"]');
  const w2 = await h.world();
  await h.quiet();
  text += `  refine ${before.size}->${w2.size} land ${(100 * (1 - before.ocean)).toFixed(3)}->${(100 * (1 - w2.ocean)).toFixed(3)} % dirty ${w2.dirty}`;
  if (dialogs.seen.length !== 2 || declined.size !== before.size || declined.dirty) return fail(`Raster verfeinern asked ${dialogs.seen.length} times (expected 2); declined: ${declined.size}, dirty ${declined.dirty}`, text);
  if (!/2[.,]880 × 1[.,]440/.test(dialogs.seen[0]) || !/14 .*28/.test(dialogs.seen[0])) return fail(`the question does not name the grids: "${dialogs.seen[0]}"`, text);
  if (w2.size !== '2880x1440' || Math.abs(w2.ocean - before.ocean) > 1e-9 || w2.name !== 'earth.world' || !w2.dirty || w2.undo || w2.refine) return fail(`after refining: ${JSON.stringify(w2)}`, text);
  if (await h.ev(() => window.__app.store.error)) return fail('the climate run after refining failed', text);

  // 3. the brush
  await page.click('[data-tool="land"]');
  await h.radius(800);
  const n0 = await h.ev(() => window.__demiurg.editor.timings.length);
  await h.drag(-20, -110);
  const t = await h.ev((n) => window.__demiurg.editor.timings.slice(n).sort((p, q) => p - q), n0);
  const median = t[t.length >> 1] ?? NaN;
  text += `  stamp+compose median ${median.toFixed(2)} ms max ${(t[t.length - 1] ?? NaN).toFixed(1)} (${t.length})`;
  if (!(t.length >= 8) || (TIMED && !(median < MEDIAN_MS))) return fail(`median stamp plus compose ${median.toFixed(2)} ms over ${t.length} events (max ${MEDIAN_MS} ms, at least 8 events)`, text);

  // 4. the sea level
  await page.waitForTimeout(400); // the map hash of the stroke
  const f = await seaDrag(page, h);
  const max = f[f.length - 1];
  await h.settle();
  const seaOk = await h.ev(() => {
    // the picture, sliced over frames, against one composed whole (the world set again rebuilds it), byte for byte
    const st = window.__app.store, sliced = window.__demiurg.karte.mapTex.image.data.slice();
    st.setWorld(st.world);
    const whole = window.__demiurg.karte.mapTex.image.data;
    let bad = 0;
    for (let k = 0; k < whole.length; k++) if (whole[k] !== sliced[k]) bad++;
    return { sea: st.world.seaLevelM, bad, fresh: whole !== sliced && whole.length === sliced.length };
  });
  text += `  sea drag to ${seaOk.sea} m: ${f.length} frames, median ${f[f.length >> 1]?.toFixed(1)} max ${max?.toFixed(1)} ms, ${seaOk.bad} bytes off the whole picture`;
  const levels = await h.ev(() => window.__levels.size);
  text += `, ${levels} levels named`;
  if (levels < 10) return fail(`the line below the map named only ${levels} levels during the drag`, text);
  if (seaOk.sea === 0) return fail('the slider drag did not move the sea level', text);
  if (!(f.length > 20)) return fail(`only ${f.length} frames during the sea-level drag`, text);
  if (seaOk.bad || !seaOk.fresh) return fail('after the sea-level drag rows of an older level are left in the picture', text);
  if (TIMED && !(max <= FRAME_MS)) return fail(`a frame of ${max.toFixed(1)} ms during the sea-level drag (max ${FRAME_MS})`, text);

  // 5. a region
  await page.fill('[data-region-new]', 'Testland');
  await page.click('[data-region-action="new"]');
  await page.click('[data-tool="fill"]');
  await page.locator('.three-wrap canvas').first().scrollIntoViewIfNeeded();
  await h.fly(-25, 134); // Australia
  const cb = await page.locator('.three-wrap canvas').first().boundingBox();
  await page.mouse.click(cb.x + cb.width / 2, cb.y + cb.height / 2);
  await page.waitForTimeout(300);
  await h.fly(60, -60);
  await page.click('[data-region="testland"] [data-region-action="show"]');
  await page.waitForTimeout(900);
  const reg = await h.ev(() => {
    const st = window.__app.store.world, m = st.regionMap, W = st.width, d = window.__demiurg.karte.mapTex.image.data;
    const v = window.__demiurg.karte.view(), s = [...window.__demiurg.editor.session().regionStats().values()][0];
    const label = document.querySelector('[data-region-label="testland"]');
    let edge = -1, inner = -1;
    for (let k = W; k < m.length - W; k++) if (m[k]) { if (edge < 0 && !m[k - 1]) edge = k; if (inner < 0 && m[k - 1] && m[k + 1] && m[k - W] && m[k + W]) inner = k; }
    const px = (k) => [...d.slice(4 * k, 4 * k + 3)];
    return { cells: s?.cells ?? 0, off: s ? Math.hypot(v.latDeg - s.latDeg, (v.lonDeg - s.lonDeg) * Math.cos((s.latDeg * Math.PI) / 180)) : 999, label: !!label && getComputedStyle(label).display !== 'none', edge: px(edge), inner: px(inner) };
  });
  const contrast = Math.max(...reg.edge.map((v, q) => Math.abs(v - reg.inner[q])));
  text += `  region ${reg.cells} cells, label ${reg.label}, Zeigen off by ${reg.off.toFixed(2)}°, border contrast ${contrast}`;
  if (!(reg.cells > 1000) || !reg.label || !(reg.off < 1) || !(contrast > 40)) return fail('fill, label, border or Zeigen of a region failed on the fine grid', text);

  const hint = () => h.ev(() => [...document.querySelectorAll('p.note')].map((p) => p.textContent).find((s) => /2[.,]880 × 1[.,]440/.test(s) && / km/.test(s)) ?? '');
  const setRadius = (v) => h.ev((r) => { const s = window.__app.store; s.params.planet.radiusRE = r; s.emit(); }, v);
  const h1 = await hint(), radius = await h.ev(() => window.__app.store.params.planet.radiusRE);
  await setRadius(2 * radius);
  await page.waitForTimeout(100);
  const h2 = await hint();
  await setRadius(radius);
  if (!/14 km/.test(h1) || !/28 km/.test(h2)) return fail(`the region hint does not follow the radius: "${h1}" -> "${h2}"`, text);

  // 6. the draft
  const want = await h.hashes();
  const ms = await h.ev(async () => { const t0 = performance.now(); await window.__app.docs.flushDraft(); return performance.now() - t0; });
  await page.reload();
  await h.boot();
  await page.waitForFunction(() => window.__app.store.world.height === 1440, null, { timeout: 15000 }).catch(() => {});
  const back = await h.hashes();
  text += `  draft ${ms.toFixed(0)} ms, reload ${back === want ? 'restored' : 'DIFFERS'}`;
  if (back !== want) return fail('after a reload the draft does not have the hashes of before', text);
  return { reason: null, text };
}

async function smallGpu(page, _dialogs, url, root) {
  const h = helpers(page), fail = (reason, text) => ({ reason, text });
  await page.goto(url);
  await h.boot();
  await h.open(join(root, FIXTURE));
  await page.click('[data-edit="refine"]');
  await h.quiet();
  const s = await h.ev(() => {
    const m = window.__demiurg.karte.mapTex.image;
    return { limit: window.__demiurg.karte.maxTextureSize, shown: `${m.width}x${m.height}`, world: window.__app.store.world.width };
  });
  const kinds = async () => [await h.kind(23, 10), await h.kind(0, -140)].join('/'); // Sahara, Pacific
  const first = await kinds();
  await page.click('[data-tool="land"]');
  await h.radius(800);
  await h.drag(0, -140);
  const painted = await kinds();
  await page.$eval('[data-edit="sea"]', (e) => { for (const type of ['input', 'change']) { e.value = '2000'; e.dispatchEvent(new Event(type, { bubbles: true })); } });
  await h.settle();
  const drowned = await kinds();
  const text = `texture limit ${s.limit}: world ${s.world} shown ${s.shown} Sahara/Pacific ${first}, painted ${painted}, sea +2000 m ${drowned}`;
  if (s.limit !== 2048 || s.world !== 2880 || s.shown !== '2048x1024') return fail(`with a texture limit of 2048 the map is shown as ${s.shown} (limit read ${s.limit})`, text);
  if (first !== 'land/ocean' || painted !== 'land/land' || drowned !== 'ocean/ocean') return fail('the resampled map does not follow the world', text);
  return { reason: null, text };
}
