// Tabs check of the smoke test. Contract: tabsDump(browser, file, lang, mode) returns every text the user can reach outside
// the sidebar, as lines "scenario/tab: text": text nodes, tooltips and labels of the page, what is drawn on canvases,
// chart hovers, dialogs, and the text of downloads and copies. It visits every tab, clicks every control of a view and
// raises the rare warnings. tabsChecks() is the page check "tabs": the English dump holds no German word, and the run
// has no page errors. `node scripts/lib/smoke-tabs.mjs <de|en> <file.html> <out.txt>` writes a thorough dump (hovers
// after every control; a few minutes) to compare two builds: a translation must not change the German text.
import { writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { germanWord } from './smoke-sidebar.mjs';

/** Parameter states on top of a preset, with the tabs that show their texts. */
const STATES = [
  { name: 'guest', preset: 3, tabs: ['klima', 'pruef', 'gastring', 'himmel', 'orrery', 'globus'], set: { 'guest.enabled': true, 'guest.semiMajorAU': 34, 'guest.eccentricity': 0.85, 'guest.inclinationDeg': 45, 'planet.gravityMode': 'g', 'planet.gravityG': 2, 'moons.fallEnabled': true } },
  { name: 'near', preset: 3, tabs: ['klima', 'monde'], set: { 'guest.enabled': true, 'guest.semiMajorAU': 40, 'guest.eccentricity': 0.77, 'guest.inclinationDeg': 36, 'moons.fallEnabled': true, 'moons.fallRadiusKmAtEarth': 12000 } },
  { name: 'off', preset: 3, tabs: ['klima', 'pruef', 'gastring', 'monde', 'globus', 'orrery', 'himmel'], set: { 'ring.enabled': false, 'guest.enabled': false, 'moons.fallEnabled': true, 'moons.fallRadiusKmAtEarth': 60000 } },
  { name: 'hot', preset: 0, tabs: ['klima'], set: { 'planet.semiMajorAU': 0.7, 'planet.densityGcm3': 2, 'planet.gravityMode': 'rho' } },
];

// Buttons that replace the world or repeat a run of a minute (the stability map is computed once).
const SKIP_BUTTONS = /verfeinern|refine|Neue Welt|New world|^Neu$|^New$|Öffnen|^Open$|Speichern unter|Save as|Neu starten|^Restart$|Neu berechnen|^Recompute$/i;
const MAX_CLICKS = 40;

async function settle(page) {
  await page.waitForFunction(() => {
    const s = window.__app?.store;
    return !!s && !s.busy && !s.stabilityBusy && !s.ringScanBusy && !s.stabMapBusy && !!s.result;
  }, undefined, { timeout: 180000 });
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 60)))));
}

/** Every text on the page outside the sidebar, plus what was drawn, saved or asked since the last call. */
function collect(page) {
  return page.evaluate(() => {
    const out = [];
    const walk = (n) => {
      if (n.nodeType === 3) {
        for (const l of n.textContent.split('\n')) if (l.trim()) out.push(l.trim());
        return;
      }
      if (n.nodeType !== 1 || n.id === 'sidebar' || n.tagName === 'SCRIPT' || n.tagName === 'STYLE') return;
      for (const a of ['title', 'placeholder', 'aria-label']) if (n.getAttribute(a)) out.push(`${a}: ${n.getAttribute(a)}`);
      for (const c of n.childNodes) walk(c);
    };
    walk(document.body);
    for (const x of window.__drawn.splice(0)) out.push(`canvas: ${x}`);
    for (const x of window.__saved.splice(0)) for (const l of x.split('\n')) if (l.trim()) out.push(`saved: ${l.trim()}`);
    for (const x of window.__dialogs.splice(0)) out.push(`dialog: ${x}`);
    return out;
  });
}

async function hover(page, add) {
  const canvases = page.locator('#view canvas');
  const one = async (c) => {
    if (!(await c.isVisible())) return;
    await c.scrollIntoViewIfNeeded({ timeout: 5000 });
    const b = await c.boundingBox();
    if (!b) return;
    for (const fx of [0.15, 0.5, 0.85]) {
      for (const fy of [0.2, 0.5, 0.8]) {
        await page.mouse.move(b.x + b.width * fx, b.y + b.height * fy);
        add(await page.evaluate(() => {
          const t = document.getElementById('tooltip');
          return t && t.style.display !== 'none' ? t.textContent.split('\n').map((l) => `tip: ${l}`) : [];
        }));
      }
    }
    await page.mouse.move(1, 1);
  };
  for (let i = 0; i < (await canvases.count()); i++) {
    // a late result can rebuild the view under the mouse: look again once
    await one(canvases.nth(i)).catch(async () => {
      await settle(page);
      await one(canvases.nth(i));
    });
  }
}

/** One tab: what it shows at first, on hover, and after each of its controls. */
async function visit(page, tab, explore, thorough, add) {
  const open = async () => {
    await page.click(`#tabs button[data-tab=${JSON.stringify(tab)}]`);
    await settle(page);
  };
  await open();
  add(await collect(page));
  if (explore || thorough) await hover(page, add);
  if (!explore) return;
  const controls = () => page.locator('#view button, #view select, #view input[type=checkbox], #view input[type=range]');
  const done = new Set();
  for (let clicks = 0; clicks < MAX_CLICKS; clicks++) {
    // the view is rebuilt by most controls: look for the next one that has not been used yet, by its own text
    const list = await controls().evaluateAll((els) => els.map((e, i) => ({ i, tag: e.tagName, type: e.type, key: `${e.tagName} ${e.type} ${e.className.replace(/\bon\b|\bactive\b/, '')} ${e.textContent || e.title || i}`, text: e.textContent, hidden: !e.offsetParent || e.disabled })));
    const next = list.find((c) => !c.hidden && !done.has(c.key) && !SKIP_BUTTONS.test(c.text.trim()));
    if (!next) break;
    done.add(next.key);
    const el = controls().nth(next.i);
    if (next.tag === 'SELECT') {
      for (const v of await el.locator('option').evaluateAll((os) => os.map((o) => o.value))) {
        await controls().nth(next.i).selectOption(v);
        await settle(page);
        add(await collect(page));
      }
    } else if (next.type === 'range') {
      await el.fill(await el.evaluate((e) => String(Math.round((Number(e.min) + Number(e.max)) / 3))));
      await settle(page);
    } else {
      await el.click({ timeout: 5000 });
      await settle(page);
    }
    add(await collect(page));
    if (thorough) await hover(page, add);
    if ((await page.evaluate(() => window.__app.store.ui.tab)) !== tab) await open();
  }
}

