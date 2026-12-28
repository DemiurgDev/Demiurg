// Smoke checks of the climate layers of the Karte tab (called by scripts/smoke.mjs after the editor checks, which
// leave the app's all-ocean world behind).
//   1. a block of land is put on the app's world and the climate is run: the store then holds fields for that
//      map (not stale), built in well under a second;
//   2. each layer button [data-layer] puts its layer on the globe: over the land the canvas centre is terrain
//      orange, then another colour on the temperature layer, another on the zone layer, and land grey on the
//      sea-ice layer; legend, month buttons [data-month] and the note with the station RMSE are there; the two
//      experimental moisture layers show blue and a zone colour, no month buttons, the panel
//      [data-panel="not-captured"] and, because this world is 97 % sea, the warning [data-warn="ocean-share"];
//      the panel is gone on the other layers;
//   3. an edit under a climate layer switches back to the terrain;
//   4. syncParams (what a save calls) writes a cache keyed by the world's input hash, and replaces a cache of
//      another version found on the world;
//   5. after a map edit the fields are stale: a climate layer then shows the button [data-action="fields-run"],
//      and a click on it runs the model and brings fields for the edited map.
// Returns { reason, text } like the other checks; puts back the world the app had and the terrain layer.
import { readFileSync } from 'node:fs';

// CACHE_MODEL_VERSION as the source has it: a recalibration raises it, and check 4 must follow without an edit here.
const MODEL_VERSION = Number(/CACHE_MODEL_VERSION = (\d+)/.exec(readFileSync(new URL('../../src/climate2d/cache.ts', import.meta.url), 'utf8'))?.[1]);
const HIDE = '#view * { visibility: hidden !important } #view canvas { visibility: visible !important }';

export async function layerChecks(page) {
  try {
    return await checks(page);
  } finally {
    await page.evaluate(() => {
      const s = window.__app.store;
      s.ui.karteLayer = 'terrain';
      if (window.__smokeLayersWorld) { s.setWorld(window.__smokeLayersWorld); s.recompute(0); }
    }).catch(() => {});
    for (let k = 0; k < 300 && (await page.evaluate(() => window.__app.store.busy).catch(() => false)); k++) await page.waitForTimeout(100);
  }
}

