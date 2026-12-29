// app-smoke.mjs: end-to-end test of the desktop shell (M9) through Playwright's _electron.launch.
// Runs the built shell (dist-electron/main.cjs around dist/index.html) with a temp user-data dir, a temp work folder
// and stubbed native dialogs (scripts/lib/app-dialog-stub.cjs, required into the main process before electron/main.ts
// runs), so no native dialog opens and nothing can reach real files.
// Steps: 1 window title and isolation (contextIsolation, sandbox, no nodeIntegration, no Node in the page, a file:
// URL outside dist/ cannot be fetched); 2 the fixture named on the command line opens with the pinned raster hash and
// the input hash Node decodes from the file (the app's own src/world); 3 a stroke through the editor hook, then
// "Speichern" writes in place (no dialog) and the file on disk decodes to the page's hashes with no temp file left;
// 4 with unsaved changes, a second launch with another file asks in the page, then hands the file over and quits;
// 5 "Neu" + "Speichern" goes through the save dialog; 6 "Öffnen" through the open dialog; 7 restart with unsaved
// changes in the draft and a file on the command line: the page asks, declining keeps the draft, and "Speichern"
// asks once with the original path preselected; 8 "Raster verfeinern" (2880 x 1440), a stroke, Speichern in place and
// Öffnen give the same raster; 9 a checkpoint set loaded in the Prüfpunkte tab is saved with the world, comes back
// with its source on reopening, and "Standard" removes it from the file; 10 recent files: after two more opens and a
// restart without a file, the start screen lists them and one click opens the first; a deleted file leaves the list
// with a note (header "Zuletzt"), and "Liste leeren" empties it; 11 the header's language switch keeps an unsaved world and in-place saving,
// and the choice outlives a restart. Page errors, console errors and any http(s)/ws
// request fail the run.
//   node scripts/app-smoke.mjs [--build] [--show] [--keep] [--exe PATH]
//   --exe    test a packaged app (release/build/win-unpacked/Demiurg.exe) instead of the built shell. A packaged
//            Electron ignores -r, so the exe is first started once as shipped (empty user-data dir, dialogs stubbed
//            after the launch), and the steps then run on a temp copy of its folder whose resources/app loads the dialog
//            stub before the shipped app.asar. The app itself holds no test hook.
//   --build  run vite build and the esbuild bundling first (otherwise a bundle or dist/index.html older than its
//            sources fails); --show  show the window;
//   --keep   keep the temp folder
// Exit 0 ok, 1 failed, 2 wrong usage.
import { _electron } from 'playwright-core';
import { spawnSync } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { tsImport } from 'tsx/esm/api';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const KNOWN = ['--build', '--show', '--keep'];
const exeAt = argv.indexOf('--exe');
const packaged = exeAt < 0 ? null : (argv.splice(exeAt, 2)[1] ?? '');
if (packaged === '' || argv.some((a) => !KNOWN.includes(a))) {
  console.error(`usage: app-smoke.mjs [${KNOWN.join('] [')}] [--exe PATH]`);
  process.exit(2);
}
const MAIN = join(root, 'dist-electron', 'main.cjs');
const FIXTURE = join(root, 'tests', 'fixtures', 'v1-mini.world');
const STUB = join(root, 'scripts', 'lib', 'app-dialog-stub.cjs');
/** Raster hash (FNV-1a over the Int16 elevation bytes, then the sea level) of tests/fixtures/v1-mini.world. */
const FIXTURE_RASTER = '83330783:0';

class Failure extends Error {}

function sh(cmd, args) {
  const r = spawnSync(process.execPath, [join(root, ...cmd), ...args], { cwd: root, encoding: 'utf8' });
  if (r.status !== 0) throw new Failure(`${cmd.join('/')} failed:\n${(r.stdout + r.stderr).trim().split('\n').slice(-8).join('\n')}`);
}

const fnv = (u8, sea) => {
  let h = 0x811c9dc5;
  for (const b of u8) { h ^= b; h = Math.imul(h, 16777619) >>> 0; }
  return `${h.toString(16)}:${sea}`;
};

