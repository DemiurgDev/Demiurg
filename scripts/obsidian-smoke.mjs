// obsidian-smoke.mjs: end-to-end test of the plugin inside a real Obsidian (M15), driven by Playwright over the
// debugging port. Obsidian runs from .cache/obsidian on a temp profile and a temp copy of test-vault, shielded from
// the owner's Obsidian (scripts/lib/obsidian-sandbox.mjs, obsidian-shim.cjs). The input is real mouse input. Windows only.
// Steps: 1 sandbox (every process of the test names the temp profile, the shim runs with its own pipe); 2 the plugin
// is loaded, its command opens the globe in the right side leaf: canvas, painted globe, 3 regions; 3 opening a
// country's note turns the globe to it, near enough to see it whole; 4 a click on a country opens its note in the main area, a drag does not;
// 5 a country without a note: the notice, no file until `Notiz anlegen` is pressed, then the note, and a later click
// opens it; 6 the obsidian:// link in Willkommen.md with the globe closed: the click hands the URL to the system (the
// shim records it), a second launch with that URL, as Windows would do it, opens the globe at the country; 7 the world
// file replaced on disk by the desktop shell's own writer (temp file and rename; with the view's mtime poll held, so
// through Obsidian's `modify` event alone) and overwritten in place, each read and repainted within 3 s. At the end: no
// page error, no console error, nothing else handed to the system; and after a failed run as well: test-vault and the
// system's obsidian:// handler unchanged.
//   node scripts/obsidian-smoke.mjs [--fine] [--fetch] [--show] [--keep] [--shot]
//   --fine   the temp vault's world refined to 2880 x 1440 cells first (M24)
//   --fetch  download Obsidian first when it is missing (250 MB; owner approval); without it a missing one fails
//   --show   leave the window on the screen; --keep  keep both temp folders
//   --shot   write .shots/obsidian.png (the whole window after step 4)
// Exit 0 ok, 1 failed, 2 wrong usage.
import { chromium } from 'playwright-core';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { tsImport } from 'tsx/esm/api';
import { OBSIDIAN_VERSION, fetchObsidian, linkHandler, makeSandbox, obsidianExe } from './lib/obsidian-sandbox.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const KNOWN = ['--fine', '--fetch', '--show', '--keep', '--shot'];
if (argv.some((a) => !KNOWN.includes(a))) {
  console.error(`usage: obsidian-smoke.mjs [${KNOWN.join('] [')}]`);
  process.exit(2);
}
const WORLD = 'Welten/Beispiel.world', NOTE = (n) => `Länder/Region ${n}.md`;
/** Limit for a changed world file to show, ms (M15 brief). */
const RELOAD_MS = 3000;

class Failure extends Error {}
const check = (ok, reason) => { if (!ok) throw new Failure(reason); };
const ts = (p) => tsImport(pathToFileURL(join(root, p)).href, import.meta.url);

/** Every file of a folder with a hash of its bytes, one line each. */
function listing(dir) {
  return readdirSync(dir, { recursive: true }).map(String).filter((f) => statSync(join(dir, f)).isFile()).sort()
    .map((f) => `${f} ${createHash('sha1').update(readFileSync(join(dir, f))).digest('hex')}`).join('\n');
}
const testVault = () => `${spawnSync('git', ['status', '--porcelain', '--', 'test-vault'], { cwd: root, encoding: 'utf8' }).stdout}\n${listing(join(root, 'test-vault'))}`;

