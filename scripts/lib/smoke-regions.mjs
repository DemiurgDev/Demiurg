// Smoke checks of the regions on the Karte tab (M12), called by scripts/smoke.mjs after the editor checks, with real
// mouse input and the region table's buttons:
//   1. a world with one continent (lat −30..50°, lon −30..70°) is made the world; "Neue Region" with the name
//      Testland adds the row [data-region="testland"], active;
//   2. the Region tool (radius 800 km, nur Land) drags across the globe: the region has cells, all of them on land,
//      a label node [data-region-label="testland"] is shown, and the climate is not marked stale;
//   3. after turning the camera away, "Zeigen" (flyToRegion) puts the camera's sub-point within 1° of the region's
//      snapped centroid;
//   4. "Löschen" removes the row, the label and the cells; Ctrl+Z restores the regions hash (raster and table), the
//      row and the label.
// Save and load of the table and raster are part of the docs checks (scripts/lib/smoke-docs.mjs). Finally (also after
// a failure) puts back the world and the Drehen tool. Returns { reason, text }.
const CENTRE_DEG = 1;

export async function regionChecks(page) {
  await page.evaluate(() => { window.__smokeRegionWorld = window.__app.store.world; });
  try {
    return await checks(page);
  } finally {
    await page.click('[data-tool="view"]').catch(() => {});
    await page.evaluate(() => {
      if (window.__smokeRegionWorld) window.__app.store.setWorld(window.__smokeRegionWorld);
    }).catch(() => {});
  }
}

async function checks(page) {
  const ev = (f, a) => page.evaluate(f, a);
  const fail = (reason, text) => ({ reason, text });
  const setup = await ev(() => {
    const st = window.__app.store, w = st.world, n = w.width * w.height;
    if (!window.__demiurg?.editor) return 'window.__demiurg.editor missing';
    const elevation = new Int16Array(n).fill(-3800);
    for (let j = 0; j < w.height; j++) {
      const lat = 90 - ((j + 0.5) * 180) / w.height;
      if (lat < -30 || lat > 50) continue;
      for (let i = 0; i < w.width; i++) {
        const lon = -180 + ((i + 0.5) * 360) / w.width;
        if (lon > -30 && lon < 70) elevation[j * w.width + i] = 500;
      }
    }
    const doc = { ...w, seaLevelM: 0, elevation, regionMap: new Uint16Array(n), regions: [] };
    delete doc.retiredRegionIds;
    st.setWorld(doc);
    return null;
  });
  if (setup) return fail(setup, '');
  let text = 'regions';
  await page.fill('[data-region-new]', 'Testland');
  await page.click('[data-region-action="new"]');
  await page.waitForSelector('[data-region="testland"].on', { timeout: 3000 }).catch(() => {});
  if (!(await page.$('[data-region="testland"].on'))) return fail('"Neue Region" did not add an active row for testland', text);

  // 2. paint across the globe with the land lock
  const canvas = page.locator('.three-wrap canvas').first();
  await canvas.scrollIntoViewIfNeeded();
  await ev(() => window.__demiurg.karte.flyTo(15, 20, { durationMs: 0, distance: 3.2 }));
  await page.click('[data-tool="region"]');
  await page.$eval('[data-edit="radius"]', (s) => { s.value = '800'; s.dispatchEvent(new Event('input', { bubbles: true })); });
  const lock = await page.$eval('[data-edit="land-only"]', (c) => c.checked);
  if (!lock) await page.check('[data-edit="land-only"]');
  await page.waitForTimeout(200);
  const b = await canvas.boundingBox();
  const dx = Math.min(b.width, b.height) * 0.3;
  await page.mouse.move(b.x + b.width / 2 - dx, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2 + dx, b.y + b.height / 2, { steps: 30 });
  await page.mouse.up();
  await page.waitForTimeout(400);
  const painted = await ev(() => {
    const st = window.__app.store, w = st.world, s = window.__demiurg.editor.session();
    const r = w.regions.find((x) => x.id === 'testland'), stat = r && s.regionStats().get(r.index);
    let onSea = 0;
    for (let k = 0; k < w.regionMap.length; k++) if (w.regionMap[k] && w.elevation[k] <= w.seaLevelM) onSea++;
    const label = document.querySelector('[data-region-label="testland"]');
    return {
      cells: stat?.cells ?? 0, onSea, stat: stat ? { latDeg: stat.latDeg, lonDeg: stat.lonDeg } : null, stale: st.mapStale,
      label: !!label && label.style.display !== 'none' && label.textContent === 'Testland', hash: window.__demiurg.editor.regionHash(),
    };
  });
  text += ` painted ${painted.cells} cells (${painted.onSea} on sea) label ${painted.label} stale ${painted.stale}`;
  if (!(painted.cells > 0)) return fail('the region stroke painted no cells', text);
  if (painted.onSea) return fail(`${painted.onSea} region cells lie on the sea although "nur Land" is on`, text);
  if (!painted.label) return fail('painting Testland did not show a label node [data-region-label="testland"]', text);
  if (painted.stale) return fail('a region stroke marked the climate stale', text);

  // 3. Zeigen: flyToRegion centres the region
  await ev(() => window.__demiurg.karte.flyTo(-40, -120, { durationMs: 0 }));
  await page.waitForTimeout(100);
  await page.click('[data-region="testland"] [data-region-action="show"]');
  await page.waitForTimeout(1000);
  const view = await ev(() => window.__demiurg.karte.view());
  const D = Math.PI / 180, s = painted.stat;
  const off = Math.acos(Math.min(1, Math.sin(view.latDeg * D) * Math.sin(s.latDeg * D) + Math.cos(view.latDeg * D) * Math.cos(s.latDeg * D) * Math.cos((view.lonDeg - s.lonDeg) * D))) / D;
  text += ` show ${off.toFixed(2)}° off at d ${view.distance.toFixed(2)}`;
  if (!(off <= CENTRE_DEG)) return fail(`flyToRegion left the camera ${off.toFixed(2)}° from the region's centre (max ${CENTRE_DEG}°)`, text);

  // 4. delete and undo
  await page.click('[data-region="testland"] [data-region-action="delete"]');
  await page.waitForTimeout(200);
  const gone = await ev(() => ({
    row: !!document.querySelector('[data-region="testland"]'), label: !!document.querySelector('[data-region-label="testland"]'),
    cells: window.__app.store.world.regionMap.some((v) => v !== 0), hash: window.__demiurg.editor.regionHash(),
  }));
  if (gone.row || gone.label || gone.cells || gone.hash === painted.hash) return fail(`after Löschen: row ${gone.row} label ${gone.label} cells ${gone.cells}`, text);
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(300);
  const back = await ev(() => ({
    row: !!document.querySelector('[data-region="testland"]'), label: !!document.querySelector('[data-region-label="testland"]'),
    hash: window.__demiurg.editor.regionHash(),
  }));
  text += ` delete+undo ${back.hash === painted.hash ? 'restores' : 'DIFFERS'}`;
  if (back.hash !== painted.hash) return fail('Ctrl+Z after Löschen did not restore raster and table', text);
  if (!back.row || !back.label) return fail(`after undo: row ${back.row} label ${back.label}`, text);
  return { reason: null, text };
}