const check = (ok, reason) => { if (!ok) throw new Failure(reason); };

async function main() {
  if (argv.includes('--build')) {
    sh(['node_modules', 'vite', 'bin', 'vite.js'], ['build', '--logLevel', 'error']);
    sh(['scripts', 'build-electron.mjs'], []);
  }
  for (const f of [join(root, 'dist', 'index.html'), MAIN, join(root, 'dist-electron', 'preload.cjs')])
    if (!existsSync(f)) return fail(`${f.slice(root.length + 1)} missing: run with --build`);
  if (packaged && !existsSync(resolve(packaged))) return fail(`${packaged} is missing`);
  if (!argv.includes('--build') && !packaged) {
    sh(['scripts', 'build-electron.mjs'], ['--check']);
    const newest = (d) => readdirSync(d, { withFileTypes: true }).reduce((m, e) => Math.max(m, e.isDirectory() ? newest(join(d, e.name)) : statSync(join(d, e.name)).mtimeMs), 0);
    const src = Math.max(newest(join(root, 'src')), statSync(join(root, 'index.html')).mtimeMs);
    if (statSync(join(root, 'dist', 'index.html')).mtimeMs < src) return fail('dist/index.html is older than src/: run with --build');
  }
  let electronExe = packaged ? resolve(packaged) : createRequire(import.meta.url)('electron');
  // a packaged exe brings its own main script and takes no -r
  const shellArgs = packaged ? [] : ['-r', STUB, MAIN];
  if (typeof electronExe !== 'string' || !existsSync(electronExe)) return fail('the Electron binary is missing (node node_modules/electron/install.js)');

  const { decodeWorld, worldInputHash } = await tsImport(pathToFileURL(join(root, 'src/world/index.ts')).href, import.meta.url);
  const fileHashes = (p) => {
    const d = decodeWorld(new Uint8Array(readFileSync(p))).doc;
    return { raster: fnv(new Uint8Array(d.elevation.buffer, d.elevation.byteOffset, d.elevation.byteLength), d.seaLevelM), input: worldInputHash(d) };
  };

  // "~" as in a short Windows path (RUNNER~1 on GitHub): Node writes it %7E in a file URL, Chromium does not
  const tmp = mkdtempSync(join(tmpdir(), 'demiurg~app-'));
  const udd = join(tmp, 'user-data'), work = join(tmp, 'work');
  mkdirSync(udd);
  mkdirSync(work);
  const fixture = join(work, 'fixture.world'), second = join(work, 'second.world'), neu = join(work, 'neu.world');
  copyFileSync(FIXTURE, fixture);
  copyFileSync(FIXTURE, second);
  const want = fileHashes(fixture);
  const env = { ...process.env, ...(argv.includes('--show') ? {} : { DEMIURG_HIDE_WINDOW: '1' }) };
  delete env.ELECTRON_RUN_AS_NODE;
  const lines = [];
  const problems = [];
  let app = null;

  // One launch of the shell and page helpers. The dialog stub answers the page's window.confirm too: a confirm must be
  // announced, through `startConfirms` for one the page shows at start-up, or expectConfirm(pattern, accept) later;
  // any other message box is cancelled and fails the run.
  async function launch(file, startConfirms = []) {
    app = await _electron.launch({
      executablePath: electronExe,
      // --lang: the steps match German texts, whatever the machine's language is
      args: [...shellArgs, `--user-data-dir=${udd}`, '--lang=de', ...(file ? [file] : [])],
      env: { ...env, DEMIURG_SMOKE_CONFIRM: JSON.stringify(startConfirms.map(([re, accept]) => ({ re: re.source, accept }))) },
      cwd: work,
      timeout: 60000,
    });
    const stubbed = await app.evaluate(() => !!globalThis.__dlg);
    if (!stubbed) throw new Failure('the dialog stub is not loaded in the main process');
    const page = await app.firstWindow();
    page.on('console', (m) => { if (m.type() === 'error') problems.push(`console: ${m.text()}`); });
    page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
    page.on('request', (r) => { if (/^(https?|wss?):/i.test(r.url())) problems.push(`network: ${r.url()}`); });
    const ev = (f, a) => page.evaluate(f, a);
    const h = {
      page, ev,
      expectConfirm: (re, accept) => app.evaluate((_e, c) => void globalThis.__dlg.confirm.push(c), { re: re.source, accept }),
      seen: () => app.evaluate(() => globalThis.__dlg.seen.slice()),
      dlg: (fill) => app.evaluate((_e, f) => { const q = globalThis.__dlg; if (f) { q.open.push(...(f.open ?? [])); q.save.push(...(f.save ?? [])); } return q.calls.slice(); }, fill ?? null),
      raster: () => ev(() => {
        const w = window.__app.store.world, e = w.elevation;
        let x = 0x811c9dc5;
        for (const b of new Uint8Array(e.buffer, e.byteOffset, e.byteLength)) { x ^= b; x = Math.imul(x, 16777619) >>> 0; }
        return `${x.toString(16)}:${w.seaLevelM}`;
      }),
      state: () => ev(() => ({ ...window.__app.docs.state, note: [...document.querySelectorAll('[data-doc="note"]')].map((n) => n.textContent).join(' | ') })),
      async until(what, f, ms = 20000) {
        const end = Date.now() + ms;
        for (;;) {
          const v = await f().catch(() => false);
          if (v) return v;
          if (Date.now() > end) throw new Failure(`timed out waiting for ${what}`);
          await page.waitForTimeout(100);
        }
      },
      async paint(lat) {
        await page.click('#tabs button[data-tab="karte"]');
        await page.waitForFunction(() => !!window.__demiurg?.editor, null, { timeout: 30000 });
        await ev((la) => {
          const s = window.__demiurg.editor.session();
          s.beginStroke({ tool: 'land', radiusKm: 800, strength: 1 });
          for (let k = 0; k <= 20; k++) s.strokeTo(la, -30 + 3 * k);
          s.endStroke();
          window.__app.store.docEdited();
        }, lat);
        return { raster: await h.raster(), input: await ev(() => window.__demiurg.editor.hash()) };
      },
    };
    await page.waitForSelector('[data-doc="save"]', { timeout: 60000 });
    await page.waitForFunction(() => !!window.__app?.docs, null, { timeout: 30000 });
    return h;
  }
  const workFiles = () => readdirSync(work).sort().join(',');

  try {
    if (packaged) {
      lines.push(await asShipped(electronExe, join(tmp, 'shipped-data'), work, env));
      electronExe = stubbedCopy(electronExe, join(tmp, 'app'));
    }
    let a = await launch(fixture);

    // 1. window and isolation
    const shell = await app.evaluate(({ app: x, BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows()[0], p = w.webContents.getLastWebPreferences();
      return { title: w.getTitle(), userData: x.getPath('userData'), ci: p.contextIsolation, sandbox: p.sandbox, node: p.nodeIntegration };
    });
    const outside = pathToFileURL(join(root, 'package.json')).href, before = problems.length;
    const pageSide = await a.ev(async (url) => ({
      title: document.title, require: typeof require, process: typeof process, bridge: Object.keys(window.demiurgDesktop ?? {}).sort().join(','),
      fetch: await fetch(url).then((r) => `status ${r.status}`, () => 'blocked'),
    }), outside);
    await a.page.waitForTimeout(200);
    problems.splice(before); // the blocked request's own console line; nothing else ran meanwhile
    lines.push(`window "${shell.title}" contextIsolation ${shell.ci} sandbox ${shell.sandbox} nodeIntegration ${shell.node} page require/process ${pageSide.require}/${pageSide.process} bridge ${pageSide.bridge} fetch package.json ${pageSide.fetch}`);
    check(shell.title === 'Demiurg' && pageSide.title === 'Demiurg', `window title "${shell.title}" / page title "${pageSide.title}", expected Demiurg`);
    check(shell.ci === true && shell.sandbox === true && shell.node === false, 'web preferences are not contextIsolation + sandbox without nodeIntegration');
    check(pageSide.require === 'undefined' && pageSide.process === 'undefined', 'the page sees Node globals');
    check(pageSide.bridge === 'clearRecent,onPending,open,openRecent,recent,remember,save,saveAs,takePending', `the bridge exposes "${pageSide.bridge}"`);
    check(pageSide.fetch === 'blocked', `the page read a file outside dist/ (${pageSide.fetch})`);
    check(resolve(shell.userData) === resolve(udd), `userData is ${shell.userData}, not the temp dir`);

    // 2. the fixture from the command line
    check(want.raster === FIXTURE_RASTER, `the fixture decodes to raster ${want.raster} in Node, pinned ${FIXTURE_RASTER}`);
    await a.until('the command-line file', async () => (await a.state()).name === 'fixture.world' && (await a.raster()) === FIXTURE_RASTER);
    await a.page.click('#tabs button[data-tab="karte"]');
    await a.page.waitForFunction(() => !!window.__demiurg?.editor, null, { timeout: 30000 });
    const inputOpened = await a.ev(() => window.__demiurg.editor.hash());
    lines.push(`argv open fixture.world raster ${FIXTURE_RASTER} input ${inputOpened === want.input ? 'equal' : 'DIFFERS'}`);
    check(inputOpened === want.input, `input hash after opening ${inputOpened}, the file's is ${want.input}`);

    // 3. paint through the hook, save in place
    const p1 = await a.paint(10);
    check(p1.raster !== FIXTURE_RASTER, 'the stroke did not change the raster');
    check((await a.state()).dirty, 'no unsaved state after the stroke');
    await a.page.click('[data-doc="save"]');
    await a.until('the save', async () => !(await a.state()).dirty);
    const onDisk = fileHashes(fixture), calls1 = await a.dlg();
    lines.push(`saved in place raster ${onDisk.raster === p1.raster ? 'equal' : 'DIFFERS'} input ${onDisk.input === p1.input ? 'equal' : 'DIFFERS'} dialogs [${calls1.join(' ')}] files ${workFiles()}`);
    check(onDisk.raster === p1.raster && onDisk.input === p1.input, 'the file on disk does not decode to the page');
    check(!calls1.length, `Speichern opened a dialog (${calls1.join(' ')}) instead of writing in place`);
    check(workFiles() === 'fixture.world,second.world', `work folder after saving: ${workFiles()} (temp file left?)`);

    // 4. single instance: with unsaved changes the page asks, then the running window takes the file
    await a.paint(-20);
    await a.expectConfirm(/ungespeicherte Änderungen/, true);
    const t0 = Date.now();
    const r2 = spawnSync(electronExe, [...shellArgs, `--user-data-dir=${udd}`, second], { env, cwd: work, timeout: 30000 });
    await a.until('the second-launch file', async () => (await a.state()).name === 'second.world' && (await a.raster()) === FIXTURE_RASTER);
    const wins = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);
    const seen4 = await a.seen();
    lines.push(`second launch exit ${r2.status} after ${Date.now() - t0} ms, asked [${seen4.join(' | ')}], opened second.world in the running window (${wins} window)`);
    check(r2.status === 0 && wins === 1, 'the second launch did not hand over and quit');
    check(seen4.length === 1 && !seen4[0].startsWith('UNEXPECTED'), 'the page did not ask exactly once before replacing unsaved changes');

    // 5. Neu + Speichern through the save dialog
    await a.page.click('[data-doc="new"]');
    await a.page.click('[data-doc="create"]');
    const ocean = await a.raster();
    await a.dlg({ save: [neu] });
    await a.page.click('[data-doc="save"]');
    await a.until('the save as', async () => (await a.state()).name === 'neu.world' && !(await a.state()).dirty);
    const calls2 = await a.dlg(), neuDisk = fileHashes(neu);
    lines.push(`save as neu.world dialogs [${calls2.join(' ')}] raster ${neuDisk.raster === ocean ? 'equal' : 'DIFFERS'}`);
    check(neuDisk.raster === ocean && calls2.length === 1 && calls2[0].startsWith('save:'), 'saveAs did not go through one save dialog to neu.world');

    // 6. Öffnen through the open dialog: the painted fixture comes back
    await a.dlg({ open: [fixture] });
    await a.page.click('[data-doc="open"]');
    await a.until('the dialog open', async () => (await a.state()).name === 'fixture.world' && (await a.raster()) === p1.raster);
    const calls3 = await a.dlg();
    lines.push(`open dialog fixture.world raster equal, dialogs [${calls3.join(' ')}], files ${workFiles()}`);
    check(calls3.length === 2 && calls3[1] === 'open', 'Öffnen did not use exactly one open dialog');

    // 7. restart: unsaved draft vs. a file on the command line; then Speichern after the restart
    const p7 = await a.paint(40);
    await a.ev(() => window.__app.docs.flushDraft());
    await app.close();
    a = await launch(second, [[/Entwurf .* ungespeicherte Änderungen/, false]]);
    await a.until('the restored draft', async () => (await a.state()).name === 'fixture.world' && (await a.raster()) === p7.raster);
    const st7 = await a.state();
    const seen7 = await a.seen();
    lines.push(`restart with second.world over an unsaved draft: asked [${seen7.join(' | ')}], declined, draft fixture.world dirty ${st7.dirty}`);
    check(seen7.length === 1 && !seen7[0].startsWith('UNEXPECTED') && st7.dirty, 'the restart did not ask exactly once before replacing the unsaved draft, or lost it');
    await a.dlg({ save: [fixture] });
    await a.page.click('[data-doc="save"]');
    await a.until('the save after the restart', async () => !(await a.state()).dirty);
    const calls7 = await a.dlg(), disk7 = fileHashes(fixture);
    lines.push(`save after restart dialogs [${calls7.join(' ')}] raster ${disk7.raster === p7.raster ? 'equal' : 'DIFFERS'} files ${workFiles()}`);
    check(calls7.length === 1 && calls7[0] === `save:${fixture}`, `after a restart Speichern should ask once with ${fixture} preselected`);
    check(disk7.raster === p7.raster, 'the file saved after the restart does not decode to the page');

    // 8. the fine grid: refine, paint, save in place, reopen
    await a.expectConfirm(/2[.,]880 × 1[.,]440/, true);
    await a.page.click('#tabs button[data-tab="karte"]');
    await a.page.click('[data-edit="refine"]', { timeout: 10000 });
    const p8 = await a.paint(-40);
    await a.page.click('[data-doc="save"]');
    await a.until('the save of the fine world', async () => !(await a.state()).dirty);
    const disk8 = fileHashes(fixture);
    await a.page.click('[data-doc="new"]');
    await a.page.click('[data-doc="create"]');
    await a.dlg({ open: [fixture] });
    await a.page.click('[data-doc="open"]');
    await a.until('the fine world again', async () => (await a.state()).name === 'fixture.world' && (await a.raster()) === p8.raster);
    const size8 = await a.ev(() => `${window.__app.store.world.width}x${window.__app.store.world.height}`), calls8 = await a.dlg();
    lines.push(`fine grid ${size8}: saved in place, input ${disk8.input === p8.input ? 'equal' : 'DIFFERS'}, reopened raster equal, dialogs [${calls8.join(' ')}]`);
    check(size8 === '2880x1440' && disk8.raster === p8.raster && disk8.input === p8.input, 'the refined world was not saved and reopened unchanged');
    check(calls8.length === 2 && calls8[1] === 'open', 'saving the refined world opened a dialog instead of writing in place');
    check(workFiles() === 'fixture.world,neu.world,second.world', `work folder at the end: ${workFiles()}`);

    // 9. a checkpoint set travels with the world
    const cpFile = join(tmp, 'mein-satz.json');
    writeFileSync(cpFile, JSON.stringify({ version: 1, pruefpunkte: [{ id: 'mild', name: 'Mild', saeulen: ['binnen'], jahresmittel: { min: 5 } }] }));
    const openViaDialog = async (path) => {
      await a.dlg({ open: [path] });
      await a.page.click('[data-doc="open"]');
      await a.until(`opening ${path}`, async () => (await a.state()).name === path.split(/[\\/]/).pop() && !(await a.state()).dirty);
    };
    const newWorld = async () => {
      await a.page.click('[data-doc="new"]');
      await a.page.click('[data-doc="create"]');
      await a.until('the new world', async () => (await a.state()).name === null);
    };
    const save = async () => {
      await a.page.click('[data-doc="save"]');
      await a.until('the save', async () => !(await a.state()).dirty);
    };
    const shownSet = () => a.ev(() => `${document.querySelector('#view [data-cp="source"]')?.textContent ?? ''} / ${window.__app.store.result?.checkpoints.map((c) => c.id).join(',')}`);
    const fileSet = (p) => decodeWorld(new Uint8Array(readFileSync(p))).doc.checkpoints;
    await a.page.click('#tabs button[data-tab="pruef"]');
    await a.page.locator('#view [data-cp="file"]').setInputFiles(cpFile);
    await a.until('the loaded set', async () => /mein-satz\.json \/ mild$/.test(await shownSet()), 60000);
    check((await a.state()).dirty, 'loading a checkpoint set did not mark the world as changed');
    await save();
    check(fileSet(fixture)?.source === 'mein-satz.json', 'the saved file does not carry the checkpoint set');
    await newWorld();
    await a.until('the standard set in a new world', async () => /pruefpunkte\.json \/ riffe,/.test(await shownSet()), 60000);
    await openViaDialog(fixture);
    await a.until('the set of the reopened file', async () => /mein-satz\.json \/ mild$/.test(await shownSet()), 60000);
    await a.page.click('#view [data-cp="reset"]');
    await a.until('the standard set', async () => /pruefpunkte\.json \/ riffe,/.test(await shownSet()) && (await a.state()).dirty, 60000);
    await save();
    check(fileSet(fixture) === undefined, '"Standard" left the checkpoint set in the file');
    lines.push('checkpoints: loaded set saved, back with its source after reopening, "Standard" removed it from the file');

    // 10. recent files
    await openViaDialog(second);
    await openViaDialog(fixture);
    await newWorld(); // a pristine world clears the draft, so the next start shows the start screen
    await a.ev(() => window.__app.docs.flushDraft());
    await app.close();
    a = await launch(null);
    const entries = (scope) => a.ev((s) => [...document.querySelectorAll(`${s} [data-recent="open"]`)].map((b) => b.textContent).join(','), scope);
    await a.until('the list on the start screen', async () => (await entries('#view')) === 'fixture.world,second.world,neu.world');
    // a drop noticed through the header reaches the start screen's list too
    rmSync(neu);
    await a.page.click('[data-doc="recent"]');
    await a.until('both lists without the deleted file', async () =>
      (await entries('[data-doc="recent-box"]')) === 'fixture.world,second.world' && (await entries('#view')) === 'fixture.world,second.world');
    await a.page.click('#view [data-recent="open"] >> nth=0');
    await a.until('the recent file', async () => (await a.state()).name === 'fixture.world');
    const calls10 = await a.dlg();
    check(!calls10.length, `opening a recent file showed a dialog (${calls10.join(' ')})`);
    await a.paint(15);
    await save();
    check(!(await a.dlg()).length, 'a file opened from the list was not saved in place');
    rmSync(second);
    await a.page.click('[data-doc="recent"]');
    await a.until('the list in the header', async () => (await entries('[data-doc="recent-box"]')) === 'fixture.world');
    const goneNote = await a.ev(() => document.querySelector('[data-recent="gone"]')?.textContent ?? '');
    check(goneNote.includes('second.world'), `no note about the deleted file: "${goneNote}"`);
    await a.page.click('[data-recent="clear"]');
    await a.until('the empty list', async () => !!(await a.page.$('[data-doc="recent-box"] [data-recent="empty"]')));
    const listFile = JSON.parse(readFileSync(join(udd, 'recent-files.json'), 'utf8'));
    check(Array.isArray(listFile) && listFile.length === 0, 'the list file is not empty after "Liste leeren"');
    lines.push(`recent files: listed after a restart, first opened with one click and saved in place, deleted one dropped with a note, list cleared`);

    // 11. the language switch: the reload keeps the unsaved world and the right to save in place; the choice outlives a restart
    const pageLang = () => a.ev(() => `${navigator.language.slice(0, 2)} ${document.documentElement.lang}`);
    const p11 = await a.paint(25);
    check((await pageLang()) === 'de de', `before the switch the language is "${await pageLang()}"`);
    await a.page.click('#lang');
    await a.until('the English page', async () => (await pageLang()) === 'de en' && (await a.state()).name === 'fixture.world' && (await a.raster()) === p11.raster);
    check((await a.state()).dirty, 'the language switch lost the unsaved state');
    await save();
    check(fileHashes(fixture).raster === p11.raster && !(await a.dlg()).length, 'after the language switch the file was not saved in place');
    await app.close();
    a = await launch(null);
    await a.until('English after a restart', async () => (await pageLang()) === 'de en' && (await a.raster()) === p11.raster);
    lines.push('language switch: English with the unsaved world, saved in place without a dialog, still English after a restart');
    check(!(await a.seen()).some((x) => x.startsWith('UNEXPECTED')), 'an unexpected message box came up');
    check(!problems.length, problems[0]);
    console.log(lines.join('\n'));
    console.log('app ok');
    return 0;
  } catch (e) {
    return fail(e instanceof Failure ? e.message : (e?.stack ?? String(e)), lines, problems);
  } finally {
    await app?.close().catch(() => {});
    if (argv.includes('--keep')) console.log(`kept ${tmp}`);
    else rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

/** One start of the packaged exe as it is: its window comes up on the start screen, from inside app.asar. */
async function asShipped(exe, udd, cwd, env) {
  mkdirSync(udd);
  const app = await _electron.launch({ executablePath: exe, args: [`--user-data-dir=${udd}`], env, cwd, timeout: 60000 });
  try {
    // nothing should ask anything here; if something does, no native dialog comes up and the step fails
    await app.evaluate(({ dialog }) => {
      globalThis.__asked = [];
      for (const f of ['showOpenDialog', 'showSaveDialog', 'showMessageBox', 'showOpenDialogSync', 'showSaveDialogSync', 'showMessageBoxSync', 'showErrorBox'])
        dialog[f] = () => void globalThis.__asked.push(f);
    });
    const page = await app.firstWindow();
    await page.waitForSelector('[data-start="earth"]', { timeout: 60000 });
    const asked = await app.evaluate(() => globalThis.__asked);
    check(!asked.length, `the exe asked at start-up (${asked.join(' ')})`);
    const main = await app.evaluate(({ app: x }) => ({ packaged: x.isPackaged, path: x.getAppPath(), version: x.getVersion(), userData: x.getPath('userData') }));
    const title = await page.title();
    check(main.packaged && /app\.asar$/.test(main.path), `the exe does not run its app.asar (${main.path})`);
    check(resolve(main.userData) === resolve(udd), `userData is ${main.userData}, not the temp dir`);
    check(title === 'Demiurg', `page title "${title}"`);
    return `as shipped: ${basename(exe)} ${main.version} from app.asar, start screen`;
  } finally {
    await app.close();
  }
}

/** A copy of the packaged folder in which resources/app loads the dialog stub and then the shipped app.asar. */
function stubbedCopy(exe, to) {
  cpSync(dirname(exe), to, { recursive: true });
  const res = join(to, 'resources');
  renameSync(join(res, 'app.asar'), join(res, 'shipped.asar'));
  mkdirSync(join(res, 'app'));
  writeFileSync(join(res, 'app', 'package.json'), JSON.stringify({ name: 'demiurg', main: 'main.cjs' }));
  writeFileSync(join(res, 'app', 'main.cjs'), `require(${JSON.stringify(STUB)});\nrequire('../shipped.asar/dist-electron/main.cjs');\n`);
  return join(to, basename(exe));
}

function fail(reason, lines = [], problems = []) {
  if (lines.length) console.log(lines.join('\n'));
  for (const p of problems.slice(0, 3)) console.log(`  ${p}`);
  console.log(`FAIL ${reason}`);
  return 1;
}

process.exit(await main().catch((e) => fail(e instanceof Failure ? e.message : (e?.stack ?? String(e)))));