/** Command lines of a process and its children. */
function commandLines(pid) {
  return new Promise((done) => {
    const p = spawn('powershell', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process -Filter "ProcessId=${pid} OR ParentProcessId=${pid}" | ForEach-Object { $_.CommandLine }`]);
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.on('close', () => done(out.split(/\r?\n/).filter((l) => l.includes('Obsidian.exe'))));
  });
}

async function main() {
  if (process.platform !== 'win32') return fail('Windows only: the shield around the test Obsidian was built for Windows');
  if (!obsidianExe()) {
    if (!argv.includes('--fetch')) return fail(`Obsidian ${OBSIDIAN_VERSION} is not in .cache/obsidian: run with --fetch (250 MB download, needs the owner's approval)`);
    await fetchObsidian();
  }
  const build = spawnSync(process.execPath, [join(root, 'scripts', 'build-plugin.mjs')], { cwd: root, encoding: 'utf8' });
  if (build.status !== 0) return fail(`build-plugin.mjs failed:\n${build.stdout}${build.stderr}`);
  const [{ decodeWorld, encodeWorld }, { makeGrid, regionStats, refineWorld }, { regionAt }, { writeFileAtomic }] =
    await Promise.all([ts('src/world/index.ts'), ts('src/map/index.ts'), ts('plugin/links.ts'), ts('electron/files.ts')]);

  const before = testVault(), handler = linkHandler();
  const lines = [], problems = [];
  let reason = null;
  try {
    await steps(lines, problems, { decodeWorld, encodeWorld, makeGrid, regionStats, refineWorld, regionAt, writeFileAtomic });
  } catch (e) {
    reason = e instanceof Failure ? e.message : (e?.stack ?? String(e));
  }
  // what the run left behind, whatever its outcome
  const left = [];
  if (testVault() !== before) left.push('test-vault changed during the run (git status test-vault)');
  if (linkHandler() !== handler) left.push(`the system's obsidian:// handler changed; it was: ${handler || '(none)'}`);
  if (reason || left.length) return fail([...left, reason].filter(Boolean).join('\nFAIL '), lines, problems);
  console.log(`${lines.join('\n')}\nobsidian ok`);
  return 0;
}

/** The steps of the header, on a sandbox of their own; throws on the first miss. */
async function steps(lines, problems, { decodeWorld, encodeWorld, makeGrid, regionStats, refineWorld, regionAt, writeFileAtomic }) {
  const box = await makeSandbox({ show: argv.includes('--show') });
  for (const s of ['SIGINT', 'SIGTERM']) process.once(s, () => void box.dispose().finally(() => process.exit(1)));
  let browser = null;
  try {
    const worldPath = join(box.vault, WORLD);
    rmSync(join(box.vault, NOTE(3))); // the country without a note (step 5)
    let doc = decodeWorld(new Uint8Array(readFileSync(worldPath))).doc;
    if (argv.includes('--fine')) {
      doc = refineWorld(doc, 1440);
      writeFileSync(worldPath, encodeWorld(doc));
    }
    const stats = regionStats(makeGrid(doc.width, doc.height), doc.regionMap);
    const centre = (n) => stats.get(doc.regions.find((r) => r.id === `region-${n}`).index);

    browser = await chromium.connectOverCDP(`http://127.0.0.1:${await box.start()}`);
    const until = async (what, f, ms = 10000) => {
      for (const t0 = Date.now(); ;) {
        const v = await f();
        if (v) return { v, ms: Date.now() - t0 };
        if (Date.now() - t0 > ms) throw new Failure(`timed out after ${ms} ms waiting for ${what}`);
        await new Promise((r) => setTimeout(r, 25));
      }
    };
    const page = (await until('the vault window', () => browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().startsWith('app://')))).v;
    page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error') problems.push(`console: ${m.text()}`); });
    const ev = (f, a) => page.evaluate(f, a);
    await page.waitForFunction(() => window.app?.workspace?.layoutReady, null, { timeout: 30000 });

    // 1. sandbox
    const cmds = commandLines(box.pid); // takes about a second: checked at the end
    const own = await ev(() => ({ userData: window.electron.remote.app.getPath('userData'), base: app.vault.adapter.getBasePath(), version: window.electron.remote.app.getVersion() }));
    const shim = box.log('loaded');
    check(resolve(own.userData) === resolve(box.profile) && resolve(own.base) === resolve(box.vault), `Obsidian uses ${own.userData} and the vault ${own.base}, not the temp folders`);
    check(shim.length === 1 && shim[0].startsWith(`${box.pid} demiurg-`), `the shim did not run in the test process (${shim})`);

    // 2. plugin, view, canvas, regions
    const tOpen = Date.now();
    const plug = await ev(() => ({ on: !!app.plugins.plugins.demiurg, cmd: app.commands.executeCommandById('demiurg:open-globe') }));
    check(plug.on && plug.cmd, `plugin loaded ${plug.on}, command found ${plug.cmd}`);
    const globe = () => ev(() => {
      const leaf = app.workspace.getLeavesOfType('demiurg-globe')[0], v = leaf?.view, c = v?.containerEl.querySelector('canvas');
      if (!v?.doc || !c) return null;
      const r = c.getBoundingClientRect(), at = v.viewer.view(), host = v.contentEl.getBoundingClientRect();
      if (Math.abs(r.width - host.width) > 1 || Math.abs(r.height - host.height) > 1) return null; // sized with the first frame
      return {
        status: v.status, message: v.message, loads: v.loads, side: leaf.getRoot() === app.workspace.rightSplit, x: r.left, y: r.top, w: r.width, h: r.height,
        lat: at.latDeg, lon: at.lonDeg, regions: v.doc.regions.map((x) => x.name), title: leaf.getDisplayText(),
      };
    });
    const g = (await until('the globe view with a canvas that fills its leaf', globe)).v;
    check(g.status === 'ok' && !g.message && g.side, `view status ${g.status} "${g.message}", in the right side leaf ${g.side}`);
    check(g.regions.length === 3, `${g.regions.length} regions loaded, expected 3`);
    check(g.w > 100 && g.h > 100, `canvas is ${g.w}x${g.h}`);
    const shot = async () => { const q = await globe(); return page.screenshot({ clip: { x: q.x, y: q.y, width: q.w, height: q.h } }); };
    /** Bytes of a PNG of the globe: a blank canvas compresses to almost nothing. */
    const png = await until('a painted globe', async () => { const n = (await shot()).length; return n > 15000 && n; });
    const shownMs = Date.now() - tOpen;
    lines.push(`Obsidian ${own.version}: view "${g.title}" status ${g.status}, canvas ${Math.round(g.w)}x${Math.round(g.h)} (PNG ${Math.round(png.v / 1000)} kB), ${g.regions.length} regions, world ${doc.width}x${doc.height} shown ${shownMs} ms after the command`);

    /** Waits until the camera stands over the centre of region n. */
    const isOver = async (n) => {
      const q = await globe(), c = centre(n);
      return !!q && Math.abs(q.lat - c.latDeg) < 0.5 && Math.abs(((q.lon - c.lonDeg + 540) % 360) - 180) < 0.5;
    };
    const over = (n) => until(`the globe over region-${n}`, () => isOver(n), 5000);
    const active = () => ev(() => { const l = app.workspace.getMostRecentLeaf(); return { path: app.workspace.getActiveFile()?.path ?? '', main: l?.getRoot() === app.workspace.rootSplit }; });
    const opened = (path) => until(`${path} in the main area`, async () => { const a = await active(); return a.main && a.path === path; });
    const files = () => ev(() => app.vault.getFiles().map((f) => f.path).sort().join('|'));
    const openNote = (path) => ev((p) => app.workspace.getLeaf(false).openFile(app.vault.getFileByPath(p)), path);
    /** Pixel (page coordinates) of a point of region n that is not under the camera, away from its border. */
    const pixelOf = async (n) => {
      const q = await globe(), pts = [];
      for (let y = 20; y < q.h - 20; y += 12) for (let x = 20; x < q.w - 20; x += 12) pts.push([x, y]);
      const at = await ev((ps) => { const v = app.workspace.getLeavesOfType('demiurg-globe')[0].view.viewer; return ps.map(([x, y]) => [[0, 0], [8, 0], [-8, 0], [0, 8], [0, -8]].map(([a, b]) => v.pick(x + a, y + b))); }, pts);
      const k = at.findIndex((ps) => ps.every((p) => p && regionAt(doc, p.latDeg, p.lonDeg)?.id === `region-${n}`));
      check(k >= 0, `region-${n} is not on the visible side of the globe`);
      return { x: q.x + pts[k][0], y: q.y + pts[k][1] };
    };

    // 3. follow mode
    check(!(await isOver(2)), 'the globe starts over region-2, so following its note would prove nothing');
    await openNote(NOTE(2));
    const f2 = await over(2);
    /** Share of the cells of region n on the near side of the globe that lie beside the canvas, once the flight is over. */
    const cut = async (n) => {
      await page.waitForTimeout(800);
      const index = doc.regions.find((r) => r.id === `region-${n}`).index, step = Math.ceil(doc.regionMap.length / 20000), pts = [];
      for (let k = 0; k < doc.regionMap.length; k += step) if (doc.regionMap[k] === index) pts.push([90 - ((Math.floor(k / doc.width) + 0.5) * 180) / doc.height, -180 + (((k % doc.width) + 0.5) * 360) / doc.width]);
      return ev((ps) => {
        const v = app.workspace.getLeavesOfType('demiurg-globe')[0].view.viewer, w = v.canvas.clientWidth, h = v.canvas.clientHeight;
        const near = ps.map(([a, b]) => v.project(a, b)).filter((p) => p.front);
        return near.filter((p) => p.x < 0 || p.x > w || p.y < 0 || p.y > h).length / near.length;
      }, pts);
    };
    const cut2 = await cut(2);
    await openNote(NOTE(1));
    const f1 = await over(1), cut1 = await cut(1);
    lines.push(`follow: Region 2.md after ${f2.ms} ms, Region 1.md after ${f1.ms} ms; cells beside the canvas ${(100 * cut2).toFixed(1)} % and ${(100 * cut1).toFixed(1)} %`);
    check(cut1 === 0 && cut2 === 0, 'a country flown to does not fit the canvas');

    // 4. a drag, then a click
    /** Turns the globe to a place 10° west of the centre of region n, so that a flight to the centre shows. */
    const look = async (n) => {
      await ev((c) => app.workspace.getLeavesOfType('demiurg-globe')[0].view.viewer.flyTo(c.latDeg, c.lonDeg - 10, { durationMs: 0 }), centre(n));
      check(!(await isOver(n)), `the globe still stands over region-${n}`);
    };
    await look(2);
    const d = await pixelOf(2), from = await globe();
    await page.mouse.move(d.x, d.y);
    await page.mouse.down();
    await page.mouse.move(d.x + 40, d.y + 10, { steps: 5 });
    await page.mouse.up();
    await until('the drag to turn the globe', async () => Math.abs((await globe()).lon - from.lon) > 1);
    await page.waitForTimeout(300);
    check((await active()).path === NOTE(1), `a drag opened ${(await active()).path}`);
    await look(2);
    const p2 = await pixelOf(2);
    await page.mouse.click(p2.x, p2.y);
    await opened(NOTE(2));
    const c2 = await over(2);
    lines.push(`mouse: a drag opens nothing, a click opens ${NOTE(2)} in the main area, the globe centres it (${c2.ms} ms)`);

    if (argv.includes('--shot')) await page.screenshot({ path: join(root, '.shots', 'obsidian.png') });

    // 5. a country without a note
    const list0 = await files();
    check(!list0.includes(NOTE(3)), 'region-3 has a note before the test');
    await look(3);
    const p3 = await pixelOf(3);
    await page.mouse.click(p3.x, p3.y);
    const button = page.locator('.notice .demiurg-notice-button');
    await button.waitFor({ timeout: 5000 });
    const notice = await page.locator('.notice').last().innerText();
    await page.waitForTimeout(300);
    check((await files()) === list0 && !existsSync(join(box.vault, NOTE(3))) && (await active()).path === NOTE(2), 'the click alone created or opened a note');
    await button.click();
    await opened(NOTE(3));
    const text = readFileSync(join(box.vault, NOTE(3)), 'utf8');
    check(/^---\ndemiurg-region: "?region-3"?\n---/.test(text), `the new note starts with ${JSON.stringify(text.slice(0, 60))}`);
    await openNote(NOTE(1));
    await over(1);
    await look(3);
    const p3b = await pixelOf(3);
    await page.mouse.click(p3b.x, p3b.y);
    await opened(NOTE(3));
    check((await files()) === [...list0.split('|'), NOTE(3)].sort().join('|'), `files after the second click: ${await files()}`);
    lines.push(`no note: "${notice.replace(/\s+/g, ' ')}", no file before the button, then ${NOTE(3)}; the next click opens it`);

    // 6. the link in Willkommen.md, globe closed
    await ev(async () => { app.workspace.detachLeavesOfType('demiurg-globe'); await app.workspace.getLeaf(false).setViewState({ type: 'markdown', state: { file: 'Willkommen.md', mode: 'preview' }, active: true }); });
    await page.locator('.markdown-reading-view a[href^="obsidian://demiurg"]').click({ timeout: 5000 });
    const url = (await until('the link to reach the system', () => box.log('external')[0])).v;
    check(url === 'obsidian://demiurg?region=region-2', `the link hands over ${url}`);
    const second = await box.openUrl(url);
    check(second.code === 0, `the second launch ended with ${second.code}: ${second.out}`);
    const l2 = await over(2);
    lines.push(`link: ${url} through a second launch (exit ${second.code}) opens the closed globe at region-2 (${l2.ms} ms)`);

    // 7. the world file changes on disk
    const holdPoll = (on) => ev((v) => { app.workspace.getLeavesOfType('demiurg-globe')[0].view.polling = v; }, on);
    /** A new name for region 1, and land and sea swapped so that the picture changes. */
    const change = async (how, name, write) => {
      doc.regions[0].name = name;
      for (let i = 0; i < doc.elevation.length; i++) doc.elevation[i] = -doc.elevation[i];
      const bytes = encodeWorld(doc);
      let old = await shot();
      await until('a globe at rest', async () => { const s = await shot(), same = s.equals(old); old = s; return same; });
      const t0 = Date.now();
      await write(bytes);
      const read = await until(`the reload after ${how}`, async () => (await globe())?.regions[0] === name, RELOAD_MS);
      await until(`the new picture after ${how}`, async () => !(await shot()).equals(old), RELOAD_MS);
      const ms = Date.now() - t0, q = await globe();
      check(ms <= RELOAD_MS && q.status === 'ok' && !q.message, `${how}: ${ms} ms, status ${q.status} "${q.message}"`);
      return `${how} read after ${read.ms} ms, new picture seen after ${ms} ms`;
    };
    await holdPoll(true);
    const r1 = await change('temp file and rename', 'Umbenannt A', (b) => writeFileAtomic(worldPath, b));
    await holdPoll(false);
    const r2 = await change('overwrite in place', 'Umbenannt B', async (b) => writeFileSync(worldPath, b));
    lines.push(`reload (poll held): ${r1}`, `reload: ${r2} (limit ${RELOAD_MS} ms)`);

    // end: what the run left behind
    const all = await cmds;
    check(all.length > 1 && all.every((l) => l.includes(`--user-data-dir=${box.profile}`) || l.includes(`--user-data-dir="${box.profile}"`)), `a process without the temp profile:\n${all.join('\n')}`);
    lines.push(`sandbox: ${all.length} processes, all with --user-data-dir=${box.profile}`);
    const out = [...box.log('external').slice(1), ...box.log('path'), ...box.log('protocol')];
    check(!out.length, `handed to the system: ${out.join(', ')}`);
    check(!problems.length, problems[0]);
  } finally {
    await browser?.close().catch(() => {});
    await box.dispose({ keep: argv.includes('--keep') });
    if (argv.includes('--keep')) console.log(`kept ${box.vault} and ${box.profile}`);
  }
}

function fail(reason, lines = [], problems = []) {
  if (lines.length) console.log(lines.join('\n'));
  for (const p of problems.slice(0, 3)) console.log(`  ${p}`);
  console.log(`FAIL ${reason}`);
  return 1;
}

process.exit(await main().catch((e) => fail(e instanceof Failure ? e.message : (e?.stack ?? String(e)))));