async function checks(page) {
  const ev = (f, a) => page.evaluate(f, a);
  const frames = () => ev(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  let text = 'layers';
  /** Mean RGB of a 6×6 px box at the canvas centre. */
  const centre = async () => {
    await frames();
    const b = await page.locator('.three-wrap canvas').first().boundingBox();
    const png = await page.screenshot({ clip: { x: b.x + b.width / 2 - 3, y: b.y + b.height / 2 - 3, width: 6, height: 6 }, style: HIDE });
    return ev(async (b64) => {
      const img = new Image(); img.src = 'data:image/png;base64,' + b64; await img.decode();
      const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
      const g = c.getContext('2d'); g.drawImage(img, 0, 0);
      const d = g.getImageData(0, 0, c.width, c.height).data, s = [0, 0, 0];
      for (let k = 0; k < d.length; k += 4) for (let q = 0; q < 3; q++) s[q] += d[k + q];
      return s.map((v) => Math.round(v / (d.length / 4)));
    }, png.toString('base64'));
  };
  const pick = async (layer) => {
    await page.click(`[data-layer="${layer}"]`);
    return ev(() => ({
      layer: window.__app.store.ui.karteLayer, on: document.querySelector('[data-layer].on')?.dataset.layer,
      months: document.querySelectorAll('[data-month]').length, legend: document.querySelector('#view .three-wrap + .controls-row')?.textContent ?? '',
      note: [...document.querySelectorAll('#view p.note')].map((p) => p.textContent).join(' | '),
    }));
  };

  // a world of its own: a block of land 30..60° N, 30° W..30° E, 300 m high, on the app's (all-ocean) world
  const st = await ev(async () => {
    const s = window.__app.store, w0 = s.world, W = w0.width, H = w0.height;
    window.__smokeLayersWorld = w0;
    const elevation = w0.elevation.slice();
    for (let j = Math.round(H / 6); j < Math.round(H / 3); j++) for (let i = Math.round((W * 150) / 360); i < Math.round((W * 210) / 360); i++) elevation[j * W + i] = w0.seaLevelM + 300;
    s.setWorld({ ...w0, elevation });
    s.recompute(0);
    const t0 = performance.now();
    while (performance.now() - t0 < 60000) {
      await new Promise((r) => setTimeout(r, 100));
      if (!s.busy && s.fields && !s.fieldsStale && s.fields.d.landCells.some((n) => n > 0)) break;
    }
    return { fields: !!s.fields, stale: s.fieldsStale, ms: s.fields?.ms ?? null, global: s.result?.globalMeanT, busy: s.busy };
  });
  if (!st.fields || st.busy) return { reason: 'no 2D fields in the store after a run on a map with land', text };
  if (st.stale) return { reason: 'the 2D fields are stale although the map is the map of the run', text };
  text += ` fields ${Math.round(st.ms)} ms`;
  if (!(st.ms < 1000)) return { reason: `the fields took ${st.ms} ms (max 1000)`, text };
  await ev(() => window.__demiurg.karte.flyTo(45, 0, { durationMs: 0 }));

  const terrain = await centre();
  if (!(terrain[0] > terrain[2] + 20)) return { reason: `terrain layer over land is rgb(${terrain}), expected orange`, text };
  const t = await pick('temp');
  const temp = await centre();
  text += ` temp rgb(${temp})`;
  if (t.layer !== 'temp' || t.on !== 'temp') return { reason: `after the Temperatur button the layer is ${t.layer} (button on: ${t.on})`, text };
  if (t.months !== 12) return { reason: `the temperature layer shows ${t.months} month buttons, expected 12`, text };
  if (!/°C/.test(t.legend)) return { reason: `the temperature legend reads "${t.legend.slice(0, 60)}"`, text };
  if (!/RMSE/.test(t.note)) return { reason: 'the temperature note does not state the station RMSE', text };
  if (temp.join() === terrain.join()) return { reason: 'the temperature layer did not change the globe', text };
  await page.click('[data-month="6"]');
  const m6 = await ev(() => [window.__app.store.ui.karteMonth, document.querySelector('[data-month].on')?.dataset.month]);
  if (m6[0] !== 6 || m6[1] !== '6') return { reason: `month button 7 gives month ${m6[0]} (button on: ${m6[1]})`, text };

  const z = await pick('zone');
  const zone = await centre();
  text += ` zone rgb(${zone})`;
  if (z.layer !== 'zone' || z.months !== 0) return { reason: `zone layer: layer ${z.layer}, ${z.months} month buttons (expected none)`, text };
  if (zone.join() === temp.join() || zone.join() === terrain.join()) return { reason: 'the zone layer did not change the globe', text };
  const i = await pick('ice');
  const ice = await centre();
  text += ` ice-land rgb(${ice})`;
  if (i.layer !== 'ice' || i.months !== 12) return { reason: `ice layer: layer ${i.layer}, ${i.months} month buttons`, text };
  if (!(Math.abs(ice[0] - ice[2]) < 12 && Math.abs(ice[0] - ice[1]) < 12)) return { reason: `land on the sea-ice layer is rgb(${ice}), expected grey`, text };

  if (await ev(() => !!document.querySelector('[data-panel="not-captured"]'))) return { reason: 'the sea-ice layer shows the panel of the moisture layers', text };

  // the experimental moisture layers: index (sequential blue), then the zones with steppe and desert
  const panel = () => ev(() => ({
    items: document.querySelectorAll('[data-panel="not-captured"] li').length,
    warn: document.querySelector('[data-warn="ocean-share"]')?.textContent ?? '',
    share: (() => { const s = window.__app.store.fields.d.src; let sea = 0; for (let k = 0; k < s.elevation.length; k++) if (!(s.elevation[k] > s.seaLevelM)) sea++; return sea / s.elevation.length; })(),
  }));
  const mo = await pick('moist');
  const moist = await centre();
  const mp = await panel();
  text += ` moist rgb(${moist})`;
  if (mo.layer !== 'moist' || mo.on !== 'moist' || mo.months !== 0) return { reason: `moisture layer: layer ${mo.layer} (button on: ${mo.on}), ${mo.months} month buttons (expected none)`, text };
  if (!/Feuchteindex|Moisture index/.test(mo.legend)) return { reason: `the moisture legend reads "${mo.legend.slice(0, 60)}"`, text };
  if (!/experiment/.test(mo.note)) return { reason: 'the moisture note does not say that the layer is experimental', text };
  if (!(moist[2] > moist[0] + 15)) return { reason: `land on the moisture layer is rgb(${moist}), expected a blue of the index ramp`, text };
  if (mp.items < 5) return { reason: `the panel "Nicht erfasst" lists ${mp.items} items (expected at least 5)`, text };
  if (!(mp.share > 0.95) || !/95/.test(mp.warn)) return { reason: `this world is ${(mp.share * 100).toFixed(0)} % sea cells, but the warning for more than 95 % sea reads "${mp.warn.slice(0, 60)}"`, text };
  const dz = await pick('dryzone');
  const dry = await centre();
  const dp = await panel();
  text += ` dryzone rgb(${dry}) panel ${dp.items} items, sea warning`;
  if (dz.layer !== 'dryzone' || dz.months !== 0) return { reason: `dry-zone layer: layer ${dz.layer}, ${dz.months} month buttons (expected none)`, text };
  if (!/Steppe/.test(dz.legend)) return { reason: `the dry-zone legend reads "${dz.legend.slice(0, 80)}"`, text };
  if (dry.join() === moist.join() || dry.join() === terrain.join()) return { reason: 'the dry-zone layer did not change the globe', text };
  if (dp.items < 5 || !dp.warn) return { reason: 'the dry-zone layer shows no panel "Nicht erfasst" or no sea-share warning', text };

  // an edit under a climate layer: back to the terrain, so that the brush is visible
  const back = await ev(() => { const s = window.__app.store; s.worldRowsChanged(10, 11); return [s.ui.karteLayer, document.querySelector('[data-layer].on')?.dataset.layer]; });
  const again = await centre();
  text += ` edit->${back[0]}`;
  if (back[0] !== 'terrain' || back[1] !== 'terrain') return { reason: `an edit under the dry-zone layer leaves layer ${back[0]} (button on: ${back[1]})`, text };
  if (!(again[0] > again[2] + 20)) return { reason: `after the edit the globe is rgb(${again}), expected terrain orange`, text };

  const cache = await ev(() => {
    const s = window.__app.store;
    s.syncParams();
    const c = s.world.cache;
    return { hash: c?.inputHash ?? null, want: s.resultInputHash, w: typeof c?.w?.data === 'string' ? c.w.data.length : 0, nb: c?.bands?.nb ?? null };
  });
  text += ` cache ${cache.hash === cache.want ? 'keyed' : 'MISSING'} w ${cache.w} chars`;
  if (!cache.hash || cache.hash !== cache.want) return { reason: `the world's cache is keyed ${cache.hash}, the result's input is ${cache.want}`, text };
  if (!(cache.w > 1000) || cache.nb !== 90) return { reason: 'the cache holds no w raster or no band tables', text };
  const junk = await ev(() => {
    const s = window.__app.store;
    s.world.cache = { version: 1, modelVersion: 0, inputHash: s.resultInputHash, bands: 'junk' };
    s.syncParams();
    return s.world.cache?.modelVersion;
  });
  if (junk !== MODEL_VERSION) return { reason: 'a save keeps a cache of another model version that carries the right input hash', text };

  // an edit: the fields are those of the map before it, and the layer offers its own run
  const stale = await ev(async () => {
    const s = window.__app.store, w = s.world;
    for (let i = 0; i < 40; i++) w.elevation[Math.round(w.height / 2) * w.width + i] = w.seaLevelM + 500;
    s.mapEdited();
    await new Promise((r) => setTimeout(r, 400));
    s.syncParams();
    return { stale: s.fieldsStale, cache: !!s.world.cache };
  });
  if (!stale.stale || stale.cache) return { reason: `after a map edit: fields stale ${stale.stale}, cache on the world ${stale.cache}; expected stale and no cache`, text };
  await page.click('[data-layer="temp"]');
  const offered = await ev(() => [!!document.querySelector('[data-action="fields-run"]'), [...document.querySelectorAll('#view p.note')].some((p) => /Stand davor|state before/.test(p.textContent))]);
  if (!offered[0] || !offered[1]) return { reason: `stale fields under the temperature layer: run button ${offered[0]}, note ${offered[1]}`, text };
  await page.click('[data-action="fields-run"]');
  const rerun = await ev(async () => {
    const s = window.__app.store, t0 = performance.now();
    while (performance.now() - t0 < 60000) {
      await new Promise((r) => setTimeout(r, 100));
      if (!s.busy && s.fields && !s.fieldsStale) break;
    }
    await new Promise((r) => setTimeout(r, 200));
    return { stale: s.fieldsStale, fields: !!s.fields, button: !!document.querySelector('[data-action="fields-run"]'), layer: s.ui.karteLayer };
  });
  text += ` run-button ${rerun.fields && !rerun.stale ? 'rebuilds' : 'FAILS'}`;
  if (!rerun.fields || rerun.stale || rerun.button || rerun.layer !== 'temp') return { reason: `after "Klima rechnen": fields ${rerun.fields}, stale ${rerun.stale}, button still there ${rerun.button}, layer ${rerun.layer}`, text };
  return { reason: null, text };
}
