// Smoke checks of the map editor on the Karte tab (called by scripts/smoke.mjs after the Karte probes), with real
// mouse input on the canvas and the palette's buttons:
//   1. the start world is 1440 × 720; a fresh all-ocean copy of it is made the world;
//   2. Land tool, radius 800 km: a horizontal drag through the canvas centre (a great circle on the globe) raises the
//      land share by the strip area 2 L sin ρ + 2π (1 − cos ρ) (over 4π) within 5 %;
//   3. the edit sets store.mapStale and the badge [data-stale], and posts no worker message (500 ms later);
//   4. the median of the editor's in-page timer (stamp plus compose per pointer event that stamped) is under 8 ms;
//   5. Ctrl+Z restores the map hash and takes the stale badge back (the map is the climate's map again), Ctrl+Y
//      restores the edited map and the badge;
//   6. a click on "Neu berechnen" [data-action="recompute-map"] sets the land mode to 'map', runs the model once
//      from the map: the badge is gone, the global mean has changed, the result's input hash is the world's, and
//      the snowball margin [data-margin] follows;
//   7. a sea-level slider move is undone by Ctrl+Z;
// and finally (also after a failure) puts back the world, the parameters and the Drehen tool.
// Returns { reason, text }.
const MEDIAN_MS = 8;

export async function editorChecks(page) {
  await page.evaluate(() => {
    window.__smokeEditorWorld = window.__app.store.world;
    window.__smokeEditorParams = JSON.parse(JSON.stringify(window.__app.store.params));
  });
  try {
    return await checks(page);
  } finally {
    await page.click('[data-tool="view"]').catch(() => {});
    await page.evaluate(() => {
      const st = window.__app.store;
      if (window.__smokeEditorWorld) st.setWorld(window.__smokeEditorWorld);
      if (window.__smokeEditorParams && JSON.stringify(st.params) !== JSON.stringify(window.__smokeEditorParams)) st.setParams(window.__smokeEditorParams);
    }).catch(() => {});
    for (let k = 0; k < 300 && (await page.evaluate(() => window.__app.store.busy).catch(() => false)); k++) await page.waitForTimeout(100);
  }
}

