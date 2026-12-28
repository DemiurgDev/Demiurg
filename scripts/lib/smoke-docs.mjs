// Smoke checks of new / open / save / draft (M8), on their own page in a fresh browser context (a reload is part of
// the test). Called by scripts/smoke.mjs after the tab checks. Steps, all with real clicks, a real mouse drag, the
// browser's real download and file chooser:
//   1. "Neu" with the preselected grid makes a 1440 × 720 all-ocean world; the Land tool paints a stroke; the unsaved mark shows; a region
//      Testland is created and filled (Füllen, nur Land) onto the stroke;
//   2. "Speichern" downloads a .world file; Node decodes the bytes with the app's own src/world (through tsx) and
//      its raster hash (FNV-1a over the Int16 bytes plus sea level), input hash and regions hash (raster and table,
//      as the editor's regionHash) equal the page's; no warnings; the unsaved mark is gone and the file name shows;
//   3. a second stroke, then a reload: the draft restores the same raster hash, the name and the unsaved state, with a note;
//   4. "Neu" on an unsaved world asks (dialog), makes the ocean again, and a reload brings back the ocean, not the draft;
//   5. "Öffnen" with the saved file (file chooser) restores the step-2 raster hash and regions hash, clean;
//   6. a file from a newer Demiurg version (format 2, readable) opens read-only: store.readOnly, Save disabled, save() refuses;
//      a file that is no world gives an error note and changes nothing.
// Returns { reason, text } like the other smoke checks. The page's errors and any network access count as failures.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { tsImport } from 'tsx/esm/api';

const fnv = (u8, seed) => {
  let h = 0x811c9dc5;
  for (const b of u8) { h ^= b; h = Math.imul(h, 16777619) >>> 0; }
  return `${h.toString(16)}:${seed}`;
};

export async function docsChecks(browser, file, lang, root) {
  const dir = mkdtempSync(join(tmpdir(), 'demiurg-smoke-'));
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, offline: true, locale: lang, acceptDownloads: true });
  const page = await ctx.newPage();
  const problems = [];
  page.on('console', (m) => { if (m.type() === 'error') problems.push(`console: ${m.text()}`); });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('request', (r) => { if (/^(https?|wss?):/i.test(r.url())) problems.push(`network: ${r.url()}`); });
  const dialogs = [];
  page.on('dialog', (d) => { dialogs.push(d.message()); void d.accept(); });
  try {
    const r = await run(page, dir, pathToFileURL(file).href + `?lang=${lang}`, dialogs, root);
    return problems.length ? { reason: problems[0], text: r.text } : r;
  } finally {
    await ctx.close().catch(() => {});
    rmSync(dir, { recursive: true, force: true });
  }
}

