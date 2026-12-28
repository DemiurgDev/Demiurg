// Smoke check of the language switch in the header (M28), on its own page in a fresh browser context with a German
// browser and no ?lang=. Contract: returns { reason, text } like the other page checks. Steps: a painted, unsaved
// world in German; with a draft that cannot be written the switch stays German and says so; one click gives an English
// header, tab bar and sidebar without German stop-list words, with the same raster and still unsaved; a reload stays
// English; ?lang=de wins over the stored choice, and the switch then drops it from the address.
import { pathToFileURL } from 'node:url';
import { germanWord, sidebarLines, STOP_DE } from './smoke-sidebar.mjs';

export async function langChecks(browser, file) {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, offline: true, locale: 'de-DE' });
  const page = await ctx.newPage();
  const problems = [];
  page.on('console', (m) => { if (m.type() === 'error') problems.push(`console: ${m.text()}`); });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('request', (r) => { if (/^(https?|wss?):/i.test(r.url())) problems.push(`network: ${r.url()}`); });
  try {
    const r = await run(page, pathToFileURL(file).href);
    return problems.length ? { reason: problems[0], text: r.text } : r;
  } finally {
    await ctx.close().catch(() => {});
  }
}

async function run(page, url) {
  const ev = (f) => page.evaluate(f);
  const boot = async (lang) => {
    await page.waitForFunction((l) => document.documentElement.lang === l && !!window.__app?.docs && !!window.__app.store.result, lang, { timeout: 30000 });
  };
  const state = () => ev(() => {
    const w = window.__app.store.world, e = w.elevation;
    let h = 0x811c9dc5;
    for (const b of new Uint8Array(e.buffer, e.byteOffset, e.byteLength)) { h ^= b; h = Math.imul(h, 16777619) >>> 0; }
    return `${h.toString(16)}:${w.seaLevelM} dirty ${window.__app.docs.state.dirty}`;
  });
  const chrome = () => ev(() => ['.topbar', '#tabs'].map((q) => document.querySelector(q)?.innerText ?? '').join(' ').replace(/\s+/g, ' '));
  const fail = (reason) => ({ reason, text: '' });

  await page.goto(url);
  await boot('de');
  if (!STOP_DE.test(await chrome())) return fail('the German header holds no German word: the stop-list finds nothing');
  await page.click('[data-doc="new"]');
  await page.click('[data-doc="create"]');
  await page.click('#tabs button[data-tab="karte"]');
  await page.waitForFunction(() => !!window.__demiurg?.editor, null, { timeout: 30000 });
  await ev(() => {
    const s = window.__demiurg.editor.session();
    s.beginStroke({ tool: 'land', radiusKm: 800, strength: 1 });
    for (let k = 0; k <= 20; k++) s.strokeTo(10, -30 + 3 * k);
    s.endStroke();
    window.__app.store.docEdited();
  });
  const painted = await state();
  if (!painted.endsWith('dirty true')) return fail(`no unsaved world before the switch (${painted})`);

  // a draft that cannot be written: the page stays, with a note
  await ev(() => {
    window.__put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = () => { throw new Error('blocked'); };
  });
  await page.click('#lang');
  await page.waitForFunction(() => /Die Sprache bleibt/.test(document.getElementById('docnote').textContent), null, { timeout: 10000 });
  if ((await ev(() => document.documentElement.lang)) !== 'de') return fail('switched although the draft could not be written');
  await ev(() => {
    IDBObjectStore.prototype.put = window.__put;
    window.__app.store.docEdited(); // the next write succeeds and clears the error
  });

  await page.click('#lang');
  await boot('en');
  const english = async (when) => {
    const top = await chrome(), hit = top.match(STOP_DE);
    if (hit) return `${when}: German word "${hit[0]}" in header/tab bar: ${top.slice(0, 160)}`;
    const side = germanWord(await sidebarLines(page));
    if (side) return `${when}: German word in the sidebar: ${side}`;
    const now = await state();
    return now === painted ? null : `${when}: the world is ${now}, painted was ${painted}`;
  };
  let bad = await english('after the switch');
  if (bad) return fail(bad);
  await page.reload();
  await boot('en');
  if ((bad = await english('after a reload'))) return fail(bad);
  await page.goto(`${url}?lang=de`);
  await boot('de');
  await page.click('#lang');
  await boot('en');
  const search = await ev(() => location.search);
  if (search) return fail(`the address still says ${search} after the switch`);
  if ((bad = await english('switched from ?lang=de'))) return fail(bad);
  // nothing unsaved, but a draft that can neither be written nor deleted: it would come back over this world
  await ev(async () => {
    const blocked = () => { throw new Error('blocked'); };
    IDBObjectStore.prototype.put = blocked;
    IDBObjectStore.prototype.delete = blocked;
    window.__app.docs.startFrom(window.__app.store.world);
    await window.__app.docs.flushDraft();
  });
  await page.click('#lang');
  await page.waitForFunction(() => /The language stays/.test(document.getElementById('docnote').textContent), null, { timeout: 10000 });
  if ((await ev(() => document.documentElement.lang)) !== 'en') return fail('switched although an older draft would come back');
  return { reason: null, text: 'de→en keeps the unsaved world, stays after reload, ?lang=de wins, blocked draft stays' };
}
