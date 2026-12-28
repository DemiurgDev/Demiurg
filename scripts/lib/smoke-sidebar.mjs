// Sidebar check of the smoke test. Contract: sidebarLines() returns every text the sidebar holds (text nodes and
// tooltips in document order, hidden rows and closed groups included); germanWord() finds German in such lines;
// sidebarChecks() is the page check "sidebar": every preset, plus parameter states that raise each warning, in German
// and in English, and no German word in the English sidebar.
import { pathToFileURL } from 'node:url';

export async function sidebarLines(page) {
  return page.evaluate(() => {
    const out = [];
    const walk = (n) => {
      if (n.nodeType === 3) {
        for (const l of n.textContent.split('\n')) if (l.trim()) out.push(l.trim());
        return;
      }
      if (n.nodeType !== 1) return;
      if (n.title) out.push(`title: ${n.title}`);
      for (const c of n.childNodes) walk(c);
    };
    walk(document.getElementById('sidebar'));
    return out;
  });
}

// German words that must not appear in the English chrome (tab bar, header, presets, status). Proper names such as
// Orrery or Azgaar are fine.
export const STOP_DE = /Klima|Stabilität|Prüf|Gaststern|Globus|Himmel|Monde|Kalender|Annahmen|Eichung|Erde|Ringwelt|Voller Himmel|Sonne|Modell|rechnet|Jahre|Energiebilanz|Jahresgang|zonale|keine Karte|startet/i;

// Umlauts, or a word that is German and not English. "Ring", "Planet", "Radius" are both and not listed.
const GERMAN =
  /[äöüÄÖÜß]|(?<![\p{L}])(der|die|das|und|oder|nicht|ist|mit|für|von|bei|auf|ein|eine|einen|wird|werden|sind|zu|zum|nur|auch|wie|als|aus|siehe|kein|keine|Jahr|Jahre|Tag|Tage|Sonne|Hauptsonne|Stern|Mond|Monde|Breite|Masse|Dichte|Schwerkraft|Umfang|Herkunft|Annahme|Eichung|Offen|Referenz|Analyse|Erde|Meer|Wenn|Gaststern|AE|Tsd|Mio|gibt|es|ab|dem|den|des|im|noch|dann|mehr|sehr|unter|nach|vor|bis|pro|ohne|Wert|Werte)(?![\p{L}])/u;

/** "word in line" for the first German word, or null. */
export function germanWord(lines) {
  for (const line of lines) {
    const hit = line.match(GERMAN);
    if (hit) return `"${hit[0]}" in "${line.slice(0, 160)}"`;
  }
  return null;
}

// Parameter states on top of the current preset: together they show every warning of the sidebar.
export const STATES = [
  null,
  {
    'planet.gravityMode': 'g', 'planet.gravityG': 2, 'planet.obliquityDeg': 50, 'planet.semiMajorAU': 0.5,
    'planet.eccentricity': 0.02, 'sun.massMsun': 1.5, 'sun.luminosity': 0.2, 'guest.enabled': true,
    'guest.semiMajorAU': 34, 'guest.eccentricity': 0.85, 'guest.inclinationDeg': 45,
  },
  {
    'planet.gravityMode': 'rho', 'planet.densityGcm3': 2, 'planet.obliquityDeg': 20, 'planet.semiMajorAU': 1,
    'sun.massMsun': 1, 'sun.luminosity': 1, 'guest.enabled': true, 'guest.semiMajorAU': 22,
    'guest.eccentricity': 0.6, 'guest.inclinationDeg': 10,
  },
  // the guest star comes too close: the red approach warning
  { 'planet.semiMajorAU': 1, 'guest.enabled': true, 'guest.semiMajorAU': 22, 'guest.eccentricity': 0.85 },
  // fewer steps by hand: the step-length flag
  { 'model.stepsPerYear': 73 },
];

// One piece of every warning of the sidebar (German): a state above must raise each of them.
const WARNINGS = [
  'Ab ~45°', 'instabil, die Achsneigung', 'Planetenbahn instabil', 'im Grenzbereich',
  'Kozai-Effekt: Planetenbahn', 'Oberflächenschwerkraft 2,00 g liegt', 'Nötige Dichte', 'Sternmasse 1,50 M☉ liegt',
  'weicht um mehr als das Doppelte', 'gebunden rotierend (Größenordnung)', 'Ein Mond in', 'Die Grenzwerte für Gaststerne',
  'Ein Zeitschritt dauert',
];

/** Sets parameters and lets the sidebar redraw itself (the change handler of one of its own checkboxes). */
export async function applyState(page, patch) {
  if (!patch) return;
  await page.evaluate((patch) => {
    const p = window.__app.store.params;
    for (const [path, v] of Object.entries(patch)) {
      const keys = path.split('.');
      const last = keys.pop();
      keys.reduce((o, k) => o[k], p)[last] = v;
    }
    document.querySelector('#sidebar details[data-group="model"] input[type=checkbox]').dispatchEvent(new Event('change'));
  }, patch);
}

/** All presets and states of one language as one list of lines; throws on a page error. */
export async function sidebarDump(browser, file, lang) {
  const context = await browser.newContext({ offline: true, locale: lang });
  try {
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${pathToFileURL(file).href}?lang=${lang}`);
    await page.waitForSelector('#sidebar details.group');
    const presets = await page.$$eval('#presets button[data-preset]', (bs) => bs.map((b) => b.dataset.preset));
    const lines = [];
    for (const preset of presets) {
      for (const [i, state] of STATES.entries()) {
        await page.click(`#presets button[data-preset=${JSON.stringify(preset)}]`);
        await applyState(page, state);
        lines.push(`== preset ${presets.indexOf(preset)} state ${i}`, ...(await sidebarLines(page)));
      }
    }
    if (errors.length) throw new Error(errors[0]);
    return { lines, presets: presets.length };
  } finally {
    await context.close();
  }
}

export async function sidebarChecks(browser, file) {
  const de = await sidebarDump(browser, file, 'de');
  const en = await sidebarDump(browser, file, 'en');
  const text = `${de.presets} presets × ${STATES.length} states, ${de.lines.length} lines de / ${en.lines.length} en`;
  const missing = WARNINGS.find((w) => !de.lines.some((l) => l.includes(w)));
  if (missing) return { reason: `no state raises the warning "${missing}"`, text };
  if (!germanWord(de.lines)) return { reason: 'the German sidebar holds no German word: the stop-list finds nothing', text };
  const hit = germanWord(en.lines.filter((l) => !l.startsWith('== ')));
  if (hit) return { reason: `lang=en: German word ${hit}`, text };
  if (de.lines.length !== en.lines.length) return { reason: 'German and English sidebar have different numbers of lines', text };
  return { reason: null, text };
}
