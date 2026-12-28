// Smoke checks of the creation flow (M17), in German and in English, each on its own page in a fresh browser context.
// Called by scripts/smoke.mjs. Steps, all with real clicks:
//   1. a first visit opens the start screen (no tab selected); random world, seed 1, 70 % ocean: ocean share within
//      1 % (first, a fine one is built and a slider moved meanwhile: the page asks, declining keeps the edit), land mode 'map', the flow moves on to step 1; generated again: the same input hash;
//   2. step 1: the distance slider set to 1.2 AU shows 945 W/m² in the guidance and in the sidebar, whose sun group is open;
//   3. "Weiter" through 2 Karte (globe), 3 Länder (region name field in view; a region is made) and 4 Klima: each
//      step is marked, its tab selected; the climate reads the map, so no run is offered; after an edit of the map and
//      back in step 4 the button appears, and its run clears it;
//   4. a reload restores the random world as a draft and does not show the start screen;
//   5. step 0 again: Example Earth has 70.9 % ocean and the land mode 'map'. A tab outside the flow marks no step.
// In English the flow's own texts must hold no German stop-list word. Returns { reason, text } like the other checks;
// console errors, page errors and network access count as failures.
import { pathToFileURL } from 'node:url';

const STOP = /Zufall|Datei|Erde |Welt |Klima|Karte|Länder|Weiter|Zurück|Stern |Regionen|Ozean/;

export async function flowChecks(browser, file) {
  // side by side: nothing here asserts a time
  const rs = await Promise.all(['de', 'en'].map((lang) => one(browser, file, lang)));
  return { reason: rs.map((r) => r.reason).find(Boolean) ?? null, text: rs.map((r) => r.text).join(' | ') };
}

async function one(browser, file, lang) {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, offline: true, locale: lang });
  const page = await ctx.newPage();
  const problems = [];
  page.on('console', (m) => { if (m.type() === 'error') problems.push(`console: ${m.text()}`); });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('request', (r) => { if (/^(https?|wss?):/i.test(r.url())) problems.push(`network: ${r.url()}`); });
  const dialogs = { accept: true, seen: 0 };
  page.on('dialog', (d) => { dialogs.seen++; void (dialogs.accept ? d.accept() : d.dismiss()); });
  try {
    const r = await run(page, pathToFileURL(file).href + `?lang=${lang}`, lang, dialogs);
    const reason = problems[0] ?? r.reason;
    return { reason: reason ? `${lang}: ${reason}` : null, text: `${lang}: ${r.text}` };
  } catch (e) {
    return { reason: `${lang}: ${problems[0] ?? String(e?.message ?? e).split('\n')[0]}`, text: lang };
  } finally {
    await ctx.close().catch(() => {});
  }
}