/** mode: explore = use every control (else first views only); thorough = hover after every control too. */
export async function tabsDump(browser, file, lang, { explore = true, thorough = false } = {}) {
  const context = await browser.newContext({ offline: true, locale: lang, viewport: { width: 1400, height: 900 }, acceptDownloads: true });
  try {
    await context.addInitScript(() => {
      window.__drawn = [];
      window.__saved = [];
      window.__dialogs = [];
      const fill = CanvasRenderingContext2D.prototype.fillText;
      CanvasRenderingContext2D.prototype.fillText = function (text, ...a) {
        window.__drawn.push(String(text));
        return fill.call(this, text, ...a);
      };
      const url = URL.createObjectURL.bind(URL);
      URL.createObjectURL = (blob) => {
        // exports the user reads; not the worker's script, and not the checkpoint file, which is data as it is
        if (blob.type.startsWith('text/csv') || blob.type.startsWith('text/plain')) void blob.text().then((t) => window.__saved.push(t.slice(0, 4000)));
        return url(blob);
      };
      if (navigator.clipboard) navigator.clipboard.writeText = async (t) => void window.__saved.push(t);
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('dialog', (d) => {
      void page.evaluate((m) => window.__dialogs.push(m), d.message()).catch(() => {});
      void d.dismiss();
    });
    page.on('filechooser', () => {});
    await page.goto(`${pathToFileURL(file).href}?lang=${lang}`);
    await page.waitForSelector('#tabs button[data-tab]');
    const tabs = await page.$$eval('#tabs button[data-tab]', (bs) => bs.map((b) => b.dataset.tab));
    const presets = await page.$$eval('#presets button[data-preset]', (bs) => bs.map((b) => b.dataset.preset));
    const lines = [];
    const seen = new Set();
    let where = 'start';
    const add = (more) => {
      for (const l of more) {
        // wall-clock times differ from run to run
        const line = `${where}: ${l.replace(/\d+(?:[.,]\d+)? (ms|s)(?![\p{L}\d])/gu, 'N $1')}`;
        if (!seen.has(line)) {
          seen.add(line);
          lines.push(line);
        }
      }
    };
    await page.waitForTimeout(100);
    add(await collect(page));
    const preset = async (i) => {
      await page.click(`#tabs button[data-tab=${JSON.stringify(tabs[0])}]`);
      await page.click(`#presets button[data-preset=${JSON.stringify(presets[i])}]`);
      await page.waitForTimeout(250); // the recompute starts after a debounce
      await settle(page);
    };
    // every control of every tab on the preset with everything on, the first view of every tab on the others
    for (const i of [3, 0, 1, 2]) {
      if (i >= presets.length) continue;
      await preset(i);
      for (const tab of tabs) {
        where = `preset${i}/${tab}`;
        await visit(page, tab, explore && i === 3, thorough, add);
      }
    }
    for (const state of STATES) {
      await preset(state.preset);
      await page.evaluate((set) => {
        const s = window.__app.store;
        for (const [path, v] of Object.entries(set)) {
          const keys = path.split('.');
          const last = keys.pop();
          keys.reduce((o, k) => o[k], s.params)[last] = v;
        }
        s.touch();
        s.recompute();
      }, state.set);
      await page.waitForTimeout(250);
      await settle(page);
      for (const tab of state.tabs) {
        where = `${state.name}/${tab}`;
        await visit(page, tab, explore && state.name === 'guest' && (tab === 'gastring' || tab === 'klima'), thorough, add);
      }
    }
    if (errors.length) throw new Error(errors[0]);
    return { lines, tabs: tabs.length };
  } finally {
    await context.close();
  }
}

// German quotes and file names, and the names Köppen and van der Ent, stay in the English text.
const KEPT = /„[^“]*“|Köppen|van der Ent/g;

export async function tabsChecks(browser, file) {
  // the German first views prove that the stop-list sees these texts at all
  const de = await tabsDump(browser, file, 'de', { explore: false });
  const en = await tabsDump(browser, file, 'en');
  const text = `${en.tabs} tabs, ${en.lines.length} texts en (${de.lines.length} de)`;
  if (!germanWord(de.lines)) return { reason: 'the German dump holds no German word: the stop-list finds nothing', text };
  const hit = germanWord(en.lines.map((l) => l.slice(l.indexOf(': ') + 2).replace(KEPT, '')));
  if (hit) return { reason: `lang=en: German word ${hit}`, text };
  return { reason: null, text };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const [lang, file, out] = process.argv.slice(2);
  const { chromium } = await import('playwright-core');
  const browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const t0 = Date.now();
  const d = await tabsDump(browser, resolve(file), lang, { thorough: true });
  writeFileSync(out, d.lines.join('\n') + '\n');
  console.log(`${d.lines.length} texts in ${((Date.now() - t0) / 1000).toFixed(0)}s -> ${out}`);
  await browser.close();
}