async function run(page, dir, url, dialogs, root) {
  const { decodeWorld, worldInputHash, fnv1a64 } = await tsImport(pathToFileURL(join(root, 'src/world/index.ts')).href, import.meta.url);
  const ev = (f, a) => page.evaluate(f, a);
  const rasterHash = () => ev(() => {
    const w = window.__app.store.world, e = w.elevation;
    let h = 0x811c9dc5;
    for (const b of new Uint8Array(e.buffer, e.byteOffset, e.byteLength)) { h ^= b; h = Math.imul(h, 16777619) >>> 0; }
    return `${h.toString(16)}:${w.seaLevelM}`;
  });
  const waitHash = async (want, ms = 12000) => {
    const end = Date.now() + ms;
    for (;;) {
      if ((await rasterHash().catch(() => '')) === want) return true;
      if (Date.now() > end) return false;
      await page.waitForTimeout(100);
    }
  };
  const boot = async () => {
    await page.waitForSelector('[data-doc="save"]', { timeout: 30000 });
    await page.waitForFunction(() => !!window.__app?.docs, null, { timeout: 30000 });
  };
  const toKarte = async () => {
    await page.click('#tabs button[data-tab="karte"]');
    await page.waitForFunction(() => !!window.__demiurg?.karte && !!window.__demiurg?.editor, null, { timeout: 30000 });
  };
  const regionHash = (d) => fnv1a64(new Uint8Array(d.regionMap.buffer, d.regionMap.byteOffset, d.regionMap.byteLength)) + ':' + fnv1a64(JSON.stringify([d.regions, d.retiredRegionIds ?? []]));
  const pageRegions = () => ev(() => window.__demiurg?.editor?.regionHash() ?? '');
  const drag = async (fx, fy, fx2) => {
    await page.locator('.three-wrap canvas').first().scrollIntoViewIfNeeded();
    await ev(() => window.__demiurg.karte.flyTo(15, 20, { durationMs: 0, distance: 3.2 }));
    const b = await page.locator('.three-wrap canvas').first().boundingBox();
    const y = b.y + b.height * fy;
    await page.mouse.move(b.x + b.width * fx, y);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width * fx2, y, { steps: 30 });
    await page.mouse.up();
    await page.waitForTimeout(300);
  };
  const flags = () => ev(() => {
    const q = (s) => document.querySelector(s);
    const dirty = q('[data-doc="dirty"]'), ro = q('[data-doc="readonly"]');
    return {
      dirty: !!dirty && getComputedStyle(dirty).display !== 'none' && !!dirty.textContent,
      ro: !!ro && getComputedStyle(ro).display !== 'none',
      name: q('[data-doc="name"]')?.textContent ?? '',
      saveDisabled: q('[data-doc="save"]')?.disabled ?? null,
      note: [...document.querySelectorAll('[data-doc="note"]')].map((n) => n.textContent).join(' | '),
      readOnly: window.__app.store.readOnly,
    };
  });
  const fail = (reason, text) => ({ reason, text });
  let text = '';

  await page.goto(url);
  await boot();
  await toKarte();

  // 1. new world (the preselected grid), one stroke
  const neu = async () => { await page.click('[data-doc="new"]'); await page.click('[data-doc="create"]'); };
  await neu();
  const size = await ev(() => `${window.__app.store.world.width}x${window.__app.store.world.height}`);
  const ocean = await rasterHash();
  text += `new ${size}`;
  if (size !== '1440x720') return fail(`Neu made a ${size} world, expected 1440x720`, text);
  await page.click('[data-tool="land"]');
  await page.$eval('[data-edit="radius"]', (s) => { s.value = '800'; s.dispatchEvent(new Event('input', { bubbles: true })); });
  await drag(0.3, 0.5, 0.7);
  const h1 = await rasterHash();
  let f = await flags();
  if (h1 === ocean) return fail('the stroke did not change the raster', text);
  if (!f.dirty) return fail('no unsaved mark after a stroke', text);
  await page.fill('[data-region-new]', 'Testland');
  await page.click('[data-region-action="new"]');
  await page.click('[data-tool="fill"]');
  await page.locator('.three-wrap canvas').first().scrollIntoViewIfNeeded();
  const cb = await page.locator('.three-wrap canvas').first().boundingBox();
  await page.mouse.click(cb.x + cb.width / 2, cb.y + cb.height / 2);
  await page.waitForTimeout(200);
  const r1 = await pageRegions();
  const filled = await ev(() => window.__app.store.world.regionMap.filter((v) => v !== 0).length);
  await page.click('[data-tool="land"]');
  if (!(filled > 0)) return fail('Füllen with Testland filled no cells', text);

  // 2. save through the download path, decode in Node
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), page.click('[data-doc="save"]')]);
  const savedName = dl.suggestedFilename();
  const saved = join(dir, savedName);
  await dl.saveAs(saved);
  const bytes = new Uint8Array(readFileSync(saved));
  const dec = decodeWorld(bytes);
  const nodeHash = fnv(new Uint8Array(dec.doc.elevation.buffer, dec.doc.elevation.byteOffset, dec.doc.elevation.byteLength), dec.doc.seaLevelM);
  const pageInput = await ev(() => window.__demiurg.editor.hash());
  const land = dec.doc.elevation.reduce((n, z) => n + (z > dec.doc.seaLevelM ? 1 : 0), 0);
  text += `  file ${savedName} ${bytes.length} B land ${land} cells hash page ${h1} node ${nodeHash} input ${worldInputHash(dec.doc) === pageInput ? 'equal' : 'DIFFERS'}`;
  if (!savedName.endsWith('.world')) return fail(`the download is called "${savedName}", expected a .world name`, text);
  if (nodeHash !== h1) return fail(`raster hash in Node ${nodeHash} differs from the page's ${h1}`, text);
  if (worldInputHash(dec.doc) !== pageInput) return fail('input hash of the saved file differs from the page', text);
  text += ` regions ${filled} cells ${regionHash(dec.doc) === r1 ? 'equal' : 'DIFFER'}`;
  if (regionHash(dec.doc) !== r1) return fail('regions raster or table of the saved file differ from the page', text);
  if (dec.warnings.length || dec.filled.length) return fail(`the saved file reads back with warnings: ${[...dec.warnings, ...dec.filled].join('; ')}`, text);
  if (!Number.isInteger(dec.doc.seed) || !(dec.doc.unknown.manifest.layers?.length >= 2)) return fail(`the saved file has seed ${dec.doc.seed} or no layer registry`, text);
  f = await flags();
  if (f.dirty || f.name !== savedName) return fail(`after Speichern: dirty=${f.dirty} name="${f.name}"`, text);

  // 3. a second stroke, reload, the draft is back
  await drag(0.3, 0.35, 0.7);
  const h2 = await rasterHash();
  if (h2 === h1) return fail('the second stroke did not change the raster', text);
  await ev(() => window.__app.docs.flushDraft());
  await page.reload();
  await boot();
  const back = await waitHash(h2);
  f = await flags();
  text += `  reload ${back ? 'restored' : 'LOST'} dirty ${f.dirty}`;
  if (!back) return fail('after a reload the draft was not restored (raster hash differs)', text);
  if (!f.dirty || f.name !== savedName) return fail(`restored draft: dirty=${f.dirty} name="${f.name}", expected unsaved and "${savedName}"`, text);
  if (!/Entwurf|draft/i.test(f.note)) return fail(`no note about the restored draft ("${f.note}")`, text);

  // 4. Neu on an unsaved world asks; the ocean survives a reload (the draft is gone)
  dialogs.length = 0;
  await neu();
  if (dialogs.length !== 1) return fail(`Neu on an unsaved world raised ${dialogs.length} dialogs, expected 1`, text);
  if ((await rasterHash()) !== ocean) return fail('Neu did not make the ocean world', text);
  await ev(() => window.__app.docs.flushDraft());
  await page.reload();
  await boot();
  await page.waitForTimeout(1500);
  const afterNew = await rasterHash();
  text += `  new+reload ${afterNew === ocean ? 'ocean' : 'DRAFT BACK'}`;
  if (afterNew !== ocean) return fail('after Neu and a reload the old draft came back', text);

  // 5. open the saved file through the file chooser
  const open = async (path) => {
    const [fc] = await Promise.all([page.waitForEvent('filechooser', { timeout: 15000 }), page.click('[data-doc="open"]')]);
    await fc.setFiles(path);
  };
  await open(saved);
  const opened = await waitHash(h1);
  f = await flags();
  text += `  open ${opened ? 'ok' : 'DIFFERS'}`;
  if (!opened) return fail('opening the saved file did not give the saved raster hash', text);
  await toKarte();
  if ((await pageRegions()) !== r1) return fail('opening the saved file did not restore the regions raster and table', text);
  if (f.dirty || f.name !== savedName || !/geöffnet|opened/.test(f.note)) return fail(`after Öffnen: dirty=${f.dirty} name="${f.name}" note="${f.note}"`, text);

  // 6. a newer, readable file is read-only; a non-world file is refused
  const raw = unzipSync(bytes);
  const m = JSON.parse(strFromU8(raw['manifest.json']));
  Object.assign(m, { formatVersion: 2, minReaderVersion: 1 });
  const future = join(dir, 'future.world');
  writeFileSync(future, zipSync({ ...raw, 'manifest.json': strToU8(JSON.stringify(m)) }));
  await neu(); // clean after the open: no dialog
  await open(future);
  await page.waitForFunction(() => window.__app.store.readOnly === true, null, { timeout: 12000 }).catch(() => {});
  f = await flags();
  const refusal = await ev(() => window.__app.docs.save().then((r) => (r.ok ? 'saved' : r.reason)));
  text += `  newer-file readOnly ${f.readOnly} save ${refusal}`;
  if (!f.readOnly || !f.ro || !f.saveDisabled || refusal !== 'read-only') return fail(`newer file: readOnly=${f.readOnly} badge=${f.ro} saveDisabled=${f.saveDisabled} save()=${refusal}`, text);
  if (!/schreibgesch|read-only/i.test(f.note)) return fail(`no read-only note ("${f.note}")`, text);
  await toKarte().catch(() => {});

  const junk = join(dir, 'junk.world');
  writeFileSync(junk, 'this is not a world file');
  const before = await rasterHash();
  await open(junk);
  await page.waitForFunction(() => /not-a-world/.test(document.querySelector('[data-doc="note"]')?.textContent ?? ''), null, { timeout: 12000 }).catch(() => {});
  f = await flags();
  text += `  junk ${/not-a-world/.test(f.note) ? 'refused' : 'NOT REFUSED'}`;
  if (!/not-a-world/.test(f.note)) return fail(`a non-world file gave no error note ("${f.note}")`, text);
  if ((await rasterHash()) !== before) return fail('a refused file changed the world', text);
  return { reason: null, text };
}
