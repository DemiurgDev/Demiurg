// i18n scaffold: language resolution, t() lookup and fallback, locale number format, dictionary hygiene.
import { spawnSync } from 'node:child_process';
import { afterEach, describe, expect, test } from 'vitest';
import { EN } from '../src/i18n/en';
import { fmtNum } from '../src/i18n/format';
import { getLang, localeTag, resolveLang, setLang, t } from '../src/i18n/t';
import { fmtLat } from '../src/ui/charts';
import { findUnwrapped } from '../scripts/lib/unwrapped.mjs';

afterEach(() => setLang('de'));

describe('language resolution', () => {
  test('?lang= wins over the browser language', () => {
    expect(resolveLang('?lang=en', 'de-DE')).toBe('en');
    expect(resolveLang('?x=1&lang=de', 'en-US')).toBe('de');
    expect(resolveLang('?lang=EN', undefined)).toBe('en');
  });
  test('browser language decides without ?lang=, German is the default', () => {
    expect(resolveLang('', 'en-GB')).toBe('en');
    expect(resolveLang('', 'de-AT')).toBe('de');
    expect(resolveLang('', 'fr-FR')).toBe('de');
    expect(resolveLang('', undefined)).toBe('de');
    expect(resolveLang('?lang=fr', 'en-US')).toBe('en'); // unknown value is ignored
    expect(resolveLang('', 'de-DE', 'en')).toBe('en'); // the stored choice wins over the browser
    expect(resolveLang('?lang=de', 'en-US', 'en')).toBe('de'); // the address wins over both
    expect(resolveLang('', 'en-US', 'fr')).toBe('en'); // a stored value that is no language is ignored
  });
  test('without DOM the module starts in German', () => {
    expect(getLang()).toBe('de');
  });
});

describe('t()', () => {
  test('German returns the source text, English the dictionary entry', () => {
    expect(t('Klima')).toBe('Klima');
    setLang('en');
    expect(t('Klima')).toBe('Climate');
  });
  test('missing English entry falls back to the German text', () => {
    setLang('en');
    expect(t('gibt es nicht im Wörterbuch')).toBe('gibt es nicht im Wörterbuch');
  });
  test('parameters are filled in both languages, unknown ones stay visible', () => {
    expect(t('Fehler im Modell: {error}', { error: 'x' })).toBe('Fehler im Modell: x');
    setLang('en');
    expect(t('Fehler im Modell: {error}', { error: 'x' })).toBe('Model error: x');
    expect(t('Fehler im Modell: {error}', {})).toBe('Model error: {error}');
  });
});

describe('number format', () => {
  test('follows the language: 1234.5 is 1.234,5 in German and 1,234.5 in English', () => {
    expect(fmtNum(1234.5, 1)).toBe('1.234,5');
    setLang('en');
    expect(localeTag()).toBe('en-US');
    expect(fmtNum(1234.5, 1)).toBe('1,234.5');
  });
  test('non-finite values and negative zero', () => {
    expect(fmtNum(NaN)).toBe('–');
    expect(fmtNum(-0.01, 1)).toBe('0,0');
  });
});

describe('latitude label', () => {
  test('decimal separator follows the language, whole degrees have none', () => {
    expect([fmtLat(48.5), fmtLat(-30), fmtLat(0.01)]).toEqual(['48,5° N', '30° S', '0°']);
    setLang('en');
    expect(fmtLat(-48.5)).toBe('48.5° S');
  });
});

describe('unwrapped literals', () => {
  const found = (code: string) => findUnwrapped(code).map((u: { text: string }) => u.text);
  test('user text outside t() is reported', () => {
    expect(found("const a = { label: 'einheitlich', unit: 'AE' }; e.textContent = 'hallo';")).toEqual(['einheitlich', 'AE', 'hallo']);
    expect(found("ctx.fillText('Süd', 0, 0); const w = `Jahr ${y} von ${n}`;")).toEqual(['Süd', 'Jahr {} von {}']);
    expect(found("x({ tip: ok ? t('A b') : 'nein' }); t(c ? 'Ja gut' : 'Nein danke');")).toEqual(['nein', 'Ja gut', 'Nein danke']);
  });
  test('the DOM builder, attributes, pushed lines, class fields and templates inside t()', () => {
    expect(found("el('span', 'name', 'nein'); e.setAttribute('title', 'aus'); lines.push(`${a} und ${b}`);")).toEqual(['nein', 'aus', '{} und {}']);
    expect(found("class C { label = 'keine' } t(`Jahr ${y}`);")).toEqual(['keine', 'Jahr {}']);
  });
  test('markup counts by what it shows; class names, comparisons and selectors never do', () => {
    expect(found("e.innerHTML = `<td class=\"num big\">${a}</td><td>${b} °C</td>`;")).toEqual([]);
    expect(found("e.innerHTML = `<span title=\"Mehr dazu\">${a}</span>`; f.innerHTML = '<th>Breite</th>';")).toEqual(['<span title="Mehr dazu">{}</span>', '<th>Breite</th>']);
    expect(found("el('div', 'alert crit', t('A b')); if (k === 'gross und klein') r.querySelector('#tabs button');")).toEqual([]);
  });
  test('wrapped text, code strings, unit symbols, comments and types are not', () => {
    const code = [
      "// Kommentar mit 'Anführung'",
      "type Source = 'Fest' | 'Offen';",
      "const a = { label: t('Masse'), unit: 'M☉', path: 'planet.obliquityDeg', kind: 'num' };",
      "ctx.font = '11px system-ui, \"Segoe UI\"'; el.style.margin = '6px 0 8px'; e.className = `badge ${src}`;",
      "document.createElement('div').addEventListener('mousemove', f);",
    ].join('\n');
    expect(found(code)).toEqual([]);
  });
});

describe('dictionary', () => {
  test('no empty entries; placeholders match between German and English', () => {
    const ph = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
    for (const [de, en] of Object.entries(EN)) {
      expect(en.trim(), de).not.toBe('');
      expect(ph(en), de).toBe(ph(de));
    }
  });
  test('npm run i18n:check passes for the migrated files', () => {
    const r = spawnSync(process.execPath, ['scripts/i18n-check.mjs'], { encoding: 'utf8' });
    expect(r.stdout).toMatch(/I18N OK.*0 missing entries, 0 unwrapped literals/);
    expect(r.status).toBe(0);
  });
});
