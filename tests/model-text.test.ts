// The words for the model's codes (src/ui/model-text.ts): the German sentences are those the model wrote itself
// until M20, and every text that reaches t() only through a variable has an English entry.
import { afterEach, describe, expect, test } from 'vitest';
import checkpoints from '../config/pruefpunkte.json';
import { EN } from '../src/i18n/en';
import { setLang } from '../src/i18n/t';
import { COLUMN_LABEL, HUMIDITY_LABEL, ZONE_LABEL, type AzgaarNote, type ModelWarning } from '../src/model/analysis';
import { earthPreset } from '../src/model/params';
import { ringPreset, guestPreset, skyPreset, PRESET_KEYS } from '../src/presets/demo';
import {
  azgaarNoteText, beltName, checkpointNoteText, checkpointValueLabel, isCriticalWarning, moonNoteText, tierNoteText, warningText, worldName,
} from '../src/ui/model-text';

afterEach(() => setLang('de'));

/** One warning of every kind, with the German sentence and whether the banner shows it as critical. */
const WARNINGS: [ModelWarning, string, boolean][] = [
  [{ code: 'highGravity', g: 2 }, 'Oberflächenschwerkraft 2,00 g liegt über 1,3 g. Große Lebewesen wären benachteiligt.', false],
  [{ code: 'lowDensity', rho: 2 }, 'Nötige Dichte 2,00 g/cm³ liegt unter ~3 g/cm³. Ein Gesteinsplanet dieser Größe wird durch sein Eigengewicht stärker verdichtet. Das ginge nur als sehr wasser- bzw. eisreicher Planet mit kaum Metallkern.', false],
  [{ level: 'rot', code: 'guestResonance' }, 'Bahnhalbachse 33–36 AE: Die Achsneigung wird hier chaotisch (Säkularresonanz).', true],
  [{ level: 'rot', code: 'guestKozai', inclinationDeg: 45 }, 'Bahnneigung 45° ≥ 39°: Kozai-Effekt pumpt die Exzentrizität der Planetenbahn über Jahrtausende auf.', true],
  [{ level: 'gelb', code: 'guestKozaiNear' }, 'Bahnneigung nahe der Kozai-Grenze (~39°).', true],
  [{ level: 'rot', code: 'guestApproach', periAU: 3.3, planetAU: 1 }, 'Nächste Annäherung 3,3 AE < 8 AE: Planetenbahn nicht mehr stabil.', true],
  [{ level: 'gelb', code: 'guestApproach', periAU: 11.25, planetAU: 1.2 }, 'Nächste Annäherung 11,3 AE: im Grenzbereich 9,60–12 AE.', false],
  [{ level: 'rot', code: 'guestHolmanWiegert', limitAU: 2.55, planetAU: 3 }, 'Holman-Wiegert-Grenze 2,55 AE < 3 AE: Die Planetenbahn wäre nach dieser Näherung instabil.', true],
  [{ level: 'gelb', code: 'guestHolmanWiegert', limitAU: 2.55, planetAU: 2.2 }, 'Holman-Wiegert-Grenze 2,55 AE: knapp über 2,20 AE.', false],
  [{ code: 'snowball' }, 'Das Modell ist in einen Schneeball-Zustand gekippt (Eis-Albedo-Rückkopplung).', true],
  [{ code: 'runaway', globalMeanT: 61.6, olr: 331.4, limit: 280 }, 'Treibhaus-Grenze überschritten: 62 °C im globalen Mittel verlangen 331 W/m² Abstrahlung, mehr als feuchte Luft abgeben kann (etwa 280 W/m², Goldblatt u. a. 2013). Ein Planet mit Ozeanen verlöre hier sein Wasser; das Modell rechnet mit linearer Abstrahlung weiter, seine Temperaturen sind hier nicht belastbar.', false],
  [{ code: 'mapOcean', ocean: 1 }, 'Die Karte hat 100,0 % Ozean und liegt damit außerhalb des Bereichs des Ozean-Reglers (40–90 %). Das Modell ist an der Erde geeicht (71 % Ozean): Mit mehr Ozean wird es darin kälter (mit Erd-Parametern von 17 °C bei 40 % auf 7 °C bei 100 % Ozean), weil helles Meereis dunkleres verschneites Land ersetzt; diese Steigung ist nicht geprüft. Für solche Welten ist das Ergebnis nicht belastbar.', false],
  [{ code: 'noConverge', years: 400 }, 'Einschwingen nach 400 Jahren nicht konvergiert: Die Werte driften noch.', true],
];

