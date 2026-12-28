// Smoke checks of the Karte tab (called by scripts/smoke.mjs while the tab is open). Pixel probes on the rendered
// globe through window.__demiurg.karte and window.__app.store:
//   1. the v1 fixture is loaded with store.loadWorld; the camera flies over a land cell inside the fixture continent
//      (all 8 neighbours land) and over an open-ocean cell: the canvas centre must be land colour (orange: red > blue)
//      and ocean colour (blue > red);
//   2. a uniform land map: a strip across longitude 180 shows no colour step;
//   3. rows edited in place + store.worldRowsChanged: a few rows go up as a partial upload ('rows') and change the
//      centre; changing every row falls back to a full upload ('full');
// and finally (also after a failure) restores the world the app had. Returns { reason, text } like the globe checks.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** Hide everything but the canvas for a pixel probe (labels lie over it as HTML). */
const HIDE = '#view * { visibility: hidden !important } #view canvas { visibility: visible !important }';

export async function karteChecks(page, root) {
  try {
    return await probes(page, root);
  } finally {
    // put back the world the app had, also when a probe failed early
    await page.evaluate(() => window.__smokeKarteWorld && window.__app.store.setWorld(window.__smokeKarteWorld)).catch(() => {});
  }
}

async function probes(page, root) {
  const bytes = [...readFileSync(join(root, 'tests/fixtures/v1-mini.world'))];
  const frames = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  /** Mean RGB of a w×h pixel box at offset (dx, dy) from the canvas centre, CSS px. */
  const probe = async (dx = 0, dy = 0, w = 6, h = 6) => {
    await frames();
    const b = await page.locator('.three-wrap canvas').first().boundingBox();
    const png = await page.screenshot({ clip: { x: b.x + b.width / 2 + dx - w / 2, y: b.y + b.height / 2 + dy - h / 2, width: w, height: h }, style: HIDE });
    return page.evaluate(async (b64) => {
      const img = new Image(); img.src = 'data:image/png;base64,' + b64; await img.decode();
      const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
      const g = c.getContext('2d'); g.drawImage(img, 0, 0);
      const d = g.getImageData(0, 0, c.width, c.height).data, cols = [];
      for (let x = 0; x < c.width; x++) {
        const s = [0, 0, 0];
        for (let y = 0; y < c.height; y++) for (let q = 0; q < 3; q++) s[q] += d[4 * (y * c.width + x) + q];
        cols.push(s.map((v) => v / c.height));
      }
      return cols; // mean colour per pixel column
    }, png.toString('base64'));
  };
  const mean = (cols) => [0, 1, 2].map((q) => cols.reduce((a, c) => a + c[q], 0) / cols.length);
  const kind = (rgb) => (rgb[0] > rgb[2] + 20 ? 'land' : rgb[2] > rgb[0] + 20 ? 'ocean' : `other(${rgb.map(Math.round).join(',')})`);
  const fly = (lat, lon) => page.evaluate(([a, b]) => window.__demiurg.karte.flyTo(a, b, { durationMs: 0 }), [lat, lon]);

  const setup = await page.evaluate((arr) => {
    const v = window.__demiurg?.karte, st = window.__app.store;
    if (!v) return { err: 'window.__demiurg.karte missing' };
    window.__smokeKarteWorld = st.world;
    const warnings = st.loadWorld(new Uint8Array(arr));
    const w = st.world, W = w.width, H = w.height, land = (i, j) => w.elevation[j * W + ((i + W) % W)] > w.seaLevelM;
    const all = (i, j, want) => { for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) if (land(i + di, j + dj) !== want) return false; return true; };
    const ll = (i, j) => [90 - (j + 0.5) * (180 / H), -180 + (i + 0.5) * (360 / W)];
    let L = null, O = null;
    for (let j = 2; j < H - 2 && !(L && O); j++) for (let i = 0; i < W; i++) {
      if (!L && all(i, j, true)) L = ll(i, j);
      if (!O && Math.abs(90 - (j + 0.5) * (180 / H)) < 60 && all(i, j, false)) O = ll(i, j);
    }
    return { warnings: warnings.length, size: `${W}x${H}`, L, O };
  }, bytes);
  if (setup.err) return { reason: setup.err, text: '' };
  if (!setup.L || !setup.O) return { reason: `fixture ${setup.size}: no inland or open-ocean cell found`, text: '' };
  await fly(...setup.L);
  const land = kind(mean(await probe()));
  await fly(...setup.O);
  const ocean = kind(mean(await probe()));
  let text = `fixture ${setup.size} land@${setup.L.map((v) => v.toFixed(1)).join(',')} ${land} ocean@${setup.O.map((v) => v.toFixed(1)).join(',')} ${ocean}`;
  if (land !== 'land' || ocean !== 'ocean') return { reason: `fixture probes: ${land}/${ocean}, expected land/ocean`, text };

  // Uniform land map, camera over (0°, 180°): a strip across the seam must be one colour
  await page.evaluate(() => {
    const st = window.__app.store, w = st.world;
    st.setWorld({ ...w, elevation: new Int16Array(w.width * w.height).fill(1200), regionMap: new Uint16Array(w.width * w.height) });
  });
  await fly(0, 180);
  const strip = await probe(0, 0, 60, 4);
  const m = mean(strip), step = Math.max(...strip.map((c) => Math.max(...c.map((v, q) => Math.abs(v - m[q])))));
  text += ` seam step ${step.toFixed(1)}`;
  if (kind(m) !== 'land' || step > 3) return { reason: `uniform land map across 180°: ${kind(m)}, largest colour deviation ${step.toFixed(1)} (max 3)`, text };

  // Partial upload: four rows around the equator turn to deep ocean, announced 30 times in one frame (a brush sends
  // many events over the same rows): distinct rows count, so this stays a row upload
  const up = await page.evaluate(() => {
    const st = window.__app.store, w = st.world, j0 = w.height / 2 - 2, j1 = w.height / 2 + 2;
    w.elevation.fill(-5000, j0 * w.width, j1 * w.width);
    for (let n = 0; n < 30; n++) st.worldRowsChanged(j0, j1);
    return window.__demiurg.karte.lastUpload;
  });
  const afterRows = kind(mean(await probe()));
  // Every row changed: back to land, as one full upload
  const full = await page.evaluate(() => {
    const st = window.__app.store, w = st.world;
    w.elevation.fill(800);
    st.worldRowsChanged(0, w.height);
    return window.__demiurg.karte.lastUpload;
  });
  const afterFull = kind(mean(await probe()));
  text += ` rows ${up}->${afterRows} all ${full}->${afterFull}`;
  if (up !== 'rows' || afterRows !== 'ocean' || full !== 'full' || afterFull !== 'land') {
    return { reason: `row updates: ${up}->${afterRows}, ${full}->${afterFull}; expected rows->ocean, full->land`, text };
  }
  return { reason: null, text };
}