async function checks(page) {
  const ev = (f, a) => page.evaluate(f, a);
  const setup = await ev(() => {
    const st = window.__app.store, w = st.world, n = w.width * w.height;
    if (!window.__demiurg?.editor) return { err: 'window.__demiurg.editor missing' };
    const size = `${w.width}x${w.height}`;
    st.setWorld({ ...w, seaLevelM: 0, elevation: new Int16Array(n).fill(-3800), regionMap: new Uint16Array(n) });
    return { size };
  });
  if (setup.err) return { reason: setup.err, text: '' };
  let text = `editor world ${setup.size}`;
  if (setup.size !== '1440x720') return { reason: `start world is ${setup.size}, expected 1440x720`, text };
  await ev(() => window.__demiurg.karte.flyTo(15, 20, { durationMs: 0, distance: 3.2 }));
  await page.click('[data-tool="land"]');
  await page.$eval('[data-edit="radius"]', (s) => { s.value = '800'; s.dispatchEvent(new Event('input', { bubbles: true })); });
  // let a pending recompute finish so that the worker count is quiet
  for (let k = 0; k < 100 && (await ev(() => window.__app.store.busy)); k++) await page.waitForTimeout(100);
  await page.waitForTimeout(300);

  const b = await page.locator('.three-wrap canvas').first().boundingBox();
  const cx = b.width / 2, cy = b.height / 2, dx = Math.min(b.width, b.height) * 0.22;
  const before = await ev(([x0, x1, y]) => {
    const v = window.__demiurg.karte, a = v.pick(x0, y), c = v.pick(x1, y);
    return { a, c, hash: window.__demiurg.editor.hash(), posts: window.__app.store.workerPosts, n: window.__demiurg.editor.timings.length };
  }, [cx - dx, cx + dx, cy]);
  if (!before.a || !before.c) return { reason: 'drag ends do not hit the globe', text };
  await page.mouse.move(b.x + cx - dx, b.y + cy);
  await page.mouse.down();
  await page.mouse.move(b.x + cx + dx, b.y + cy, { steps: 40 });
  await page.mouse.up();
  await page.waitForTimeout(500);
  const after = await ev((n0) => {
    const st = window.__app.store, w = st.world, e = window.__demiurg.editor, s = e.session();
    const ocean = s.stats().ocean, t = e.timings.slice(n0).sort((p, q) => p - q);
    return {
      land: 1 - ocean, rho: s.radiusDeg(800), hash: e.hash(), posts: st.workerPosts, stale: st.mapStale,
      badge: !!document.querySelector('[data-stale]'), badgeKind: document.querySelector('[data-stale]')?.dataset.stale ?? null, mode: st.params.planet.landMode, events: t.length, median: t[Math.floor(t.length / 2)] ?? NaN, max: t[t.length - 1] ?? NaN,
    };
  }, before.n);
  const D = Math.PI / 180, ra = (p) => [Math.cos(p.latDeg * D) * Math.cos(p.lonDeg * D), Math.cos(p.latDeg * D) * Math.sin(p.lonDeg * D), Math.sin(p.latDeg * D)];
  const va = ra(before.a), vc = ra(before.c), L = Math.acos(Math.min(1, va[0] * vc[0] + va[1] * vc[1] + va[2] * vc[2]));
  const rho = after.rho * D, want = (2 * L * Math.sin(rho) + 2 * Math.PI * (1 - Math.cos(rho))) / (4 * Math.PI);
  const ratio = after.land / want;
  text += ` drag ${(L / D).toFixed(1)}° ρ ${after.rho.toFixed(2)}° land ${(100 * after.land).toFixed(2)}% want ${(100 * want).toFixed(2)}% ratio ${ratio.toFixed(3)}`;
  if (!(Math.abs(ratio - 1) <= 0.05)) return { reason: `land share after the drag is ${ratio.toFixed(3)} × the strip area (max 5 % off)`, text };
  text += ` stale ${after.stale} posts ${before.posts}->${after.posts}`;
  if (!after.stale || !after.badge) return { reason: 'the edit did not set the stale flag and badge', text };
  // the badge says which case it is: the climate reads the map ('map') or does not ('unread')
  if (after.badgeKind !== (after.mode === 'map' ? 'map' : 'unread')) return { reason: `stale badge is "${after.badgeKind}" with land mode ${after.mode}`, text };
  if (after.posts !== before.posts) return { reason: `the edit posted ${after.posts - before.posts} worker messages`, text };
  text += ` stamp+compose median ${after.median.toFixed(2)} ms max ${after.max.toFixed(1)} ms (${after.events} events)`;
  if (!(after.events >= 8)) return { reason: `only ${after.events} pointer events stamped`, text };
  if (!(after.median < MEDIAN_MS)) return { reason: `median stamp plus compose ${after.median.toFixed(2)} ms (max ${MEDIAN_MS})`, text };

  const staleNow = () => ev(() => [window.__app.store.mapStale, !!document.querySelector('[data-stale]'), !!document.querySelector('[data-action="recompute-map"]')]);
  await page.keyboard.press('Control+z');
  const undone = await ev(() => window.__demiurg.editor.hash());
  await page.waitForTimeout(400); // the map is hashed again after a pause
  const staleUndone = await staleNow();
  await page.keyboard.press('Control+y');
  const redone = await ev(() => window.__demiurg.editor.hash());
  await page.waitForTimeout(400);
  const staleRedone = await staleNow();
  text += ` undo ${undone === before.hash ? 'restores' : 'DIFFERS'} redo ${redone === after.hash ? 'restores' : 'DIFFERS'}`;
  if (undone !== before.hash || redone !== after.hash) return { reason: 'Ctrl+Z / Ctrl+Y do not restore the map hash', text };
  text += ` stale after undo ${staleUndone[0]} after redo ${staleRedone[0]}`;
  if (staleUndone.some(Boolean)) return { reason: 'after the undo back to the climate\'s map the stale flag, badge or button is still there', text };
  if (!staleRedone.every(Boolean)) return { reason: 'after the redo the stale flag, badge or button is missing', text };

  // "Neu berechnen": one run from the map
  const pre = await ev(() => {
    const st = window.__app.store;
    return { g: st.result?.globalMeanT, mode: st.params.planet.landMode, posts: st.workerPosts, fLand: Array.from(st.result?.fLand ?? []).reduce((a, b) => a + b, 0) };
  });
  await page.click('[data-action="recompute-map"]');
  await page.waitForFunction(() => !window.__app.store.busy && !window.__app.store.mapStale && window.__app.store.params.planet.landMode === 'map', null, { timeout: 30000 }).catch(() => {});
  const post = await ev(() => {
    const st = window.__app.store;
    return {
      g: st.result?.globalMeanT, mode: st.params.planet.landMode, stale: st.mapStale, busy: st.busy, error: st.error,
      badge: !!document.querySelector('[data-stale]'), button: !!document.querySelector('[data-action="recompute-map"]'),
      hash: st.resultInputHash, world: window.__demiurg.editor.hash(), posts: st.workerPosts,
      fLand: Array.from(st.result?.fLand ?? []).reduce((a, b) => a + b, 0),
      choice: [...document.querySelectorAll('#sidebar select')].find((x) => [...x.options].some((o) => o.value === 'map'))?.value ?? null,
    };
  });
  text += ` recompute mode ${pre.mode}->${post.mode} global ${Number(pre.g).toFixed(2)}->${Number(post.g).toFixed(2)} C stale ${post.stale} input ${post.hash === post.world ? 'equal' : 'DIFFERS'}`;
  if (post.error) return { reason: `the run from the map failed: ${post.error}`, text };
  if (post.busy || post.stale || post.badge || post.button) return { reason: 'after "Neu berechnen" the run is not finished or the stale badge is still there', text };
  if (post.mode !== 'map' || post.choice !== 'map') return { reason: `land mode after "Neu berechnen" is ${post.mode} (sidebar choice ${post.choice}), expected map`, text };
  if (!(Number.isFinite(post.g) && Math.abs(post.g - pre.g) > 0.05)) return { reason: `global mean did not change with the map (${pre.g} -> ${post.g})`, text };
  if (!(Math.abs(post.fLand - pre.fLand) > 0.5)) return { reason: 'the result\'s land fractions are those of before the run', text };
  if (!post.hash || post.hash !== post.world) return { reason: 'the result\'s input hash is not the hash of the world', text };
  if (!(post.posts > pre.posts)) return { reason: '"Neu berechnen" posted no worker message', text };
  await page.waitForFunction(() => { const m = document.querySelector('[data-margin]'); return m && m.dataset.margin !== 'busy'; }, null, { timeout: 60000 }).catch(() => {});
  const margin = await ev(() => document.querySelector('[data-margin]')?.dataset.margin ?? null);
  text += ` margin ${margin}`;
  if (margin === null || margin === 'busy') return { reason: 'no snowball margin in the header after "Neu berechnen"', text };

  const beforeSea = await ev(() => window.__demiurg.editor.hash()); // the land mode changed above: a new input hash
  await page.$eval('[data-edit="sea"]', (s) => {
    for (const v of ['50', '120', '200']) { s.value = v; s.dispatchEvent(new Event('input', { bubbles: true })); }
    s.dispatchEvent(new Event('change', { bubbles: true }));
  });
  const sea = await ev(() => window.__app.store.world.seaLevelM);
  await page.waitForTimeout(400);
  const seaStale = await ev(() => document.querySelector('[data-stale]')?.dataset.stale ?? null);
  await ev(() => document.activeElement?.blur()); // focus off the slider
  await page.keyboard.press('Control+z');
  const seaBack = await ev(() => [window.__app.store.world.seaLevelM, window.__demiurg.editor.hash()]);
  await page.waitForTimeout(400);
  const seaStaleBack = await ev(() => document.querySelector('[data-stale]')?.dataset.stale ?? null);
  text += ` sea 0->${sea}->${seaBack[0]} badge ${seaStale}->${seaStaleBack}`;
  if (seaStale !== 'map' || seaStaleBack !== null) return { reason: `with land mode map the sea-level move shows badge "${seaStale}" and its undo "${seaStaleBack}"; expected "map" and none`, text };
  if (sea !== 200 || seaBack[0] !== 0 || seaBack[1] !== beforeSea) return { reason: `sea level ${sea}, after Ctrl+Z ${seaBack[0]}; expected 200 and 0 with the hash before`, text };
  return { reason: null, text };
}