async function run(page, url, lang, dialogs) {
  const ev = (f, a) => page.evaluate(f, a);
  const fail = (reason, text) => ({ reason, text });
  const idle = () => page.waitForFunction(() => { const s = window.__app?.store; return !!s?.result && !s.busy; }, null, { timeout: 60000 });
  const state = () => ev(() => {
    const s = window.__app.store, w = s.world;
    let sum = 0, all = 0;
    for (let j = 0; j < w.height; j++) {
      const a = Math.cos(((j + 0.5) / w.height - 0.5) * Math.PI);
      let n = 0;
      for (let i = 0; i < w.width; i++) if (w.elevation[j * w.width + i] <= w.seaLevelM) n++;
      sum += (a * n) / w.width;
      all += a;
    }
    return {
      ocean: (100 * sum) / all, mode: s.params.planet.landMode, tab: s.ui.tab, name: s.params.name, hash: s.resultInputHash, stale: s.mapStale,
      step: document.querySelector('#steps [aria-current="step"]')?.dataset.step ?? null,
      selected: document.querySelector('#tabs [aria-selected="true"]')?.dataset.tab ?? null,
      hint: document.querySelector('[data-step-hint]').textContent,
      offer: getComputedStyle(document.querySelector('[data-step-run]')).display !== 'none',
    };
  });
  const words = async (where) => {
    if (lang !== 'en') return null;
    const s = (await ev(() => ['#steps', '.start'].map((q) => document.querySelector(q)?.innerText ?? '').join(' '))).replace(/\s+/g, ' ');
    const hit = s.match(STOP);
    return hit ? `German word "${hit[0]}" in ${where}: ${s.slice(0, 160)}` : null;
  };
  let text = '';

  // 1. start screen, random world twice
  await page.goto(url);
  await page.waitForSelector('[data-start="random"]', { timeout: 30000 });
  let s = await state(), bad = await words('the start screen');
  if (s.step !== '0' || s.selected !== null) return fail(`first visit: step ${s.step}, tab ${s.selected}, expected step 0 and no tab`, text);
  if (bad) return fail(bad, text);
  // an edit while the (fine) world is being built: the page asks, and declining keeps the edit
  dialogs.accept = false;
  await page.selectOption('[data-start-input="grid"]', 'fine');
  await page.click('[data-start="random"]');
  await page.waitForFunction(() => /\d/.test(document.querySelector('[data-start="busy"]').textContent), null, { timeout: 10000 });
  await ev(() => { const r = document.querySelector('.param input[type="range"]'); r.value = '41'; r.dispatchEvent(new Event('input', { bubbles: true })); });
  const early = dialogs.seen;
  await page.waitForFunction(() => document.querySelector('[data-start="busy"]').textContent === '', null, { timeout: 30000 });
  const kept = await ev(() => ({ tilt: window.__app.store.params.planet.obliquityDeg, h: window.__app.store.world.height, tab: window.__app.store.ui.tab }));
  if (early !== 0 || dialogs.seen !== 1 || kept.tilt !== 41 || kept.h !== 720 || kept.tab !== 'start') return fail(`edit during the build: ${early} questions before, ${dialogs.seen} after, ${JSON.stringify(kept)}`, text);
  dialogs.accept = true;
  await page.selectOption('[data-start-input="grid"]', 'normal');
  const random = async () => {
    await page.fill('[data-start-input="seed"]', '1');
    await page.$eval('[data-start-input="ocean"]', (e) => { e.value = '70'; e.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.click('[data-start="random"]');
    await page.waitForFunction(() => window.__app.store.ui.tab === 'orrery', null, { timeout: 30000 });
    await page.waitForFunction(() => { const x = window.__app.store; return !x.busy && x.resultInputHash !== '' && x.result?.name === x.params.name; }, null, { timeout: 60000 });
    return state();
  };
  s = await random();
  text += `seed 1 ocean ${s.ocean.toFixed(2)} % hash ${s.hash.slice(0, 8)}`;
  if (Math.abs(s.ocean - 70) > 1) return fail(`random world has ${s.ocean.toFixed(2)} % ocean, expected 70 ± 1`, text);
  if (s.mode !== 'map' || s.step !== '1') return fail(`after the random world: land mode ${s.mode}, step ${s.step}`, text);
  await page.click('#steps [data-step="0"]');
  const again = await random();
  if (again.hash !== s.hash) return fail(`the same seed gave another hash (${s.hash}, ${again.hash})`, text);

  // 2. constellation: 1.2 AU
  const open = await ev(() => document.querySelector('details[data-group="sun"]').open);
  if (!open) return fail('step 1 did not open the sun group of the sidebar', text);
  await ev(() => {
    const row = [...document.querySelectorAll('details[data-group="sun"] .param')][2].querySelector('input[type="range"]');
    row.value = '1.2';
    row.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const au = await ev(() => ({
    au: window.__app.store.params.planet.semiMajorAU, hint: document.querySelector('[data-step-hint]').textContent,
    side: [...document.querySelectorAll('details[data-group="sun"] .derived')].map((d) => d.textContent).join(' '),
  }));
  if (au.au !== 1.2 || !au.hint.includes('945 W/m²') || !au.side.includes('945 W/m²')) return fail(`1.2 AU: got ${au.au}, guidance "${au.hint}", sidebar "${au.side.slice(0, 160)}"`, text);
  text += ' 1.2 AU 945 W/m²';
  await idle();

  // 3. on through the steps
  const next = async (step, tab) => {
    await page.click('[data-step-go="next"]');
    if (tab === 'karte') await page.waitForFunction(() => !!window.__demiurg?.karte && !!window.__demiurg?.editor, null, { timeout: 30000 });
    await page.waitForTimeout(300);
    const x = await state();
    if (x.step !== step || x.selected !== tab) return `step ${step}: marked ${x.step}, tab ${x.selected} (expected ${tab})`;
    return words(`step ${step}`);
  };
  if ((bad = await next('2', 'karte'))) return fail(bad, text);
  const tools = await ev(() => {
    const nav = document.querySelector('.mainnav').getBoundingClientRect().bottom, r = document.querySelector('[data-tool]').getBoundingClientRect(), g = document.querySelector('.three-wrap').getBoundingClientRect();
    return { clear: r.top >= nav, globe: Math.round(innerHeight - g.top), h: Math.round(g.height) };
  });
  if (!tools.clear || tools.globe < 0.6 * tools.h) return fail(`step 2: tools clear of the tab bar ${tools.clear}, ${tools.globe} of ${tools.h} px of the globe in view`, text);
  // narrow windows, where steps and tabs take more lines: the tools stay clear of the bar
  for (const [width, height] of [[900, 650], [700, 800]]) {
    await page.setViewportSize({ width, height });
    await page.click('#steps [data-step="2"]');
    const gap = await ev(() => document.querySelector('[data-tool]').getBoundingClientRect().top - document.querySelector('.mainnav').getBoundingClientRect().bottom);
    if (gap < 0 || gap > 40) return fail(`step 2 at ${width} x ${height}: tools ${gap.toFixed(0)} px below the tab bar (0 to 40 expected)`, text);
  }
  await page.setViewportSize({ width: 1400, height: 900 });
  await ev(() => void (window.__flowViewer = window.__demiurg.karte));
  if ((bad = await next('3', 'karte'))) return fail(bad, text);
  const seen = await ev(() => {
    const n = document.querySelector('[data-region-new]'), r = n.getBoundingClientRect();
    return { inView: r.top >= 0 && r.bottom <= innerHeight ? true : `${r.top.toFixed(1)}..${r.bottom.toFixed(1)} of ${innerHeight}`, nav: document.querySelector('[data-step-go="next"]').getBoundingClientRect().top >= 0, focus: document.activeElement === n, same: window.__flowViewer === window.__demiurg.karte };
  });
  if (seen.inView !== true || !seen.nav || !seen.focus || !seen.same) return fail(`step 3: stepper in view ${seen.nav}, region name field in view ${seen.inView}, focused ${seen.focus}, same globe ${seen.same}`, text);
  await page.keyboard.type('Testland');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => /1$/.test(document.querySelector('[data-step-hint]').textContent), null, { timeout: 5000 });
  if ((bad = await next('4', 'klima'))) return fail(bad, text);
  await idle();
  s = await state();
  if (s.offer || s.stale) return fail(`step 4: a run is offered (${s.offer}) although the climate was computed from this map`, text);
  // a read-only world is offered no run, not even when its climate does not read the map
  const ro = await ev(() => {
    const st = window.__app.store, run = document.querySelector('[data-step-run]'), mode = st.params.planet.landMode;
    const offer = (readOnly) => { st.readOnly = readOnly; st.emit(); return getComputedStyle(run).display !== 'none'; };
    st.params.planet.landMode = 'earth';
    const r = [offer(true), offer(false)];
    st.params.planet.landMode = mode;
    st.emit();
    return r;
  });
  if (ro[0] || !ro[1]) return fail(`step 4 offers a run: read-only ${ro[0]}, writable ${ro[1]} (expected false, true)`, text);
  // an edit of the map, then step 4 again
  await page.click('#steps [data-step="2"]');
  await page.waitForFunction(() => !!window.__demiurg?.editor, null, { timeout: 30000 });
  await page.$eval('[data-edit="sea"]', (e) => { e.value = '200'; for (const n of ['input', 'change']) e.dispatchEvent(new Event(n, { bubbles: true })); });
  await page.waitForFunction(() => window.__app.store.mapStale, null, { timeout: 5000 });
  await page.click('#steps [data-step="4"]');
  s = await state();
  if (!s.offer) return fail('step 4 after a map edit offers no run', text);
  if ((bad = await words('step 4 (stale)'))) return fail(bad, text);
  await page.click('[data-step-run]');
  await page.waitForFunction(() => { const x = window.__app.store; return !x.busy && !x.mapStale; }, null, { timeout: 60000 });
  s = await state();
  if (s.offer) return fail('the run of step 4 did not clear the offer', text);
  text += ' steps 1-4 ok';

  // 4. reload: the draft, not the start screen
  await ev(() => window.__app.docs.flushDraft());
  await page.goto(url);
  await page.waitForFunction(() => window.__app?.store.world.regions.length === 1, null, { timeout: 30000 });
  await idle();
  s = await state();
  if (s.tab === 'start') return fail('a reload with a draft shows the start screen', text);

  // 5. a tab outside the flow, then Example Earth
  await page.click('#tabs button[data-tab="annahmen"]');
  s = await state();
  if (s.step !== null) return fail(`the assumptions tab marks step ${s.step}`, text);
  await page.click('#steps [data-step="0"]');
  await page.click('[data-start="earth"]');
  await page.waitForFunction(() => window.__app.store.ui.tab === 'orrery', null, { timeout: 30000 });
  await idle();
  s = await state();
  text += ` Earth ocean ${s.ocean.toFixed(1)} %`;
  if (Math.abs(s.ocean - 70.91) > 0.05 || s.mode !== 'map') return fail(`Example Earth: ${s.ocean.toFixed(2)} % ocean, land mode ${s.mode}`, text);
  return { reason: null, text };
}