const AZGAAR: AzgaarNote[] = [
  { code: 'noSeasons', amp50Coast: 12.4, amp50Inland: 30.6 },
  { code: 'tropics', obliquityDeg: 23.44 },
  { code: 'cells', hadleyDeg: 30, ferrelDeg: 60 },
  { code: 'dryBelt', from: 20, to: 35 },
];

/** German words that would show in an English sentence. */
const GERMAN = /[äöüÄÖÜß]|\b(der|die|das|und|nicht|ist|AE|Tage|Jahre|Planetenbahn)\b/;
const english = (s: string): string => s.replace(/„[^“]*“|“[^”]*”/g, '');

describe('model codes', () => {
  test('German sentences and banner level of every warning', () => {
    for (const [w, text, critical] of WARNINGS) {
      expect(warningText(w)).toBe(text);
      expect(isCriticalWarning(w), w.code).toBe(critical);
    }
  });

  test('every code has an English sentence', () => {
    setLang('en');
    const texts = [
      ...WARNINGS.map(([w]) => warningText(w)),
      ...AZGAAR.map(azgaarNoteText),
      moonNoteText('fallInsideRoche'), moonNoteText('fallOutsideSync'),
      beltName('trade'), beltName('westerlies'), beltName('polar'),
      tierNoteText([{ kind: 'trade', from: 0, to: 30 }, { kind: 'westerlies', from: 30, to: 60 }]),
      checkpointNoteText('ringOff'), checkpointNoteText('guestOff'),
      checkpointValueLabel('polarNightDays'), checkpointValueLabel('winterLoss'), checkpointValueLabel('winterNightAlt'),
    ];
    for (const s of texts) {
      expect(s).not.toMatch(/\{\w+\}/);
      expect(english(s)).not.toMatch(GERMAN);
    }
  });

  test('a wind tier covered by one belt has no note; two belts are named with their latitudes', () => {
    expect(tierNoteText([])).toBe('');
    expect(tierNoteText([{ kind: 'trade', from: 30, to: 30.4 }, { kind: 'westerlies', from: 30.4, to: 60 }])).toBe('gemischt: Passat (Ostwind) 30–30°, Westwind 30–60°');
  });

  test('preset names are translated, also with the mark of an edited preset', () => {
    setLang('en');
    expect(worldName('Voller Himmel (geändert)')).toBe('Full sky (changed)');
    expect(worldName('Mein Land')).toBe('Mein Land');
  });

  test('texts that reach t() through a variable have an English entry', () => {
    const keys = [
      ...Object.values(COLUMN_LABEL), ...Object.values(ZONE_LABEL), ...Object.values(HUMIDITY_LABEL),
      ...Object.values(PRESET_KEYS),
      ...[earthPreset(), ringPreset(), guestPreset(), skyPreset()].map((p) => p.name),
      ...checkpoints.pruefpunkte.flatMap((c) => [c.name, c.herkunft, c.kriterium]).filter((s) => /\p{L}/u.test(s)),
      'Noch kein Modelllauf vorhanden.',
      'Landverteilung „aus der Karte“: Es liegt keine Karte vor (SurfaceInput fehlt).',
    ];
    expect(keys.filter((k) => !EN[k])).toEqual([]);
  });
});
